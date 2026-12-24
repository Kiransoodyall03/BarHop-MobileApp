// ─────────────────────────────────────────────────────────────────────────────
// revenueCatWebhook — the ONLY writer of users/{uid}.consumerTier.
//
// ⚠️  THIS FILE DOES NOT DEPLOY FROM THIS REPO. It is staged here because the
//     mobile app defines the Firestore contract it writes. Copy it into the
//     Creator webapp repo's functions/ directory and export it from index.js.
//
//     Deploy SCOPED:
//         firebase deploy --only functions:revenueCatWebhook
//
//     An unscoped `--only functions` DELETES every function the other repo
//     owns — both repos deploy into the same Firebase project.
//
// ── Why this exists ─────────────────────────────────────────────────────────
//
// Consumer Pro is sold through Google Play Billing (Play requires it for in-app
// digital subscriptions — Paystack is the B2B venue flow and is not permitted
// here). RevenueCat validates the Play receipt and calls this webhook, which
// mirrors the entitlement onto users/{uid}.consumerTier.
//
// The mobile app READS consumerTier and gates ads, unlimited swipes, Pro
// filters, squad size and itinerary length on it. Firestore rules forbid
// clients from writing that field (see tierUnchanged() in firestore.rules) —
// otherwise anyone could self-grant Pro. The Admin SDK used here bypasses
// rules, so this function remains the single source of truth.
//
// The binding that makes this work: the app calls Purchases.configure({
// appUserID: <firebase uid> }), so RevenueCat's app_user_id IS the
// Firebase uid.
// ─────────────────────────────────────────────────────────────────────────────

const {onRequest} = require("firebase-functions/v2/https");
const {defineSecret} = require("firebase-functions/params");
const {logger} = require("firebase-functions/v2");
const admin = require("firebase-admin");

// Set this to the same value as the Authorization header configured in
// RevenueCat → Project settings → Webhooks.
const REVENUECAT_WEBHOOK_SECRET = defineSecret("REVENUECAT_WEBHOOK_SECRET");

// Events that mean "this user currently has Pro". A free trial arrives as
// INITIAL_PURCHASE, and a trial turning paid as RENEWAL.
const GRANTING_EVENTS = new Set([
  "INITIAL_PURCHASE",
  "RENEWAL",
  "UNCANCELLATION",
  "SUBSCRIPTION_EXTENDED",
  // Store outage: INITIAL_PURCHASE or EXPIRATION follows within a day.
  "TEMPORARY_ENTITLEMENT_GRANT",
]);

// The one event that means access has ENDED. CANCELLATION (refunds included)
// and SUBSCRIPTION_PAUSED only stop the next renewal, and after BILLING_ISSUE
// the store keeps retrying the card. Each is followed by EXPIRATION if access
// really ends, so revoking on them would take away time already paid for.
const REVOKING_EVENT = "EXPIRATION";

const PRO_ENTITLEMENT_ID = "pro";

/**
 * The fields that record a tier on users/{uid}. The audit trail makes billing
 * disputes debuggable.
 * @param {string} tier "pro" or "free".
 * @param {string} type RevenueCat event type.
 * @return {Object} Fields to merge.
 */
function tierFields(tier, type) {
  return {
    consumerTier: tier,
    consumerTierUpdatedAt: admin.firestore.FieldValue.serverTimestamp(),
    consumerTierSource: `revenuecat:${type}`,
  };
}

/**
 * Which subscription Pro came from and when, so late and repeated events can
 * be recognised. No rules block matches this path, so clients are denied, and
 * deleting the account deletes it.
 * @param {FirebaseFirestore.DocumentReference} userRef The user's document.
 * @return {FirebaseFirestore.DocumentReference} Billing state document.
 */
function stateRef(userRef) {
  return userRef.collection("billing").doc("revenueCat");
}

/**
 * Applies a grant or an expiry to one user.
 * @param {FirebaseFirestore.Firestore} db Firestore instance.
 * @param {string} uid Firebase uid.
 * @param {string} tier "pro" or "free".
 * @param {Object} event RevenueCat event.
 * @return {Promise<string>} What happened, for the log.
 */
function applyTier(db, uid, tier, event) {
  const userRef = db.collection("users").doc(uid);
  const eventAt = event.event_timestamp_ms || Date.now();
  const subscription = event.original_transaction_id || null;

  return db.runTransaction(async (tx) => {
    const [user, state] = await tx.getAll(userRef, stateRef(userRef));
    const last = state.data() || {};
    if (eventAt < last.eventAt) return "ignored, older than the last event";
    if (tier === "free") {
      // Writing here would bring a deleted account's document back.
      if (!user.exists) return "ignored, no such user";
      // Changing plan ends the old subscription after the new one starts.
      if (last.subscription && subscription &&
          last.subscription !== subscription) {
        return "ignored, a newer subscription is running";
      }
    }
    tx.set(userRef, tierFields(tier, event.type), {merge: true});
    tx.set(stateRef(userRef), {eventAt, subscription});
    return tier;
  });
}

/**
 * Moves Pro when a purchase is restored on another BarHop account. The event
 * doesn't say whether the subscription is still running, so Pro only moves
 * when the old account has it.
 * shortcut: if the old account was deleted, the new one waits for its next
 * RENEWAL; ask RevenueCat's API here once REVENUECAT_API_KEY has a real value.
 * @param {FirebaseFirestore.Firestore} db Firestore instance.
 * @param {Object} event RevenueCat TRANSFER event.
 * @return {Promise<string>} What happened, for the log.
 */
function applyTransfer(db, event) {
  const refs = (ids) => (ids || []).map((id) => db.collection("users").doc(id));
  const from = refs(event.transferred_from);
  const to = refs(event.transferred_to);
  const eventAt = event.event_timestamp_ms || Date.now();
  if (!from.length || !to.length) return Promise.resolve("ignored, no users");

  return db.runTransaction(async (tx) => {
    const users = await tx.getAll(...from, ...to);
    const states = await tx.getAll(...from.map(stateRef));
    const isPro = (user) => user.exists && user.data().consumerTier === "pro";
    const holder = from.findIndex((_, i) => isPro(users[i]) &&
      !(eventAt < (states[i].data() || {}).eventAt));
    if (holder === -1) return "ignored, the old account has no Pro to move";

    const {subscription = null} = states[holder].data() || {};
    tx.set(from[holder], tierFields("free", event.type), {merge: true});
    tx.set(stateRef(from[holder]), {eventAt, subscription: null});
    to.forEach((ref, i) => {
      if (!users[from.length + i].exists) return;
      tx.set(ref, tierFields("pro", event.type), {merge: true});
      tx.set(stateRef(ref), {eventAt, subscription});
    });
    return "Pro moved to another account";
  });
}

exports.revenueCatWebhook = onRequest(
    {secrets: [REVENUECAT_WEBHOOK_SECRET], cors: false},
    async (req, res) => {
      if (req.method !== "POST") {
        res.status(405).send("Method Not Allowed");
        return;
      }

      // Verify the shared secret. Without this, ANYONE who finds the URL could
      // POST themselves a Pro entitlement — the webhook would become a free
      // upgrade endpoint.
      const expected = `Bearer ${REVENUECAT_WEBHOOK_SECRET.value()}`;
      if (req.get("Authorization") !== expected) {
        logger.warn(
            "revenueCatWebhook: rejected request with bad " +
            "Authorization header",
        );
        res.status(401).send("Unauthorized");
        return;
      }

      const event = req.body?.event;
      if (!event?.type) {
        res.status(400).send("Malformed payload");
        return;
      }

      // A TRANSFER names two lists of users instead of app_user_id.
      const isTransfer = event.type === "TRANSFER";

      // app_user_id is the Firebase uid (set via Purchases.configure in
      // the app). original_app_user_id is the fallback for
      // aliased/anonymous identities.
      const uid = event.app_user_id || event.original_app_user_id;
      if (!uid && !isTransfer) {
        logger.error(
            "revenueCatWebhook: event has no app_user_id",
            {type: event.type},
        );
        res.status(400).send("Missing app_user_id");
        return;
      }

      // Only react to the Pro entitlement. `entitlement_ids` is absent on some
      // event types, in which case we don't filter it out.
      const entitlements = event.entitlement_ids;
      if (
        Array.isArray(entitlements) &&
        !entitlements.includes(PRO_ENTITLEMENT_ID)
      ) {
        logger.info(
            `revenueCatWebhook: ignoring ${event.type} ` +
            "for other entitlements",
        );
        res.status(200).send("Ignored");
        return;
      }

      let tier;
      if (GRANTING_EVENTS.has(event.type)) tier = "pro";
      else if (event.type === REVOKING_EVENT) tier = "free";
      else if (!isTransfer) {
        // CANCELLATION, BILLING_ISSUE, TEST etc. — acknowledge so RevenueCat
        // doesn't retry, but change nothing.
        logger.info(`revenueCatWebhook: no tier change for ${event.type}`);
        res.status(200).send("OK");
        return;
      }

      try {
        const db = admin.firestore();
        const result = isTransfer ?
          await applyTransfer(db, event) :
          await applyTier(db, uid, tier, event);
        logger.info(`revenueCatWebhook: ${event.type}: ${result}`, {uid});
        res.status(200).send("OK");
      } catch (error) {
      // 500 makes RevenueCat retry with backoff, which is what we want
      // for a transient Firestore failure — the entitlement must not be
      // silently lost.
        logger.error(`revenueCatWebhook: failed on ${event.type}`, error);
        res.status(500).send("Write failed");
      }
    },
);
