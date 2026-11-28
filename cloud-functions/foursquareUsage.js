const admin = require("firebase-admin");

/**
 * Records Foursquare API usage into a per-month counter document
 * (apiUsage/foursquare_YYYY-MM) so the admin console can track spend. Two
 * independent axes are counted, because they bill against different pools:
 *
 *   {type}Calls   WHICH SUBSYSTEM spent it — "refresh" or "search".
 *   premiumCalls  WHICH RATE it billed at. Pro calls draw on the 500/month
 *                 free allowance; Premium calls have no free allowance and are
 *                 billed from purchased credits. Pro-billed = total − premium.
 *
 * Only count calls actually BILLED. A request refused for lack of credits (429)
 * costs nothing and must not eat the visible allowance — at 500 free calls a
 * month there is not enough headroom to be sloppy about it.
 *
 * Best-effort: callers should not let a usage-write failure fail their main
 * work.
 * @param {FirebaseFirestore.Firestore} db Firestore instance.
 * @param {string} type Call bucket — "refresh" or "search".
 * @param {number} count Number of billed API calls to add.
 * @param {number} [premium] How many of those billed at the Premium rate.
 * @return {Promise<void>}
 */
async function recordFoursquareUsage(db, type, count, premium = 0) {
  if (!count) return;
  const month = new Date().toISOString().slice(0, 7); // YYYY-MM
  await db.collection("apiUsage").doc(`foursquare_${month}`).set({
    provider: "foursquare",
    month,
    [`${type}Calls`]: admin.firestore.FieldValue.increment(count),
    totalCalls: admin.firestore.FieldValue.increment(count),
    premiumCalls: admin.firestore.FieldValue.increment(premium),
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
  }, {merge: true});
}

module.exports = {recordFoursquareUsage};
