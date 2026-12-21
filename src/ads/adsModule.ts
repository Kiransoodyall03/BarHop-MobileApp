// Single choke point for the react-native-google-mobile-ads NATIVE module.
//
// The ads SDK cannot run inside Expo Go (no custom native code), so every ad
// feature imports the library exclusively through this file. In Expo Go the
// require() throws, `adsSupported` is false, and the app degrades gracefully:
// no ad cards are injected and the rewarded flow is simulated. In a dev/
// standalone build (npx expo run:android) the real SDK loads.

import { Platform } from 'react-native';

type AdsLibrary = typeof import('react-native-google-mobile-ads');

let loaded: AdsLibrary | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  loaded = require('react-native-google-mobile-ads');
} catch {
  loaded = null; // Expo Go — native module unavailable
}

export const adsModule: AdsLibrary | null = loaded;
export const adsSupported = adsModule != null;

let initialized = false;

/** Initializes the Mobile Ads SDK once. No-op where ads are unsupported. */
export function initializeAds(): void {
  if (!adsModule || initialized) return;
  initialized = true;
  adsModule
    .default()
    .initialize()
    .catch((error: unknown) => console.warn('[adsModule] initialize failed:', error));
}

const IOS = Platform.OS === 'ios';

// iPhone asks for non-personalised ads only: BarHop shows no tracking prompt
// there, and Apple forbids ad tracking without one.
export const AD_REQUEST = { requestNonPersonalizedAdsOnly: IOS };

// Dev and preview builds (eas.json sets EXPO_PUBLIC_TEST_ADS) always use
// Google's public test units: the team clicking real ads violates AdMob's
// invalid-traffic policy. Other builds use the real IDs from EXPO_PUBLIC_ADMOB_*.
// An ad unit belongs to one platform's AdMob app, so iPhone has its own.
const useTestAds = __DEV__ || process.env.EXPO_PUBLIC_TEST_ADS === 'true';

export const NATIVE_AD_UNIT_ID: string =
  (useTestAds
    ? adsModule?.TestIds.NATIVE
    : IOS
      ? process.env.EXPO_PUBLIC_ADMOB_IOS_NATIVE_AD_UNIT
      : process.env.EXPO_PUBLIC_ADMOB_NATIVE_AD_UNIT) ?? '';

export const REWARDED_AD_UNIT_ID: string =
  (useTestAds
    ? adsModule?.TestIds.REWARDED
    : IOS
      ? process.env.EXPO_PUBLIC_ADMOB_IOS_REWARDED_AD_UNIT
      : process.env.EXPO_PUBLIC_ADMOB_REWARDED_AD_UNIT) ?? '';
