/* eslint-disable max-len, valid-jsdoc, require-jsdoc -- ported from BarHop-MobileApp/cloud-functions, which documents with plain comments */

// deleteMyAccount — Profile > Delete account (Google Play account deletion
// policy, POPIA s24). Deletes the caller's consumer data, their photos in
// Storage, and finally their Firebase Auth account.
//
// Deploy from the Creator webapp repo, like the other functions here:
//   exports.deleteMyAccount = require("./deleteAccount").deleteMyAccount;
//   firebase deploy --only functions:deleteMyAccount
//
// Safe to run twice: every step deletes what is still there, and the Auth user
// goes last, so a failure halfway leaves the user able to try again.
// shortcut: likes the user gave on other people's photos (memories/*/likes/{uid}),
// their reports and RevenueCat's customer record stay; the likes and reports hold
// only the uid. Delete them too if a data request ever asks for it.

const {onCall, HttpsError} = require("firebase-functions/v2/https");
const {logger} = require("firebase-functions/v2");
const admin = require("firebase-admin");
const {FieldPath, FieldValue} = require("firebase-admin/firestore");

exports.deleteMyAccount = onCall({timeoutSeconds: 300}, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Sign in first.");
  const db = admin.firestore();

  // The users doc is shared with the Creator webapp: never delete a venue owner's
  // business account from the consumer app.
  const owned = await db.collection("venues").where("ownerId", "==", uid).limit(1).get();
  if (!owned.empty) {
    throw new HttpsError("failed-precondition", "This account also runs a venue on BarHop Creator. Contact support to delete it.");
  }

  const writer = db.bulkWriter();
  const del = (ref) => writer.delete(ref);
  const query = async (q) => (await q.get()).docs;
  const idPrefix = (name) => db.collection(name)
      .where(FieldPath.documentId(), ">=", `${uid}_`)
      .where(FieldPath.documentId(), "<", `${uid}_`);

  // Squads: leave each one the way the app does, or end it when they host it.
  for (const s of await query(db.collection("squads").where("members", "array-contains", uid))) {
    const squad = s.data();
    for (const m of await query(s.ref.collection("messages").where("senderId", "==", uid))) {
      writer.update(m.ref, {senderName: "Deleted user"});
    }
    if (squad.hostId === uid) {
      writer.update(s.ref, {isActive: false, memberLocations: FieldValue.delete()});
    } else {
      const gone = FieldValue.delete();
      writer.update(s.ref, {
        members: FieldValue.arrayRemove(uid),
        [`memberNames.${uid}`]: gone, [`memberPhotos.${uid}`]: gone,
        [`memberLocations.${uid}`]: gone, [`memberPushTokens.${uid}`]: gone,
      });
    }
  }
  for (const d of await query(db.collection("squadPins").where("hostId", "==", uid))) del(d.ref);

  for (const d of await query(db.collection("friendships").where("users", "array-contains", uid))) del(d.ref);
  for (const d of await query(db.collection("nightLinks").where("users", "array-contains", uid))) del(d.ref);
  for (const d of await query(db.collection("nightInvites").where("ownerId", "==", uid))) del(d.ref);
  for (const d of await query(db.collection("friendCodes").where("uid", "==", uid))) del(d.ref);
  for (const d of await query(idPrefix("visits"))) del(d.ref);
  for (const d of await query(idPrefix("wrapped"))) del(d.ref);
  for (const name of ["userLikes", "itineraries", "verifiedUsers"]) del(db.doc(`${name}/${uid}`));
  await writer.close();

  // Photos, with their likes subcollections, then the files.
  for (const d of await query(db.collection("memories").where("ownerId", "==", uid))) await db.recursiveDelete(d.ref);
  const bucket = admin.storage().bucket();
  await bucket.deleteFiles({prefix: `memories/${uid}/`});
  await bucket.file(`avatars/${uid}.jpg`).delete({ignoreNotFound: true});

  // The profile and its subcollections (swipedVenues, tasteProfile, squadSeen), then the login.
  await db.recursiveDelete(db.doc(`users/${uid}`));
  await admin.auth().deleteUser(uid).catch((e) => {
    if (e.code !== "auth/user-not-found") throw e;
  });
  logger.info("deleteMyAccount: deleted", {uid});
  return {deleted: true};
});
