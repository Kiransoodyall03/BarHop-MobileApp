/* eslint-disable max-len, valid-jsdoc, require-jsdoc -- ported from BarHop-MobileApp/cloud-functions, which documents with plain comments */
// ─────────────────────────────────────────────────────────────────────────────
// publishVenuePopularity — anonymous, banded "what's busy tonight" scores for
// the swipe deck's Popularity factor and "Popular tonight" chip.
//
// ⚠️  THIS FILE DOES NOT DEPLOY FROM THIS REPO. It is staged here because the
//     mobile app defines the Firestore contract it writes. Copy it into the
//     Creator webapp repo's functions/ directory and export it from index.js:
//         exports.publishVenuePopularity =
//           require("./publishVenuePopularity").publishVenuePopularity;
//     (The webapp lints with eslint-config-google: run `eslint --fix` on the
//     copy for its quote style.)
//
//     Deploy SCOPED, and only after rules deploy A and the indexes are READY:
//         firebase deploy --only functions:publishVenuePopularity
//
//     An unscoped `--only functions` DELETES the other repo's functions.
//
// ── What it reads ───────────────────────────────────────────────────────────
//
// Under a lease (popularityState/meta), every run reads only what changed
// since its cursors, and never past the moment it started (runStartedAt):
//   • users/*/swipedVenues (collection group) with swipedAt OR updatedAt in
//     (cursor, runStartedAt]. Only RIGHT swipes count. Records dated in the
//     future are outside that window, so they are skipped, and a cursor never
//     moves past runStartedAt.
//   • itineraries with updatedAt in (cursor, runStartedAt]: every stop counts
//     for the itinerary doc's OWNER (solo: the doc id; squad: the squad's
//     host). addedBy and addedAt are client-written, so they are ignored.
// Each (uid, venue) counts ONCE per night (the night rolls over at 05:00
// SAST), and only for accounts older than 7 days by Auth creationTime, so a
// burst of fresh accounts can't push a venue up. The first run starts at
// now − 24 h.
//
// ── What it stores ──────────────────────────────────────────────────────────
//
// popularityState/meta                 { leaseUntil, cursors, lastRunAt } — no TTL
// popularityState/{nightKey}           { nightKey, secret, expiresAt }
// popularityState/{nightKey}_{0..15}   { nightKey, venues: {venueKey: [swiper]}, expiresAt }
//
// A swiper is HMAC-SHA256(uid) under a random secret made fresh for each
// night and stored only in that night's doc. expiresAt = the night's start +
// 48 h (a TTL field), so once a night's docs are gone its swipers can never
// be linked back to a uid, not even by us. The counts are sharded by venue
// key so one busy night stays far inside the 1 MiB document limit.
//
// ── What it publishes ───────────────────────────────────────────────────────
//
// venuePopularity/current = {
//   scores:   { [placeId || venueId]: 5..100 in steps of 5 },
//   trending: string[]  (up to 20 keys, tonight's busiest),
//   publishedAt: Timestamp,
// }
// exactly the shape the app's popularityService reads. A venue qualifies once
// at least POPULARITY_MIN_DISTINCT_SWIPERS distinct people liked it within one
// night (default 5, clamped to 3 or more). Scores are percentile BANDS over
// tonight + last night, never raw counts, so the doc reveals no headcount.
//
// ── Schedule and cost ───────────────────────────────────────────────────────
//
// One `every 20 minutes` schedule. Outside Thursday 17:00 → Sunday 03:00 SAST
// a run exits after one read unless 2 hours have passed since the last full
// run. About $4/month at 50k users (reads scale with new swipes, not users).
// ─────────────────────────────────────────────────────────────────────────────

const {onSchedule} = require("firebase-functions/v2/scheduler");
const {defineInt} = require("firebase-functions/params");
const {logger} = require("firebase-functions/v2");
const admin = require("firebase-admin");
const crypto = require("crypto");

const MIN_DISTINCT_SWIPERS = defineInt("POPULARITY_MIN_DISTINCT_SWIPERS", {default: 5});

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
// SAST is UTC+2 with no DST; the app's night key uses the same arithmetic.
const SAST_OFFSET_MS = 2 * HOUR_MS;
const ROLLOVER_MS = 5 * HOUR_MS;
// Longer than the function timeout below, so a run can never outlive its lease.
const LEASE_MS = 15 * 60_000;
const TIMEOUT_SECONDS = 540;
const OFF_PEAK_GAP_MS = 2 * HOUR_MS;
const FIRST_RUN_LOOKBACK_MS = DAY_MS;
const MIN_ACCOUNT_AGE_MS = 7 * DAY_MS;
const STATE_TTL_MS = 2 * DAY_MS;
const SHARDS = 16;
const PAGE_SIZE = 500;
const MAX_TRENDING = 20;
const MIN_SWIPERS_FLOOR = 3;
// Headroom under Firestore's 1 MiB document limit.
const MAX_SHARD_BYTES = 900_000;
const MAX_VENUES_PER_UID_NIGHT = 50;
const STUB_ID_PREFIX = "stub:";

exports.publishVenuePopularity = onSchedule(
    {
      schedule: "every 20 minutes",
      timeZone: "Africa/Johannesburg",
      timeoutSeconds: TIMEOUT_SECONDS,
      memory: "512MiB",
      // A failed run leaves its cursors where they were; the next run (20 min
      // later) re-reads the same window, and the per-night dedupe makes that
      // idempotent. Retrying sooner buys nothing.
      retryCount: 0,
    },
    async () => {
      const db = admin.firestore();
      const runStartedAt = Date.now();
      const metaRef = db.collection("popularityState").doc("meta");

      const meta = await acquireLease(db, metaRef, runStartedAt);
      if (!meta) return;

      try {
        const minSwipers = clampMinSwipers(MIN_DISTINCT_SWIPERS.value());
        const fallback = runStartedAt - FIRST_RUN_LOOKBACK_MS;
        const cursors = {
          swipedAt: toMs(meta.cursors?.swipedAt) ?? fallback,
          updatedAt: toMs(meta.cursors?.updatedAt) ?? fallback,
          itinerary: toMs(meta.cursors?.itinerary) ?? fallback,
        };

        const events = [
          ...(await readSwipeEvents(db, "swipedAt", cursors.swipedAt, runStartedAt)),
          ...(await readSwipeEvents(db, "updatedAt", cursors.updatedAt, runStartedAt)),
          ...(await readItineraryEvents(db, cursors.itinerary, runStartedAt)),
        ];

        const counted = await countEvents(db, events, runStartedAt);
        const published = await publish(db, runStartedAt, minSwipers);

        await metaRef.set(
            {
              cursors: {
                swipedAt: admin.firestore.Timestamp.fromMillis(runStartedAt),
                updatedAt: admin.firestore.Timestamp.fromMillis(runStartedAt),
                itinerary: admin.firestore.Timestamp.fromMillis(runStartedAt),
              },
              lastRunAt: admin.firestore.Timestamp.fromMillis(runStartedAt),
              leaseUntil: admin.firestore.FieldValue.delete(),
            },
            {merge: true},
        );

        logger.info(
            `publishVenuePopularity: ${events.length} events read, ${counted} counted, ` +
          `${published.scored} venues scored, ${published.trending} trending`,
        );
      } catch (error) {
      // Release the lease but keep the cursors, so the next run retries this window.
        await metaRef
            .set({leaseUntil: admin.firestore.FieldValue.delete()}, {merge: true})
            .catch(() => {});
        throw error;
      }
    },
);

/**
 * Takes the lease, or returns null when this run should not happen: another run
 * holds the lease, or it is off-peak and the last full run was under 2 h ago.
 */
async function acquireLease(db, metaRef, now) {
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(metaRef);
    const meta = snap.exists ? snap.data() : {};
    const lastRunAt = toMs(meta.lastRunAt);
    if (!isPeak(now) && lastRunAt !== null && now - lastRunAt < OFF_PEAK_GAP_MS) {
      return null;
    }
    if ((toMs(meta.leaseUntil) ?? 0) > now) {
      logger.warn("publishVenuePopularity: previous run still holds the lease; skipping");
      return null;
    }
    tx.set(
        metaRef,
        {leaseUntil: admin.firestore.Timestamp.fromMillis(now + LEASE_MS)},
        {merge: true},
    );
    return meta;
  });
}

/** Right swipes whose `field` lies in (from, to]. */
async function readSwipeEvents(db, field, from, to) {
  const events = [];
  await scanWindow(db.collectionGroup("swipedVenues"), field, from, to, (doc) => {
    const data = doc.data();
    if (data.direction !== "right") return;
    // v2 records carry updatedAt (the latest verdict, >= swipedAt): the
    // updatedAt scan dates them, so a pass that later became a like is not
    // counted on the night of the first swipe.
    if (field === "swipedAt" && data.updatedAt != null) return;
    const uid = doc.ref.parent.parent?.id;
    if (!uid) return;
    events.push({
      uid,
      venueId: doc.id,
      placeId: typeof data.placeId === "string" && data.placeId ? data.placeId : null,
      ms: toMs(data[field]),
    });
  });
  return events;
}

/** One event per stop of every itinerary updated in (from, to], for its owner. */
async function readItineraryEvents(db, from, to) {
  const events = [];
  const docs = [];
  await scanWindow(db.collection("itineraries"), "updatedAt", from, to, (doc) => {
    docs.push(doc);
  });

  const hostBySquad = new Map();
  for (const doc of docs) {
    const data = doc.data();
    let owner = doc.id;
    if (data.type === "squad") {
      if (!hostBySquad.has(doc.id)) {
        const squad = await db.collection("squads").doc(doc.id).get();
        hostBySquad.set(doc.id, squad.exists ? squad.data().hostId ?? null : null);
      }
      owner = hostBySquad.get(doc.id);
    }
    if (typeof owner !== "string" || !owner) continue;

    const ms = toMs(data.updatedAt);
    // shortcut: every stop in an updated doc counts (addedAt is untrusted), so a
    // stop kept from an earlier night counts again tonight; fine while
    // itineraries are one short plan per night, revisit if they become long-lived.
    for (const stop of Array.isArray(data.stops) ? data.stops : []) {
      if (isVenueId(stop?.venueId)) {
        events.push({uid: owner, venueId: stop.venueId, placeId: null, ms});
      }
    }
  }
  return events;
}

/** Users write their own stops, and an id like "a/b" would crash every run when it becomes a path. */
function isVenueId(id) {
  return typeof id === "string" && /^(?!__)[A-Za-z0-9:_-]{1,128}$/.test(id);
}

/** Pages through `query` where `field` is in (from, to], oldest first. */
async function scanWindow(query, field, from, to, onDoc) {
  let last = null;
  for (;;) {
    let page = query
        .where(field, ">", admin.firestore.Timestamp.fromMillis(from))
        .where(field, "<=", admin.firestore.Timestamp.fromMillis(to))
        .orderBy(field)
        .limit(PAGE_SIZE);
    if (last) page = page.startAfter(last);
    const snap = await page.get();
    snap.docs.forEach(onDoc);
    if (snap.size < PAGE_SIZE) return;
    last = snap.docs[snap.docs.length - 1];
  }
}

/**
 * Folds events into tonight's and last night's sharded state. Returns how many
 * (night, swiper, venue) entries were new.
 */
async function countEvents(db, events, runStartedAt) {
  const tonight = nightKeyOf(runStartedAt);
  const lastNight = nightKeyOf(runStartedAt - DAY_MS);
  const nights = new Set([tonight, lastNight]);

  const inWindow = events.filter((e) => e.ms !== null && nights.has(nightKeyOf(e.ms)));
  if (!inWindow.length) return 0;

  const oldEnough = await accountsOlderThan(
      [...new Set(inWindow.map((e) => e.uid))],
      runStartedAt - MIN_ACCOUNT_AGE_MS,
  );
  const keyOf = await venueKeyResolver(db, inWindow);

  let added = 0;
  for (const nightKey of nights) {
    const nightEvents = inWindow.filter(
        (e) => oldEnough.has(e.uid) && nightKeyOf(e.ms) === nightKey,
    );
    if (!nightEvents.length) continue;

    const state = db.collection("popularityState");
    const expiresAt = admin.firestore.Timestamp.fromMillis(nightStartMs(nightKey) + STATE_TTL_MS);
    const headerRef = state.doc(nightKey);
    const header = await headerRef.get();
    let secret = header.exists ? header.data().secret : null;
    if (typeof secret !== "string" || !secret) {
      secret = crypto.randomBytes(32).toString("base64");
      await headerRef.set({nightKey, secret, expiresAt});
    }

    const shards = new Map();
    const perUid = new Map(); // uid -> distinct venue keys this night
    for (const event of nightEvents) {
      const key = keyOf(event);
      // Cap each account's venues per night so one uid cannot fill the shards.
      let seen = perUid.get(event.uid);
      if (!seen) perUid.set(event.uid, (seen = new Set()));
      if (!seen.has(key) && seen.size >= MAX_VENUES_PER_UID_NIGHT) continue;
      seen.add(key);
      const index = shardOf(key);
      if (!shards.has(index)) {
        const snap = await state.doc(`${nightKey}_${index}`).get();
        const venues = snap.exists ? snap.data().venues ?? {} : {};
        shards.set(index, {venues, bytes: JSON.stringify(venues).length, dirty: false});
      }
      const shard = shards.get(index);
      const swiper = swiperOf(secret, event.uid);
      const list = Array.isArray(shard.venues[key]) ? shard.venues[key] : [];
      if (list.includes(swiper)) continue;
      // shortcut: a full shard stops growing (its venues' counts saturate);
      // raise SHARDS if this ever logs.
      if (shard.bytes > MAX_SHARD_BYTES) {
        logger.error(`publishVenuePopularity: shard ${nightKey}_${index} is full`);
        continue;
      }
      shard.venues[key] = [...list, swiper];
      // Approximate JSON growth: quoted swiper + comma, plus `"key":[]` for a new venue.
      shard.bytes += swiper.length + 3 + (list.length === 0 ? key.length + 5 : 0);
      shard.dirty = true;
      added += 1;
    }

    for (const [index, shard] of shards) {
      if (!shard.dirty) continue;
      await state.doc(`${nightKey}_${index}`).set({nightKey, venues: shard.venues, expiresAt});
    }
  }
  return added;
}

/** Builds and writes venuePopularity/current from tonight + last night. */
async function publish(db, runStartedAt, minSwipers) {
  const tonight = await nightCounts(db, nightKeyOf(runStartedAt));
  const lastNight = await nightCounts(db, nightKeyOf(runStartedAt - DAY_MS));
  const {scores, trending} = bandScores(tonight, lastNight, minSwipers);

  await db.collection("venuePopularity").doc("current").set({
    scores,
    trending,
    publishedAt: admin.firestore.Timestamp.fromMillis(runStartedAt),
  });
  return {scored: Object.keys(scores).length, trending: trending.length};
}

/** venueKey → distinct swipers for one night. */
async function nightCounts(db, nightKey) {
  const refs = [];
  for (let i = 0; i < SHARDS; i += 1) {
    refs.push(db.collection("popularityState").doc(`${nightKey}_${i}`));
  }
  const counts = {};
  for (const snap of await db.getAll(...refs)) {
    if (!snap.exists) continue;
    for (const [key, list] of Object.entries(snap.data().venues ?? {})) {
      if (Array.isArray(list)) counts[key] = list.length;
    }
  }
  return counts;
}

/**
 * Pure: counts → the published shape. A venue qualifies when one night alone
 * has at least `minSwipers` distinct swipers (one person on both nights is two
 * HMACs, so the two nights are never summed for this test). Its score is the
 * percentile band of tonight + last night among qualifying venues: the busiest
 * gets 100, and nothing scores below 5. Trending = tonight's busiest
 * qualifying venues, up to 20.
 */
function bandScores(tonight, lastNight, minSwipers) {
  const keys = new Set([...Object.keys(tonight), ...Object.keys(lastNight)]);
  const qualifying = [...keys].filter(
      (k) => (tonight[k] ?? 0) >= minSwipers || (lastNight[k] ?? 0) >= minSwipers,
  );
  const total = (k) => (tonight[k] ?? 0) + (lastNight[k] ?? 0);
  const totals = qualifying.map(total).sort((a, b) => a - b);

  const scores = {};
  for (const key of qualifying) {
    const atOrBelow = upperBound(totals, total(key));
    scores[key] = 5 * Math.max(1, Math.ceil((20 * atOrBelow) / totals.length));
  }

  const trending = qualifying
      .filter((k) => (tonight[k] ?? 0) >= minSwipers)
      .sort((a, b) => tonight[b] - tonight[a] || (a < b ? -1 : 1))
      .slice(0, MAX_TRENDING);

  return {scores, trending};
}

/** Number of entries in sorted `values` that are <= x. */
function upperBound(values, x) {
  let lo = 0;
  let hi = values.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (values[mid] <= x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The uids whose Auth account was created at or before `createdBefore`. */
async function accountsOlderThan(uids, createdBefore) {
  const old = new Set();
  for (let i = 0; i < uids.length; i += 100) {
    const result = await admin.auth().getUsers(uids.slice(i, i + 100).map((uid) => ({uid})));
    for (const user of result.users) {
      const created = Date.parse(user.metadata.creationTime);
      if (Number.isFinite(created) && created <= createdBefore) old.add(user.uid);
    }
  }
  return old;
}

/**
 * The published key for a venue, matching the app's `scores[placeId] ??
 * scores[id]` lookup: a record's own placeId, a stub id's placeId, or a
 * Creator venue's placeId read from its venues doc (falling back to its id).
 */
async function venueKeyResolver(db, events) {
  const unresolved = [
    ...new Set(
        events
            .filter((e) => !e.placeId && !e.venueId.startsWith(STUB_ID_PREFIX))
            .map((e) => e.venueId),
    ),
  ];
  const placeIdByVenue = new Map();
  for (let i = 0; i < unresolved.length; i += 100) {
    const refs = unresolved.slice(i, i + 100).map((id) => db.collection("venues").doc(id));
    for (const snap of await db.getAll(...refs)) {
      const placeId = snap.exists ? snap.data().placeId : null;
      if (typeof placeId === "string" && placeId) placeIdByVenue.set(snap.id, placeId);
    }
  }
  return (event) => {
    if (event.placeId) return event.placeId;
    if (event.venueId.startsWith(STUB_ID_PREFIX)) {
      return event.venueId.slice(STUB_ID_PREFIX.length);
    }
    return placeIdByVenue.get(event.venueId) ?? event.venueId;
  };
}

function swiperOf(secret, uid) {
  return crypto.createHmac("sha256", secret).update(uid).digest("base64url").slice(0, 16);
}

function shardOf(key) {
  return crypto.createHash("sha1").update(key).digest().readUInt16BE(0) % SHARDS;
}

function clampMinSwipers(value) {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) ? Math.max(MIN_SWIPERS_FLOOR, n) : 5;
}

/** 'YYYY-MM-DD' of the night `ms` belongs to (rolls over at 05:00 SAST). */
function nightKeyOf(ms) {
  return new Date(ms + SAST_OFFSET_MS - ROLLOVER_MS).toISOString().slice(0, 10);
}

/** Epoch ms of 05:00 SAST on the night key's date. */
function nightStartMs(nightKey) {
  return Date.parse(`${nightKey}T00:00:00Z`) - SAST_OFFSET_MS + ROLLOVER_MS;
}

/** Thursday 17:00 → Sunday 03:00 SAST. */
function isPeak(ms) {
  const sast = new Date(ms + SAST_OFFSET_MS);
  const day = sast.getUTCDay();
  const hour = sast.getUTCHours();
  return (day === 4 && hour >= 17) || day === 5 || day === 6 || (day === 0 && hour < 3);
}

function toMs(value) {
  if (value === null || value === undefined) return null;
  if (typeof value.toMillis === "function") return value.toMillis();
  if (typeof value === "number" && Number.isFinite(value)) return value;
  return null;
}

// Pure helpers, exported for the offline self-check scripts/admin/check-functions.js.
exports._pure = {bandScores, nightKeyOf, nightStartMs, isPeak, clampMinSwipers, shardOf, readItineraryEvents};
