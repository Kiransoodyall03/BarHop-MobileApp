// Single choke point for the react-native-purchases (RevenueCat) NATIVE module.
//
// Consumer Pro is sold through the phone's own store (Google Play Billing, Apple
// In-App Purchase), not Paystack. Both stores require that for in-app digital
// subscriptions; Paystack is the B2B venue-subscription flow on the Creator
// webapp and must not be used here. RevenueCat wraps both and gives us receipt
// validation + webhooks.
//
// Every surface talks to purchases through this file so the app degrades
// gracefully in the two cases where the SDK can't work:
//   1. Expo Go / any build without the native module — require() throws.
//   2. No RevenueCat key configured for this platform yet.
// In both, `purchasesSupported` is false and the app hides every Pro upsell, the
// paywall and the swipe limit (see useConsumerSubscription). Adding the key
// brings them back. Mirrors src/ads/adsModule.ts.

import { Platform } from 'react-native';

type PurchasesLibrary = typeof import('react-native-purchases');
type CustomerInfo = import('react-native-purchases').CustomerInfo;
export type PurchasesPackage = import('react-native-purchases').PurchasesPackage;

let loaded: PurchasesLibrary | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  loaded = require('react-native-purchases');
} catch {
  loaded = null; // Expo Go — native module unavailable
}

const IOS = Platform.OS === 'ios';
const API_KEY = IOS
  ? process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY
  : process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_KEY;

export const purchasesModule: PurchasesLibrary | null = loaded;

/** True only when the native SDK loaded AND an API key is configured. */
export const purchasesSupported = purchasesModule != null && !!API_KEY;

// The entitlement identifier configured in the RevenueCat dashboard. A customer
// holding this is Pro, regardless of which package (monthly/annual) they bought.
export const PRO_ENTITLEMENT_ID = 'pro';

let configuredFor: string | null = null;

// ── Local entitlement store ──────────────────────────────────────────────────
//
// The RevenueCat webhook is the authoritative writer of users/{uid}.consumerTier
// (clients can't be trusted with it — see firestore.rules), but it lands a
// second or two after payment. That lag is very visible right after someone
// pays. So the SDK's own entitlement is mirrored here for INSTANT unlock, and
// Firestore catches up behind it.
//
// A module-level store + useSyncExternalStore avoids adding another provider
// around the app; useConsumerSubscription subscribes to it directly.

let proEntitlementActive = false;
const listeners = new Set<() => void>();

export function subscribeToEntitlement(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getEntitlementSnapshot(): boolean {
  return proEntitlementActive;
}

function setEntitlement(active: boolean): void {
  if (proEntitlementActive === active) return;
  proEntitlementActive = active;
  listeners.forEach((listener) => listener());
}

/**
 * Configures the SDK for a signed-in user. `appUserID` is the Firebase uid —
 * that binding is what lets the RevenueCat webhook map a purchase back to
 * users/{uid} and set consumerTier server-side. Safe to call repeatedly.
 */
export function initPurchases(uid: string): void {
  if (!purchasesSupported || !purchasesModule || configuredFor === uid) return;
  try {
    purchasesModule.default.configure({ apiKey: API_KEY!, appUserID: uid });
    configuredFor = uid;
    // Seed the entitlement so a returning subscriber is Pro immediately on
    // launch, without waiting for a Firestore round-trip.
    void hasProEntitlement();
  } catch (error) {
    console.warn('[purchasesModule] configure failed:', error);
  }
}

/** Clears cached user state on sign-out so the next user starts clean. */
export function resetPurchasesUser(): void {
  configuredFor = null;
  setEntitlement(false);
}

// Apple lists a product's free trial even for someone who already used theirs, so
// iPhone also asks which products this person can still try. Unknown counts as no.
let trialProducts = new Set<string>();

async function loadTrialProducts(library: PurchasesLibrary, packages: PurchasesPackage[]): Promise<void> {
  const eligible = library.INTRO_ELIGIBILITY_STATUS.INTRO_ELIGIBILITY_STATUS_ELIGIBLE;
  const found = await library.default
    .checkTrialOrIntroductoryPriceEligibility(packages.map((p) => p.product.identifier))
    .catch(() => ({}));
  trialProducts = new Set(Object.entries(found).filter(([, v]) => v.status === eligible).map(([id]) => id));
}

/**
 * The packages on the current offering (monthly + annual), or [] when purchases
 * are unavailable. Prices are NEVER hardcoded in the app — the paywall renders
 * `pkg.product.priceString` so currency and localization follow Play.
 */
export async function getProPackages(): Promise<PurchasesPackage[]> {
  if (!purchasesSupported || !purchasesModule) return [];
  try {
    const offerings = await purchasesModule.default.getOfferings();
    const packages = offerings.current?.availablePackages ?? [];
    if (IOS && packages.length > 0) await loadTrialProducts(purchasesModule, packages);
    return packages;
  } catch (error) {
    console.warn('[purchasesModule] getOfferings failed:', error);
    return [];
  }
}

/**
 * Length of the free trial on a package, in days, or null when its base plan
 * carries no trial offer.
 *
 * Derived from the product for the same reason prices are (see the file
 * header): the store is the source of truth. Hardcoding "7 days" in the paywall
 * means the copy keeps promising a trial even if the offer is deactivated,
 * mispriced or never created — which is a store review rejection for misleading
 * subscription disclosure, and a refund request from every user who is charged
 * on day one.
 *
 * `defaultOption` is the option actually purchased, and Google Play only.
 * Apple's trial is an `introPrice` of 0.
 */
export function getFreeTrialDays(pkg: PurchasesPackage): number | null {
  const { introPrice, identifier, defaultOption } = pkg.product;
  const appleTrial = introPrice?.price === 0 && trialProducts.has(identifier) ? introPrice : null;
  const period = IOS
    ? appleTrial && { unit: appleTrial.periodUnit, value: appleTrial.periodNumberOfUnits }
    : defaultOption?.freePhase?.billingPeriod;
  if (!period || period.value <= 0) return null;

  // Months/years are approximated — this figure is only ever used as display
  // copy, and store trials are days or weeks in practice.
  switch (String(period.unit)) {
    case 'DAY':
      return period.value;
    case 'WEEK':
      return period.value * 7;
    case 'MONTH':
      return period.value * 30;
    case 'YEAR':
      return period.value * 365;
    default:
      return null;
  }
}

export type PurchaseOutcome =
  | { status: 'purchased' }
  | { status: 'cancelled' }
  | { status: 'unavailable' }
  | { status: 'error'; message: string };

/**
 * Buys a package. A user backing out is NOT an error — it's the most common
 * outcome on a paywall and must not surface as a scary alert, so it gets its
 * own status.
 */
export async function purchaseProPackage(pkg: PurchasesPackage): Promise<PurchaseOutcome> {
  if (!purchasesSupported || !purchasesModule) return { status: 'unavailable' };
  try {
    const result = await purchasesModule.default.purchasePackage(pkg);
    const active = isProActive(result.customerInfo);
    setEntitlement(active);
    return active
      ? { status: 'purchased' }
      : { status: 'error', message: 'Purchase completed but Pro is not active yet.' };
  } catch (error) {
    if ((error as { userCancelled?: boolean }).userCancelled) return { status: 'cancelled' };
    const message =
      (error as { message?: string }).message ?? 'Could not complete the purchase.';
    console.warn('[purchasesModule] purchase failed:', error);
    return { status: 'error', message };
  }
}

/** Both stores require a visible restore path (reinstalls, new devices). */
export async function restoreProPurchases(): Promise<boolean> {
  if (!purchasesSupported || !purchasesModule) return false;
  try {
    const active = isProActive(await purchasesModule.default.restorePurchases());
    setEntitlement(active);
    return active;
  } catch (error) {
    console.warn('[purchasesModule] restore failed:', error);
    return false;
  }
}

/** Current entitlement straight from the SDK's cache — used for instant unlock. */
export async function hasProEntitlement(): Promise<boolean> {
  if (!purchasesSupported || !purchasesModule) return false;
  try {
    const active = isProActive(await purchasesModule.default.getCustomerInfo());
    setEntitlement(active);
    return active;
  } catch {
    return false;
  }
}

function isProActive(info: CustomerInfo | null | undefined): boolean {
  return !!info?.entitlements.active[PRO_ENTITLEMENT_ID];
}
