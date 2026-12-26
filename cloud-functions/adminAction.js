/* eslint-disable max-len, valid-jsdoc, require-jsdoc -- same plain-comment style as the files shared with BarHop-MobileApp/cloud-functions */

// adminAction — everything the one admin can do to a venue, a person or a photo,
// plus the rules for when a venue may be live (shared with the Paystack code in index.js).
//
// DEPLOY ORDER, or owners cannot add venues in between:
//   1. The website. The old one creates venues with verified: true, which the new rules refuse.
//   2. The functions, by name:
//        firebase deploy --only functions:adminAction,functions:onVenueWrite,functions:countReports,functions:deleteMyAccount,functions:createPaystackSubaccount,functions:initializePaystackSubscription,functions:paystackWebhookHandler,functions:endUnpaidPlans,functions:searchFoursquarePlaces,functions:getAdminRevenue,functions:getPlanRoute,functions:publishVenuePopularity,functions:refreshDistrictVenues
//   3. The rules: firebase deploy --only firestore:rules
// Before 2 and 3: the admin's email must show as verified in Firebase Authentication, and
// the admin must sign out and in once. Both now refuse an unverified admin email.
//
// Server-only venue fields (firestore.rules keeps owners from changing them):
//   verified    true once approved here
//   suspended   true while taken down; published is then always false
//   suspension  {withUser, wasPublished} while suspended, so a restore puts back only what was there
//   compUntil   ms; until then the venue has at least Pro for free. endUnpaidPlans ends it.

const {onCall, HttpsError} = require("firebase-functions/v2/https");
const {onDocumentWritten} = require("firebase-functions/v2/firestore");
const {logger} = require("firebase-functions/v2");
const admin = require("firebase-admin");
const {deleteUserData} = require("./deleteAccount");
const {ADMIN_EMAIL, tellAdmin} = require("./countReports");

const NEEDS_REASON = ["suspendVenue", "suspendUser", "deletePhoto", "deleteUser", "compVenue"];

// ── Who and what (pure) ─────────────────────────────────────────────────────

// The website mirrors this check to show /admin; this one is the real control.
function assertAdmin(request) {
  if (!request.auth) throw new HttpsError("unauthenticated", "User must be logged in.");
  const {email, email_verified: verified} = request.auth.token;
  if (email !== ADMIN_EMAIL || verified !== true) throw new HttpsError("permission-denied", "Admins only.");
}

const isPaidTier = (tier) => ["starter", "pro", "enterprise"].includes(tier);

// The owner's plan covers every venue; a free plan lifts one venue to at least Pro.
function venueTier(venue, ownerTier) {
  return venue.compUntil > Date.now() && ownerTier !== "enterprise" ? "pro" : ownerTier || "trial";
}

// {published: true} plus its marker when the venue may be live, else nothing.
function goLive(venue) {
  const allowed = isPaidTier(venue.subscriptionTier) && venue.verified === true && venue.suspended !== true;
  return allowed ? {published: true, hiddenUnpaid: false} : {};
}

// What an owner still has to add before their card can go live, or "".
function missingFromCard(venue) {
  return [
    !String(venue.name || "").trim() && "a name",
    !String(venue.address || "").trim() && "an address",
    !(Number.isFinite(venue.latitude) && Number.isFinite(venue.longitude)) && "a map location",
    !(venue.images || []).some(Boolean) && "a photo",
  ].filter(Boolean).join(", ");
}

function suspended(venue, withUser) {
  const wasPublished = venue.suspended ? venue.suspension?.wasPublished === true : venue.published === true;
  return {suspended: true, published: false, suspension: {withUser, wasPublished}};
}

function restored(venue) {
  const update = {suspended: false, suspension: null};
  if (!venue.suspension?.wasPublished && !venue.hiddenUnpaid) return update;
  const live = goLive({...venue, suspended: false});
  // The plan ended while it was suspended: the next payment brings it back.
  return {...update, ...(live.published ? live : {hiddenUnpaid: true})};
}

// ── Database helpers ────────────────────────────────────────────────────────

function refuse(message, code = "failed-precondition") {
  throw new HttpsError(code, message);
}

/** Updates one venue with what change(venue) returns, in a transaction so a payment cannot slip in between. */
async function changeVenue(db, id, change) {
  const ref = db.collection("venues").doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) refuse("This venue does not exist.", "not-found");
    const update = change(snap.data());
    tx.update(ref, update);
    return {...snap.data(), ...update};
  });
}

/** Updates all of an owner's venues; change(venue, id) returns the fields to write, or null. */
async function updateVenues(db, ownerId, change) {
  await db.runTransaction(async (tx) => {
    const venues = await tx.get(db.collection("venues").where("ownerId", "==", ownerId));
    venues.forEach((doc) => {
      const update = change(doc.data(), doc.id);
      if (update) tx.update(doc.ref, update);
    });
  });
}

async function updateAll(db, query, update) {
  const writer = db.bulkWriter();
  const docs = (await query.get()).docs;
  // close() alone hides failed writes.
  await Promise.all([...docs.map((d) => writer.update(d.ref, update)), writer.close()]);
}

/** The account named by uid or email; never the admin's own. */
async function targetUser(id, request) {
  const auth = admin.auth();
  const user = await (id.includes("@") ? auth.getUserByEmail(id) : auth.getUser(id)).catch((error) => {
    if (error.code === "auth/user-not-found") refuse("No account has this email or ID.", "not-found");
    throw error;
  });
  if (user.uid === request.auth.uid || user.email === ADMIN_EMAIL) refuse("You cannot do this to the admin account.");
  return user.uid;
}

// ── Actions ─────────────────────────────────────────────────────────────────

const ACTIONS = {
  async approveVenue(db, {id}) {
    const found = (await db.collection("venues").doc(id).get()).data();
    if (found?.placeId) {
      const same = await db.collection("venues").where("placeId", "==", found.placeId).get();
      const taken = same.docs.find((d) => d.id !== id && d.data().verified === true && d.data().suspended !== true);
      if (taken) refuse(`Another approved venue already uses this Foursquare place: ${taken.id}.`);
    }
    const venue = await changeVenue(db, id, (v) => {
      if (v.verified === true) refuse("This venue is already approved.");
      // The owner can edit until it is approved, so the check above must still hold.
      if ((v.placeId || "") !== (found?.placeId || "")) refuse("This venue just changed. Check it again.");
      const missing = missingFromCard(v);
      if (missing) refuse(`This venue card still needs: ${missing}.`);
      return {verified: true, ...goLive({...v, verified: true})};
    });
    return {published: venue.published === true};
  },

  async suspendVenue(db, {id}) {
    await changeVenue(db, id, (v) => suspended(v, false));
  },

  async restoreVenue(db, {id}) {
    const venue = await changeVenue(db, id, (v) => {
      if (v.suspended !== true) refuse("This venue is not suspended.");
      return restored(v);
    });
    return {published: venue.published === true};
  },

  async compVenue(db, {id, months}) {
    const until = new Date();
    until.setMonth(until.getMonth() + months);
    const compUntil = until.getTime();
    const venue = await changeVenue(db, id, (v) => {
      const missing = missingFromCard(v);
      if (missing) refuse(`This venue card still needs: ${missing}.`);
      const update = {compUntil, subscriptionTier: v.subscriptionTier === "enterprise" ? "enterprise" : "pro"};
      return {...update, ...goLive({...v, ...update})};
    });
    return {published: venue.published === true, compUntil};
  },

  // The current sign-in keeps working for up to an hour; Firebase cannot cut that short.
  async suspendUser(db, {id}, request) {
    const uid = await targetUser(id, request);
    // First, so a run that fails halfway can still be restored.
    await db.doc(`users/${uid}`).set({suspended: true}, {merge: true});
    await admin.auth().updateUser(uid, {disabled: true});
    await admin.auth().revokeRefreshTokens(uid);
    await updateVenues(db, uid, (v) => v.suspended ? null : suspended(v, true));
    const visible = db.collection("memories").where("ownerId", "==", uid)
        .where("visibility", "==", "public").where("hidden", "==", false);
    await updateAll(db, visible, {hidden: true, hiddenBySuspend: true});
  },

  async restoreUser(db, {id}, request) {
    const uid = await targetUser(id, request);
    const ref = db.doc(`users/${uid}`);
    if ((await ref.get()).data()?.suspended !== true) refuse("This account is not suspended.");
    await updateVenues(db, uid, (v) => v.suspended && v.suspension?.withUser ? restored(v) : null);
    const hidden = db.collection("memories").where("ownerId", "==", uid).where("hiddenBySuspend", "==", true);
    await updateAll(db, hidden, {hidden: false, hiddenBySuspend: false});
    await admin.auth().updateUser(uid, {disabled: false});
    await ref.update({suspended: false});
  },

  async deletePhoto(db, {id}) {
    const ref = db.doc(`memories/${id}`);
    const photo = (await ref.get()).data();
    if (!photo) refuse("This photo does not exist.", "not-found");
    // Files first: without the document, a second try could not find them. Every folder,
    // because a change of audience can leave the old copy behind.
    const bucket = admin.storage().bucket();
    for (const folder of ["public", "friends", "squad", "private"]) {
      for (const side of ["back", "front"]) {
        await bucket.file(`memories/${photo.ownerId}/${folder}/${id}_${side}.jpg`).delete({ignoreNotFound: true});
      }
    }
    await db.recursiveDelete(ref);
  },

  async deleteUser(db, {id}, request) {
    const uid = await targetUser(id, request);
    if (!(await deleteUserData(uid))) {
      refuse("This is a business account. End its plan in Paystack and remove its venues and business details first.");
    }
  },
};

function checkInput(data) {
  const {action, id, reason, months} = data || {};
  if (!Object.hasOwn(ACTIONS, action)) refuse("Unknown action.", "invalid-argument");
  if (typeof id !== "string" || !/^[^/\s]{1,320}$/.test(id) || /^\.{1,2}$|^__/.test(id)) refuse("Missing or wrong ID.", "invalid-argument");
  const why = typeof reason === "string" ? reason.trim() : "";
  if (why.length > 500 || (NEEDS_REASON.includes(action) && why.length < 3)) refuse("Give a reason of 3 to 500 characters.", "invalid-argument");
  if (action === "compVenue" && !(Number.isInteger(months) && months >= 1 && months <= 12)) refuse("Choose 1 to 12 months.", "invalid-argument");
}

exports.adminAction = onCall({timeoutSeconds: 300}, async (request) => {
  assertAdmin(request);
  const db = admin.firestore();
  const data = request.data || {};
  const text = (value, max) => typeof value === "string" ? value.trim().slice(0, max) : null;
  const log = (ok, error) => db.collection("adminLog").add({
    action: text(data.action, 40), targetId: text(data.id, 320), reason: text(data.reason, 500),
    months: Number.isInteger(data.months) ? data.months : null,
    adminEmail: request.auth.token.email, ok, error, at: admin.firestore.FieldValue.serverTimestamp(),
  }).catch((e) => logger.error("adminAction: not logged", {action: data.action, error: String(e)}));
  try {
    checkInput(data);
    const result = await ACTIONS[data.action](db, data, request);
    await log(true, null);
    return {ok: true, ...result};
  } catch (error) {
    await log(false, String(error.message || error).slice(0, 500));
    if (error instanceof HttpsError) throw error;
    logger.error("adminAction: failed", {action: data.action, error: String(error)});
    throw new HttpsError("internal", "This did not finish. Try again.");
  }
});

// ── Venue trigger ───────────────────────────────────────────────────────────

const isWaiting = (v) => !!v && isPaidTier(v.subscriptionTier) && v.verified !== true && v.suspended !== true;

// A paying owner's new venue gets their plan, and the admin hears about a paid venue to approve.
exports.onVenueWrite = onDocumentWritten("venues/{id}", async (event) => {
  const before = event.data?.before?.data();
  const after = event.data?.after?.data();
  if (!after) return;
  if (!before && !isPaidTier(after.subscriptionTier)) {
    const owner = (await admin.firestore().doc(`users/${after.ownerId}`).get()).data();
    // This write runs the trigger again, and that run tells the admin.
    if (isPaidTier(owner?.subscriptionTier)) await event.data.after.ref.update({subscriptionTier: owner.subscriptionTier});
    return;
  }
  if (isWaiting(after) && !isWaiting(before)) {
    await tellAdmin("venue-approval", "A venue is waiting for approval", "Check it in the BarHop Creator admin console.");
  }
});

Object.assign(exports, {assertAdmin, isPaidTier, venueTier, goLive, missingFromCard, updateVenues});
