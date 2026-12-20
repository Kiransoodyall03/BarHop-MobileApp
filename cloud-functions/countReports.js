/* eslint-disable max-len, valid-jsdoc, require-jsdoc -- ported from BarHop-MobileApp/cloud-functions, which documents with plain comments */

// countReports — hides a photo once 3 different users have reported it
// (MEMORY_MAP_WRAPPED_PLAN.md, step 11).
//
// Deploy from the Creator webapp repo, like the other functions here:
//   exports.countReports = require("./countReports").countReports;
//   firebase deploy --only functions:countReports
//
// To reverse a wrong hide, delete that photo's reports/{memoryId}_* docs and set
// hidden: false, so the count starts again.

const {onDocumentCreated} = require("firebase-functions/v2/firestore");
const {logger} = require("firebase-functions/v2");
const admin = require("firebase-admin");

const REPORTS_TO_HIDE = 3;

exports.countReports = onDocumentCreated("reports/{id}", async (event) => {
  // The trigger's id is {memoryId}_{uid}, so the rules already hold each person to one report.
  const memoryId = event.data?.data().memoryId;
  if (!memoryId) return;
  const db = admin.firestore();
  const count = (await db.collection("reports").where("memoryId", "==", memoryId).count().get()).data().count;
  if (count < REPORTS_TO_HIDE) return;
  const ref = db.collection("memories").doc(memoryId);
  const snap = await ref.get();
  if (!snap.exists || snap.data().hidden) return;
  await ref.update({hidden: true});
  logger.info(`countReports: hid ${memoryId} after ${count} reports`);
});
