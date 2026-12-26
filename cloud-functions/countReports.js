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
// Someone can still post many messages and report each one, so the pushes are limited too.
const PUSH_GAP_MS = 10 * 60 * 1000;

exports.countReports = onDocumentCreated("reports/{id}", async (event) => {
  // The trigger's id is {memoryId}_{uid}, so the rules already hold each person to one report.
  const memoryId = event.data?.data().memoryId;
  if (!memoryId) return;
  const db = admin.firestore();
  const count = (await db.collection("reports").where("memoryId", "==", memoryId).count().get()).data().count;
  if (memoryId.startsWith("chat~")) await saveActualMessage(db, event.data.ref, memoryId);
  if (count === 1) {
    const what = memoryId.startsWith("chat~") ? "chat message" : memoryId.startsWith("user~") ? "person" : "photo";
    logger.warn(`countReports: new ${what} report`, {memoryId});
    if (await mayPush(db)) await tellAdmin("report", `New ${what} report`, "Review it in the BarHop Creator admin console.");
  }
  if (count < REPORTS_TO_HIDE) return;
  const ref = db.collection("memories").doc(memoryId);
  const snap = await ref.get();
  if (!snap.exists || (snap.data().hidden && !snap.data().hiddenBySuspend)) return;
  // Clearing the marker keeps it hidden when a suspended owner is restored.
  await ref.update({hidden: true, hiddenBySuspend: false});
  logger.info(`countReports: hid ${memoryId} after ${count} reports`);
});

// The reason is typed by the reporter's phone, so the admin also gets the real message.
// actualText is null when it is gone. Same order as reportMessage() in the app.
async function saveActualMessage(db, reportRef, memoryId) {
  const [, squadId, messageId] = memoryId.split("~");
  const m = squadId && messageId ? (await db.doc(`squads/${squadId}/messages/${messageId}`).get()).data() : null;
  await reportRef.update({
    actualText: m ? m.text || m.gifUrl || m.sticker || m.venueName || "" : null,
    actualSenderId: m?.senderId ?? null,
  }).catch((error) => logger.warn("countReports: real message not saved", {memoryId, error: String(error)}));
}

/** False when a report push already went out in the last 10 minutes. */
async function mayPush(db) {
  const ref = db.doc("adminState/reportPush"); // no rules match it, so clients are refused
  return db.runTransaction(async (tx) => {
    const now = Date.now();
    if (now - ((await tx.get(ref)).data()?.at ?? 0) < PUSH_GAP_MS) return false;
    tx.set(ref, {at: now});
    return true;
  });
}

// Never throws: a missing admin account must not stop a photo being hidden.
async function tellAdmin(type, title, body) {
  const user = await admin.auth().getUserByEmail(ADMIN_EMAIL).catch(() => null);
  if (!user) return;
  await pushTo([user.uid], "reports", null, {title, body, channelId: "social", data: {type}});
}

Object.assign(exports, {ADMIN_EMAIL, tellAdmin}); // adminAction uses them too
