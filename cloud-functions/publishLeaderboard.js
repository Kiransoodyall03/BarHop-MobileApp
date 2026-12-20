/* eslint-disable max-len, valid-jsdoc, require-jsdoc -- ported from BarHop-MobileApp/cloud-functions, which documents with plain comments */

// publishLeaderboard — this week's most-liked venues and people, hourly
// (MEMORY_MAP_WRAPPED_PLAN.md, step 12).
//
// Deploy from the Creator webapp repo, like the other functions here:
//   exports.publishLeaderboard = require("./publishLeaderboard").publishLeaderboard;
//   firebase deploy --only functions:publishLeaderboard
//
// Needs the memories index (visibility, hidden, createdAt desc) from firestore.indexes.json.

const {onSchedule} = require("firebase-functions/v2/scheduler");
const {logger} = require("firebase-functions/v2");
const admin = require("firebase-admin");
const {nightKeyOf, nightStartMs} = require("./publishVenuePopularity")._pure;

const TOP = 50;
const DAY_MS = 86_400_000;

exports.publishLeaderboard = onSchedule(
    {schedule: "every 60 minutes", timeZone: "Africa/Johannesburg", retryCount: 0},
    async () => {
      const db = admin.firestore();
      const weekKey = weekKeyOf(nightKeyOf(Date.now()));
      const snap = await db.collection("memories")
          .where("visibility", "==", "public")
          .where("hidden", "==", false)
          .where("createdAt", ">=", admin.firestore.Timestamp.fromMillis(nightStartMs(weekKey)))
          .orderBy("createdAt", "desc")
          .get();
      const {venues, users} = rowsFrom(snap.docs.map((d) => d.data()));
      const batch = db.batch();
      batch.set(db.doc("leaderboard/venues"), {weekKey, rows: venues});
      batch.set(db.doc("leaderboard/users"), {weekKey, rows: users});
      await batch.commit();
      logger.info(`publishLeaderboard: ${weekKey}, ${snap.size} photos, ${venues.length} venues, ${users.length} users`);
    },
);

// ── Pure parts (checked offline by scripts/admin/check-functions.js) ───────

// Night key of that week's Monday.
function weekKeyOf(nightKey) {
  const ms = Date.parse(`${nightKey}T00:00:00Z`);
  const sinceMonday = (new Date(ms).getUTCDay() + 6) % 7;
  return new Date(ms - sinceMonday * DAY_MS).toISOString().slice(0, 10);
}

// Ranks venues and owners by likes. `memories` is newest first, so a person's
// name and photo come from their latest post.
function rowsFrom(memories) {
  const venues = new Map();
  const users = new Map();
  for (const m of memories) {
    if (m.visibility !== "public" || m.hidden || !(m.likeCount > 0)) continue;
    venues.set(m.venueKey, {key: m.venueKey, likes: (venues.get(m.venueKey)?.likes ?? 0) + m.likeCount});
    const user = users.get(m.ownerId) ?? {key: m.ownerId, name: m.ownerName, ...(m.ownerPhoto ? {photo: m.ownerPhoto} : {}), likes: 0};
    users.set(m.ownerId, {...user, likes: user.likes + m.likeCount});
  }
  const top = (map) => [...map.values()].sort((a, b) => b.likes - a.likes).slice(0, TOP);
  return {venues: top(venues), users: top(users)};
}

exports._pure = {weekKeyOf, rowsFrom};
