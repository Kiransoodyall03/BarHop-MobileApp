/* eslint-disable max-len, valid-jsdoc, require-jsdoc -- ported from BarHop-MobileApp/cloud-functions, which documents with plain comments */

// socialPushes — notifications about what other people did: friend requests and
// matches, squad joins and matches, squad chat, friends' photos, and likes on your photos.
//
// Deploy from the Creator webapp repo, like the other functions here:
//   Object.assign(exports, require("./socialPushes").triggers);
//   firebase deploy --only functions:pushFriendship,functions:pushSquad,functions:pushChat,functions:pushMatch,functions:pushMemory,functions:pushLike
//
// Opt-outs are users/{uid}.notify.{friends|squad|photos}; absent = on. Nobody is
// told about someone they blocked. Only chat, which repeats what a member typed,
// can name a venue: a push shows on a lock screen.
// shortcut: a retried event can send twice, and deleting and re-sending a friend request pushes again; keep a sent-log if people complain.

const {onDocumentCreated, onDocumentUpdated, onDocumentWritten} = require("firebase-functions/v2/firestore");
const {logger} = require("firebase-functions/v2");
const admin = require("firebase-admin");

const EXPO_PUSH_ENDPOINT = "https://exp.host/--/api/v2/push/send";
const PUSH_CHUNK = 100;
const LIKE_MILESTONES = [1, 5, 10, 25, 50, 100, 250, 500, 1000];

// Pushes `message` to everyone in `uids` who allows `category`. Never throws.
async function pushTo(uids, category, actorUid, message) {
  const targets = [...new Set(uids)].filter((uid) => uid && uid !== actorUid);
  if (targets.length === 0) return;
  try {
    const db = admin.firestore();
    const snaps = await db.getAll(...targets.map((uid) => db.doc(`users/${uid}`)));
    const tokens = tokensFor(snaps.map((s) => s.data()), category, actorUid);
    for (let i = 0; i < tokens.length; i += PUSH_CHUNK) {
      const res = await fetch(EXPO_PUSH_ENDPOINT, {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify(tokens.slice(i, i + PUSH_CHUNK).map((to) => ({to, ...message}))),
      });
      const failed = ((await res.json()).data || []).filter((t) => t.status === "error");
      if (!res.ok || failed.length) logger.warn("socialPushes: not delivered", {type: message.data.type, status: res.status, errors: failed.map((t) => t.details?.error)});
    }
  } catch (error) {
    logger.error("socialPushes: push failed", {type: message.data.type, error: String(error)});
  }
}

const pushFriendship = onDocumentWritten("friendships/{id}", async (event) => {
  const push = friendshipPush(event.data?.before?.data(), event.data?.after?.data());
  if (push) await pushTo([push.to], "friends", push.actor, push.message);
});

// Runs on every squad write, location ticks included, so it exits before reading anything.
const pushSquad = onDocumentUpdated("squads/{squadId}", async (event) => {
  for (const push of squadPushes(event.data?.before?.data(), event.data?.after?.data())) {
    await pushTo(push.to, "squad", push.actor, push.message);
  }
});

const pushChat = onDocumentCreated("squads/{squadId}/messages/{id}", async (event) => {
  const m = event.data?.data();
  if (!m) return;
  const {squadId} = event.params;
  const squad = (await admin.firestore().doc(`squads/${squadId}`).get()).data();
  const shared = squad?.memberPushTokens || {};
  await pushTo((squad?.members || []).filter((uid) => !oldAppSent(shared[m.senderId], shared[uid])), "chat", m.senderId, chatPush(m, squadId));
});

// A new like on a place that a friend already likes. userLikes exists only while its owner shares likes.
const pushMatch = onDocumentWritten("userLikes/{uid}", async (event) => {
  const me = event.params.uid;
  const was = new Set(event.data?.before?.data()?.venueIds);
  const added = (event.data?.after?.data()?.venueIds || []).filter((id) => !was.has(id));
  if (added.length === 0) return;
  const db = admin.firestore();
  const mine = await db.collection("friendships").where("users", "array-contains", me).get();
  const friends = mine.docs.map((d) => d.data())
      .filter((f) => f.status === "accepted")
      .map((f) => ({uid: f.users.find((u) => u !== me), profiles: f.profiles || {}}))
      .filter(({uid, profiles}) => !oldAppSent(profiles[me]?.expoPushToken, profiles[uid]?.expoPushToken));
  if (friends.length === 0) return;
  const likes = await db.getAll(...friends.map(({uid}) => db.doc(`userLikes/${uid}`)));
  const matched = friends.filter((_, i) => (likes[i].data()?.venueIds || []).some((id) => added.includes(id)));
  if (matched.length === 0) return;
  await pushTo(matched.map(({uid}) => uid), "matches", me, {
    title: "It's a match! 🍻",
    body: `You and ${nameOf(matched[0].profiles[me]?.displayName)} like the same place. Tap to see it.`,
    channelId: "matches",
    data: {type: "friend-match"},
  });
});

// The first photo someone shares each night, to the people who can see it.
const pushMemory = onDocumentCreated("memories/{id}", async (event) => {
  const m = event.data?.data();
  if (!m || m.visibility === "private") return;
  const db = admin.firestore();
  const tonight = await db.collection("memories").where("ownerId", "==", m.ownerId).where("nightKey", "==", m.nightKey).get();
  if (tonight.docs.some((d) => d.id !== event.params.id && d.data().visibility !== "private")) return;
  let to;
  if (m.visibility === "squad") {
    to = (await db.doc(`squads/${m.squadId}`).get()).data()?.members || [];
  } else {
    const friendships = await db.collection("friendships").where("users", "array-contains", m.ownerId).get();
    to = friendships.docs.map((d) => d.data()).filter((f) => f.status === "accepted").map((f) => f.users.find((u) => u !== m.ownerId));
  }
  await pushTo(to, "photos", m.ownerId, {
    title: `${nameOf(m.ownerName)} is out tonight 📸`,
    body: "See their photo on the map.",
    channelId: "photos",
    data: {type: "friend-photo"},
  });
});

// Likes arrive one by one, so only milestones push, and each milestone once:
// liking, unliking and liking again can't repeat it.
const pushLike = onDocumentCreated("memories/{memoryId}/likes/{uid}", async (event) => {
  const db = admin.firestore();
  const ref = db.doc(`memories/${event.params.memoryId}`);
  const reached = await db.runTransaction(async (tx) => {
    const m = (await tx.get(ref)).data();
    const milestone = milestoneOf(m?.likeCount);
    if (!m || m.hidden || milestone <= (m.likeMilestone || 0)) return null;
    tx.update(ref, {likeMilestone: milestone});
    return {owner: m.ownerId, milestone};
  });
  if (!reached) return;
  await pushTo([reached.owner], "photos", event.params.uid, {
    title: reached.milestone === 1 ? "Your photo got its first like ❤️" : `${reached.milestone} likes on your photo ❤️`,
    body: "Tap to see it and share the card.",
    channelId: "photos",
    data: {type: "photo-likes", memoryId: event.params.memoryId},
  });
});

exports.triggers = {pushFriendship, pushSquad, pushChat, pushMatch, pushMemory, pushLike};
exports.pushTo = pushTo; // countReports uses it too

// ── Pure parts (checked offline by scripts/admin/check-functions.js) ───────

// App 1.3.0 and older copy push tokens into squads and friendships, and send chat
// and match pushes from the phone. Both tokens there means that phone already told
// this person. shortcut: delete once nobody runs 1.3.0.
function oldAppSent(actorToken, targetToken) {
  return !!(actorToken && targetToken);
}

// Names are typed by users: one line, and short enough to leave room for the text.
function nameOf(name) {
  return String(name || "").replace(/\s+/g, " ").trim().slice(0, 40) || "Someone";
}

function tokensFor(users, category, actorUid) {
  return [...new Set(users
      .filter((u) => u && u.notify?.[category] !== false && !(u.blockedUids || []).includes(actorUid))
      .map((u) => u.expoPushToken)
      .filter(Boolean))];
}

function milestoneOf(likes) {
  return LIKE_MILESTONES.filter((m) => m <= (likes || 0)).pop() || 0;
}

function friendshipPush(before, after) {
  if (!after) return null;
  const from = after.requestedBy;
  const other = (after.users || []).find((u) => u !== from);
  if (!before && after.status === "pending") {
    return {to: other, actor: from, message: {
      title: "New friend request",
      body: `${nameOf(after.profiles?.[from]?.displayName)} wants to be friends on BarHop.`,
      channelId: "social",
      data: {type: "friend-request"},
    }};
  }
  if (before?.status === "pending" && after.status === "accepted") {
    return {to: from, actor: other, message: {
      title: `${nameOf(after.profiles?.[other]?.displayName)} accepted your request 🎉`,
      body: "See which bars you both like.",
      channelId: "social",
      data: {type: "friend-accepted"},
    }};
  }
  return null;
}

// Same rule as onSquadMatch.js and isVenueMatched() in the app: every member, and at least 2.
function isMatched(members, likedBy) {
  return members.length >= 2 && members.every((uid) => (likedBy || []).includes(uid));
}

function squadPushes(before, after) {
  if (!before || !after) return [];
  const was = before.members || [];
  const members = after.members || [];
  const pushes = members.filter((uid) => !was.includes(uid)).map((uid) => ({
    to: was,
    actor: uid,
    message: {
      title: `${nameOf(after.memberNames?.[uid])} joined your squad`,
      body: "Start swiping to find tonight's spot.",
      channelId: "social",
      data: {type: "squad-joined"},
    },
  }));
  // Only a new like counts: someone leaving can also complete a match, and that isn't news.
  for (const [venueId, likedBy] of Object.entries(after.likes || {})) {
    const old = before.likes?.[venueId] || [];
    const actor = likedBy.find((uid) => !old.includes(uid));
    if (!actor || !isMatched(members, likedBy) || isMatched(was, old)) continue;
    pushes.push({to: members, actor, message: { // the actor sees the match in the app
      title: "Your squad has a match! 🍻",
      body: "You all said yes to the same place. Tap to see it.",
      channelId: "social",
      data: {type: "squad-match"},
    }});
    break; // one push, however many matched at once
  }
  return pushes;
}

// squadId lets the app hide the banner while that chat is open.
function chatPush(m, squadId) {
  const text = String(m.text || "").trim();
  let body = text;
  if (m.kind === "sticker") body = "sent a sticker";
  else if (m.kind === "gif") body = "sent a GIF";
  else if (m.venueName) body = `📍 ${m.venueName}${text ? ` — ${text}` : ""}`;
  return {title: nameOf(m.senderName), body, channelId: "chat", data: {type: "squad-chat", squadId}};
}

exports._pure = {nameOf, tokensFor, milestoneOf, friendshipPush, squadPushes, chatPush};
