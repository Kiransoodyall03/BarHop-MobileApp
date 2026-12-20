/* eslint-disable max-len, valid-jsdoc, require-jsdoc -- ported from BarHop-MobileApp/cloud-functions, which documents with plain comments */

// diditSession + diditWebhook — ID and liveness verification through Didit
// (MEMORY_MAP_WRAPPED_PLAN.md, step 13). Two verified people may send each
// other a friend request from a public photo.
//
// Deploy from the Creator webapp repo. Set both secrets BEFORE this file is
// exported there, or every deploy from that codebase fails:
//   firebase functions:secrets:set DIDIT_API_KEY
//   firebase functions:secrets:set DIDIT_WEBHOOK_SECRET
//   DIDIT_WORKFLOW_ID=<the KYC workflow's UUID> in functions/.env
//   exports.diditSession = require("./didit").diditSession;
//   exports.diditWebhook = require("./didit").diditWebhook;
//   firebase deploy --only functions:diditSession
//   firebase deploy --only functions:diditWebhook
// Then register the diditWebhook URL in Didit for status.updated. The API key
// needs write:sessions and delete:sessions.
//
// Nothing biometric is kept: only verifiedUsers/{uid}.verifiedAt is stored, and
// the Didit session is deleted once its result arrives.

const {onCall, onRequest, HttpsError} = require("firebase-functions/v2/https");
const {defineSecret, defineString} = require("firebase-functions/params");
const {logger} = require("firebase-functions/v2");
const admin = require("firebase-admin");
const crypto = require("crypto");

const DIDIT_API_KEY = defineSecret("DIDIT_API_KEY");
const DIDIT_WEBHOOK_SECRET = defineSecret("DIDIT_WEBHOOK_SECRET");
const DIDIT_WORKFLOW_ID = defineString("DIDIT_WORKFLOW_ID", {default: ""});

const DIDIT_API = "https://verification.didit.me/v3/session";
const MAX_SKEW_S = 300;

exports.diditSession = onCall({secrets: [DIDIT_API_KEY]}, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Sign in to verify.");
  if ((await admin.firestore().doc(`verifiedUsers/${uid}`).get()).exists) return {verified: true};
  if (!DIDIT_WORKFLOW_ID.value()) {
    logger.error("diditSession: DIDIT_WORKFLOW_ID is not set");
    throw new HttpsError("failed-precondition", "Verification isn't available yet.");
  }

  // Didit returns the user's unfinished session instead of a new one, so repeat taps don't add sessions.
  const res = await fetch(`${DIDIT_API}/`, {
    method: "POST",
    headers: {"x-api-key": DIDIT_API_KEY.value(), "Content-Type": "application/json"},
    body: JSON.stringify({workflow_id: DIDIT_WORKFLOW_ID.value(), vendor_data: uid}),
    signal: AbortSignal.timeout(10_000),
  }).catch((error) => {
    logger.error("diditSession: request failed", error);
    throw new HttpsError("unavailable", "Couldn't start verification.");
  });
  const session = res.ok ? await res.json() : null;
  if (!session?.url) {
    logger.error(`diditSession: Didit answered ${res.status}`);
    throw new HttpsError("unavailable", "Couldn't start verification.");
  }
  return {url: session.url};
});

exports.diditWebhook = onRequest({secrets: [DIDIT_API_KEY, DIDIT_WEBHOOK_SECRET]}, async (req, res) => {
  if (req.method !== "POST") return res.status(405).send("Method Not Allowed");
  if (!validSignature(req.rawBody, req.get("x-signature"), req.get("x-timestamp"), DIDIT_WEBHOOK_SECRET.value(), Date.now())) {
    return res.status(401).send("Invalid signature");
  }
  const {session_id: sessionId, vendor_data: uid, status, webhook_type: type} = req.body ?? {};
  if (type !== "status.updated") return res.status(200).send("Ignored");
  const {verify, finished} = outcomeOf(status);
  logger.info(`diditWebhook: ${status}`); // the status only, never the body

  // A throw answers 500, which Didit retries; both steps are safe to repeat.
  if (verify && typeof uid === "string" && uid && !uid.includes("/")) {
    await admin.firestore().doc(`verifiedUsers/${uid}`).set({verifiedAt: admin.firestore.FieldValue.serverTimestamp()});
  }
  if (finished) {
    const gone = await fetch(`${DIDIT_API}/${encodeURIComponent(sessionId)}/delete/`, {
      method: "DELETE",
      headers: {"x-api-key": DIDIT_API_KEY.value()},
      signal: AbortSignal.timeout(4000), // Didit waits 5 s for this webhook's answer
    });
    if (!gone.ok && gone.status !== 404) throw new Error(`Didit session delete answered ${gone.status}`);
  }
  return res.status(200).send("OK");
});

// ── Pure parts (checked offline by scripts/admin/check-functions.js) ───────

// Only Approved verifies. Nothing un-verifies, so a later failed session can't undo an approval.
function outcomeOf(status) {
  return {verify: status === "Approved", finished: status === "Approved" || status === "Declined"};
}

// X-Signature is the hex HMAC-SHA256 of the raw body; X-Timestamp is Unix seconds.
function validSignature(rawBody, signature, timestamp, secret, nowMs) {
  if (!rawBody || !signature || !secret || !(Math.abs(nowMs / 1000 - Number(timestamp)) <= MAX_SKEW_S)) return false;
  const expected = Buffer.from(crypto.createHmac("sha256", secret).update(rawBody).digest("hex"));
  const given = Buffer.from(String(signature));
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

exports._pure = {outcomeOf, validSignature};
