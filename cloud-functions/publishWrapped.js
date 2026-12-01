/* eslint-disable max-len, valid-jsdoc, require-jsdoc -- ported from BarHop-MobileApp/cloud-functions, which documents with plain comments */

// publishWrapped — builds Monthly and Annual Wrapped docs and sends their pushes
// (MEMORY_MAP_WRAPPED_PLAN.md, settled question f, Cloud functions).
//
// Deploy from the Creator webapp repo, like the other functions here:
//   exports.publishWrapped = require("./publishWrapped").publishWrapped;
//   firebase deploy --only functions:publishWrapped
//
// Runs 10:00 SAST on the 1st and the 9th:
// - the 1st builds last month and pushes (1 December from 2027 also teases the annual);
// - the 9th rebuilds last month with push off (late visits, new hides), and on
//   9 December from 2027 builds the year (nights 1 Jan to 8 Dec) and pushes.
//   The 9th, not earlier: a visit can sit in a phone's offline queue for up to
//   7 days, so a night on the last of the month can arrive as late as the 8th.
// It never reads swipedVenues or itineraries: Wrapped is built from real visits only.

const {onSchedule} = require("firebase-functions/v2/scheduler");
const {logger} = require("firebase-functions/v2");
const admin = require("firebase-admin");
const {nightKeyOf, nightStartMs} = require("./publishVenuePopularity")._pure;

const HOUR_MS = 3_600_000;
const SAST_OFFSET_MS = 2 * HOUR_MS;
const MIN_NIGHTS = 2; // a month or year with fewer nights gets no Wrapped and no push
const FIRST_ANNUAL_YEAR = 2027;
const TOP_VENUES = 5;
const CREW_MAX = 5;
const MIN_PERCENTILE_USERS = 30;
const NIGHT_OWL_MS = 18 * HOUR_MS; // 23:00 on the 05:00 night clock
const PUSH_CHUNK = 100;
const GET_ALL_CHUNK = 100;
const EXPO_PUSH_ENDPOINT = "https://exp.host/--/api/v2/push/send";
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

exports.publishWrapped = onSchedule(
    {
      schedule: "0 10 1,9 * *",
      timeZone: "Africa/Johannesburg",
      timeoutSeconds: 540,
      memory: "512MiB",
      // Builds overwrite with set(), so a rerun is safe, but a retry would push twice.
      retryCount: 0,
    },
    async () => {
      const db = admin.firestore();
      for (const run of periodsFor(Date.now())) {
        await runWrapped(db, run.period, run);
      }
    },
);

// ── Pure parts (checked offline by scripts/admin/check-functions.js) ───────

function sastParts(ms) {
  const d = new Date(ms + SAST_OFFSET_MS);
  return {y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, day: d.getUTCDate()};
}

const pad = (n) => String(n).padStart(2, "0");

// Which periods today's run builds. Any other date builds nothing.
function periodsFor(nowMs) {
  const {y, m, day} = sastParts(nowMs);
  const lastMonth = m === 1 ? `${y - 1}-12` : `${y}-${pad(m - 1)}`;
  const december = m === 12 && y >= FIRST_ANNUAL_YEAR;
  if (day === 1) return [{period: lastMonth, push: true, teaser: december}];
  if (day === 9) {
    const runs = [{period: lastMonth, push: false, teaser: false}];
    if (december) runs.push({period: String(y), push: true, teaser: false});
    return runs;
  }
  return [];
}

// Inclusive nightKey range for 'YYYY-MM' or 'YYYY' (the year stops at 8 Dec, the day before it is built).
function nightRange(period) {
  return period.length === 4 ? [`${period}-01-01`, `${period}-12-08`] : [`${period}-01`, `${period}-31`];
}

const ms = (v) => (v && typeof v.toMillis === "function" ? v.toMillis() : Number(v) || 0);
const pairId = (a, b) => [a, b].sort().join("_");

// Share of values strictly below v. Null below 30 users, so small groups never reveal each other.
function percentileRank(values, v) {
  if (values.length < MIN_PERCENTILE_USERS) return null;
  return values.filter((x) => x < v).length / values.length;
}

function personaOf(s) {
  if (s.nights >= 4 && s.topVenueNights / s.nights >= 0.5) return "The Regular";
  if (s.distinctVenues >= 6 && s.distinctVenues / s.visitCount >= 0.6) return "The Explorer";
  if (s.lateArrivals / s.visitCount >= 0.5) return "The Night Owl";
  if (s.squadNights / s.nights >= 0.5) return "The Squad Captain";
  return "The Good-Timer";
}

/**
 * Builds every user's Wrapped for one period.
 * input: {period, annual, visits: [{ownerId, venueKey, venueName, nightKey, arrivedAt, squadId}],
 *   memories: [{id, ownerId, venueKey, nightKey, visibility, hidden, likeCount}],
 *   hiddenByUid: {uid: {venues, nights}},
 *   friendships: {pairId: {status, acceptedAt, profiles}}}
 * Returns {uid: wrappedDoc} for users with at least MIN_NIGHTS nights.
 */
function buildWrapped({period, annual, visits, memories, hiddenByUid, friendships}) {
  const hidden = (uid) => hiddenByUid[uid] || {};
  const isHidden = (uid, venueKey, nightKey) =>
    (hidden(uid).venues || []).includes(venueKey) || (hidden(uid).nights || []).includes(nightKey);

  // Hidden visits leave both your own stats and other people's crews.
  const clean = visits.filter((v) => v.nightKey === nightKeyOf(ms(v.arrivedAt)) && !isHidden(v.ownerId, v.venueKey, v.nightKey));

  const byOwner = new Map();
  for (const v of clean) {
    if (!byOwner.has(v.ownerId)) byOwner.set(v.ownerId, []);
    byOwner.get(v.ownerId).push(v);
  }
  // Each owner's public, non-hidden photos, grouped once rather than scanned per user.
  const publicByOwner = new Map();
  for (const m of memories) {
    if (m.visibility !== "public" || m.hidden || isHidden(m.ownerId, m.venueKey, m.nightKey)) continue;
    if (!publicByOwner.has(m.ownerId)) publicByOwner.set(m.ownerId, []);
    publicByOwner.get(m.ownerId).push(m);
  }
  const atVenueNight = new Map(); // `${venueKey}|${nightKey}` -> Set(uid)
  for (const v of clean) {
    const k = `${v.venueKey}|${v.nightKey}`;
    if (!atVenueNight.has(k)) atVenueNight.set(k, new Set());
    atVenueNight.get(k).add(v.ownerId);
  }

  const stats = new Map();
  for (const [uid, own] of byOwner) {
    const nights = new Set(own.map((v) => v.nightKey));
    const venueNights = new Map();
    const names = new Map();
    for (const v of own) {
      venueNights.set(v.venueKey, new Set([...(venueNights.get(v.venueKey) || []), v.nightKey]));
      names.set(v.venueKey, v.venueName);
    }
    const ranked = [...venueNights].sort((a, b) => b[1].size - a[1].size || a[0].localeCompare(b[0]));
    const weekdayCounts = new Map();
    for (const n of nights) {
      const wd = WEEKDAYS[new Date(`${n}T12:00:00Z`).getUTCDay()];
      weekdayCounts.set(wd, (weekdayCounts.get(wd) || 0) + 1);
    }
    const latest = own.reduce((best, v) => (!best || ms(v.arrivedAt) - nightStartMs(v.nightKey) > ms(best.arrivedAt) - nightStartMs(best.nightKey) ? v : best), null);
    stats.set(uid, {
      own,
      nights: nights.size,
      nightKeys: [...nights].sort(),
      visitCount: own.length,
      distinctVenues: venueNights.size,
      topVenueNights: ranked[0] ? ranked[0][1].size : 0,
      topVenues: ranked.slice(0, TOP_VENUES).map(([venueKey, n]) => ({venueKey, name: names.get(venueKey), nights: n.size, nightKeys: [...n].sort()})),
      busiestWeekday: [...weekdayCounts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
      latestArrival: latest ? new Date(ms(latest.arrivedAt) + SAST_OFFSET_MS).toISOString().slice(11, 16) : null,
      lateArrivals: own.filter((v) => ms(v.arrivedAt) - nightStartMs(v.nightKey) >= NIGHT_OWL_MS).length,
      squadNights: new Set(own.filter((v) => v.squadId).map((v) => v.nightKey)).size,
    });
  }

  const active = [...stats.values()];
  const nightValues = active.map((s) => s.nights);
  const venueValues = active.map((s) => s.distinctVenues);
  const out = {};

  for (const [uid, s] of stats) {
    if (s.nights < MIN_NIGHTS) continue;

    // Top photo: the owner's own most-liked public, non-hidden photo. Stored as an id only.
    const top = (publicByOwner.get(uid) || [])
        .slice()
        .sort((a, b) => (b.likeCount || 0) - (a.likeCount || 0))[0];

    // Crew: accepted friends at the same venue on the same night, after the friendship was accepted.
    const shared = new Map();
    for (const v of s.own) {
      for (const other of atVenueNight.get(`${v.venueKey}|${v.nightKey}`) || []) {
        if (other === uid) continue;
        const f = friendships[pairId(uid, other)];
        if (!f || f.status !== "accepted") continue;
        // Accepts from 1.3.0 have no acceptedAt; their updatedAt is the accept time or later, so it never counts a night from before.
        if (nightStartMs(v.nightKey) < ms(f.acceptedAt ?? f.updatedAt)) continue;
        shared.set(other, new Set([...(shared.get(other) || []), v.nightKey]));
      }
    }
    const crew = [...shared]
        .sort((a, b) => b[1].size - a[1].size || a[0].localeCompare(b[0]))
        .slice(0, CREW_MAX)
        .map(([other, sharedNights]) => {
          const p = (friendships[pairId(uid, other)].profiles || {})[other] || {};
          return {uid: other, name: p.displayName || "A friend", photo: p.photoURL || null, nightKeys: [...sharedNights].sort()};
        });

    const doc = {
      ownerId: uid,
      period,
      nights: s.nights,
      // Night keys let the owner's phone drop a night hidden after this build (the year is never rebuilt).
      nightKeys: s.nightKeys,
      topVenues: s.topVenues,
      topPhoto: top ? {memoryId: top.id} : null,
      crew,
      deep: {distinctVenues: s.distinctVenues, busiestWeekday: s.busiestWeekday, latestArrival: s.latestArrival, squadNights: s.squadNights},
    };
    if (annual) {
      doc.persona = personaOf(s);
      const nightsPct = percentileRank(nightValues, s.nights);
      doc.percentiles = nightsPct === null ? null : {nights: nightsPct, venues: percentileRank(venueValues, s.distinctVenues)};
    }
    out[uid] = doc;
  }
  return out;
}

// venueKey -> {name, photo}, today's values. A claimed venue's own name and image
// win over its Foursquare stub's.
function venueInfoMap(districtSnapshots, creatorVenues) {
  const map = new Map();
  for (const snap of districtSnapshots) {
    for (const s of snap.venues || []) if (s.placeId) map.set(s.placeId, {name: s.name || null, photo: s.photoUrl || null});
  }
  for (const v of creatorVenues) {
    const key = v.placeId || v.id;
    const image = (v.images || []).find((u) => typeof u === "string" && u.length > 0);
    const prev = map.get(key) || {};
    map.set(key, {name: v.name || prev.name || null, photo: image || prev.photo || null});
  }
  return map;
}

// Every top venue gets its current name (a visit keeps the name from the night,
// and claimed venues get renamed) and a photo, or null for a coloured initial tile.
function withVenueInfo(docs, info) {
  for (const d of Object.values(docs)) {
    d.topVenues = d.topVenues.map((v) => {
      const i = info.get(v.venueKey) || {};
      return {...v, name: i.name || v.name, photo: i.photo || null};
    });
  }
  return docs;
}

function pushMessage(period, teaser) {
  if (period.length === 4) {
    return {title: `Your ${period} Wrapped is here`, body: "Your year in nightlife, ready to share.", data: {type: "year", period}};
  }
  const month = MONTHS[Number(period.slice(5, 7)) - 1];
  const body = teaser ?
    `Your ${month} recap is ready. Your ${period.slice(0, 4)} Wrapped drops 9 December.` :
    `Your ${month} recap is ready. See where the month took you.`;
  return {title: `Your ${month} Wrapped`, body, data: {type: "month", period}};
}

// ── Firestore + push ───────────────────────────────────────────────────────

async function getAllInChunks(db, refs) {
  const snaps = [];
  for (let i = 0; i < refs.length; i += GET_ALL_CHUNK) snaps.push(...(await db.getAll(...refs.slice(i, i + GET_ALL_CHUNK))));
  return snaps;
}

// write: false builds and returns the docs without saving or pushing (scripts/forceWrapped.js dry run).
async function runWrapped(db, period, {push = false, teaser = false, write = true} = {}) {
  const annual = period.length === 4;
  const [from, to] = nightRange(period);
  const range = (col) => db.collection(col).where("nightKey", ">=", from).where("nightKey", "<=", to).get();
  const [visitSnap, memorySnap] = await Promise.all([range("visits"), range("memories")]);
  const visits = visitSnap.docs.map((d) => d.data());
  const memories = memorySnap.docs.map((d) => ({id: d.id, ...d.data()}));

  const uids = [...new Set(visits.map((v) => v.ownerId))];
  const userSnaps = await getAllInChunks(db, uids.map((u) => db.collection("users").doc(u)));
  const users = {};
  for (const s of userSnaps) if (s.exists) users[s.id] = s.data();
  const hiddenByUid = Object.fromEntries(Object.entries(users).map(([u, d]) => [u, d.recapHidden || {}]));

  // Only pairs who were at the same venue on the same night can be crew.
  const pairs = new Set();
  const seen = new Map();
  for (const v of visits) {
    const k = `${v.venueKey}|${v.nightKey}`;
    if (!seen.has(k)) seen.set(k, new Set());
    for (const other of seen.get(k)) if (other !== v.ownerId) pairs.add(pairId(v.ownerId, other));
    seen.get(k).add(v.ownerId);
  }
  const friendSnaps = await getAllInChunks(db, [...pairs].map((p) => db.collection("friendships").doc(p)));
  const friendships = {};
  for (const s of friendSnaps) if (s.exists) friendships[s.id] = s.data();

  const docs = buildWrapped({period, annual, visits, memories, hiddenByUid, friendships});
  if (Object.keys(docs).length) {
    // One read per district snapshot plus the published Creator venues: about a dozen reads per run.
    const [districts, published] = await Promise.all([
      db.collection("districtVenues").get(),
      db.collection("venues").where("published", "==", true).get(),
    ]);
    withVenueInfo(docs, venueInfoMap(districts.docs.map((d) => d.data()), published.docs.map((d) => ({id: d.id, ...d.data()}))));
  }
  if (!write) return docs;
  const writer = db.bulkWriter();
  // A user who dropped below MIN_NIGHTS (say, by hiding a night) loses the old doc, or it would keep that night.
  for (const uid of uids) {
    if (!docs[uid]) writer.delete(db.collection("wrapped").doc(`${uid}_${period}`)).catch((e) => logger.error("wrapped delete failed", {uid, error: String(e)}));
  }
  for (const [uid, d] of Object.entries(docs)) {
    writer.set(db.collection("wrapped").doc(`${uid}_${period}`), {...d, createdAt: admin.firestore.FieldValue.serverTimestamp()})
        .catch((e) => logger.error("wrapped write failed", {uid, error: String(e)}));
  }
  await writer.close();
  logger.info("publishWrapped built", {period, users: Object.keys(docs).length, push});
  if (!push) return docs;

  const kind = annual ? "annual" : "monthly";
  const message = pushMessage(period, teaser);
  const messages = Object.keys(docs)
      .filter((u) => users[u]?.expoPushToken && users[u]?.notify?.[kind] !== false)
      .map((u) => ({to: users[u].expoPushToken, ...message, channelId: "recaps"}));
  for (let i = 0; i < messages.length; i += PUSH_CHUNK) {
    try {
      const res = await fetch(EXPO_PUSH_ENDPOINT, {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify(messages.slice(i, i + PUSH_CHUNK)),
      });
      const tickets = (await res.json()).data || [];
      const gone = tickets.filter((t) => t.details?.error === "DeviceNotRegistered").length;
      if (gone) logger.warn("publishWrapped: tokens no longer registered", {count: gone});
    } catch (error) {
      // shortcut: receipts aren't polled and a failed chunk isn't retried; add both if delivery looks unreliable.
      logger.error("publishWrapped push chunk failed", {error: String(error)});
    }
  }
  return docs;
}

exports.runWrapped = runWrapped;
exports._pure = {periodsFor, nightRange, buildWrapped, percentileRank, personaOf, pushMessage, venueInfoMap, withVenueInfo};
