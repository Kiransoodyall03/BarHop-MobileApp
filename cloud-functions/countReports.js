/* eslint-disable max-len, valid-jsdoc, require-jsdoc -- ported from BarHop-MobileApp/cloud-functions, which documents with plain comments */

// countReports — hides a photo once 3 different users have reported it
// (MEMORY_MAP_WRAPPED_PLAN.md, step 11), and tells the admin about every newly
// reported photo or chat message. They are reviewed in the Creator webapp's
// admin console, under Reports.
//
// Deploy from the Creator webapp repo, like the other functions here:
//   exports.countReports = require("./countReports").countReports;
//   firebase deploy --only functions:countReports
//
// To reverse a wrong hide, choose Keep there: it deletes that photo's
// reports/{memoryId}_* docs and sets hidden: false, so the count starts again.

const {onDocumentCreated} = require("firebase-functions/v2/firestore");
const {logger} = require("firebase-functions/v2");
const admin = require("firebase-admin");
const {pushTo} = require("./socialPushes");

const REPORTS_TO_HIDE = 3;
// Same account as isAdmin() in firestore.rules. The push reaches the phone where it is signed in to BarHop.
const ADMIN_EMAIL = "kiransoodyall03@gmail.com";

exports.countReports = onDocumentCreated("reports/{id}", async (event) => {
  // The trigger's id is {memoryId}_{uid}, so the rules already hold each person to one report.
  const memoryId = event.data?.data().memoryId;
  if (!memoryId) return;
  const db = admin.firestore();
  const count = (await db.collection("reports").where("memoryId", "==", memoryId).count().get()).data().count;
  if (count === 1) await tellAdmin(memoryId);
  if (count < REPORTS_TO_HIDE) return;
  const ref = db.collection("memories").doc(memoryId);
  const snap = await ref.get();
  if (!snap.exists || snap.data().hidden) return;
  await ref.update({hidden: true});
  logger.info(`countReports: hid ${memoryId} after ${count} reports`);
});

// Never throws: a missing admin account must not stop a photo being hidden.
async function tellAdmin(memoryId) {
  const what = memoryId.startsWith("chat~") ? "chat message" : "photo";
  logger.warn(`countReports: new ${what} report`, {memoryId});
  const user = await admin.auth().getUserByEmail(ADMIN_EMAIL).catch(() => null);
  if (!user) return;
  await pushTo([user.uid], "reports", null, {
    title: `New ${what} report`,
    body: "Review it in the BarHop Creator admin console.",
    channelId: "social",
    data: {type: "report"},
  });
}
