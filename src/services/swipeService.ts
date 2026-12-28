import { onAuthStateChanged } from 'firebase/auth';
import {
  arrayRemove,
  arrayUnion,
  collection,
  deleteField,
  doc,
  getDocs,
  increment,
  serverTimestamp,
  setDoc,
  Timestamp,
  writeBatch,
} from 'firebase/firestore';
import { auth, db } from '../firebase/config';
import { isStubVenueId } from './districtService';
import { addSquadSeen, recordSquadSwipe } from './squadService';
import {
  applyWriteToHistory,
  historyFrom,
  lookupHistory,
  normalizeSwipeRecord,
} from '../deck/records';
import type { HistoryEntry, SwipeHistory, SwipeWrite } from '../deck/types';
import type { SwipeDirection, SwipeRecord } from '../types';

// ── Swipe history cache ──────────────────────────────────────────────────────
// One collection read per app session (refetched on Refresh or after 6 h).
// recordSwipe / undoSwipeRecord patch it synchronously at call time, so a deck
// rebuilt right after a swipe already sees it.

const HISTORY_TTL_MS = 6 * 60 * 60 * 1000;
let historyCache: { uid: string; history: SwipeHistory } | null = null;

// Recent local patches, replayed onto a fetch that was in flight when they
// happened (the server snapshot may predate them). Patches are idempotent.
let patchSeq = 0;
const recentPatches: { seq: number; uid: string; apply: (h: SwipeHistory) => SwipeHistory }[] =
  [];

onAuthStateChanged(auth, (user) => {
  if (historyCache && historyCache.uid !== user?.uid) historyCache = null;
});

function patchHistory(
  uid: string,
  venueId: string,
  write: SwipeWrite | null,
  prior: HistoryEntry | null
): void {
  const apply = (h: SwipeHistory) => applyWriteToHistory(h, venueId, write, prior);
  recentPatches.push({ seq: ++patchSeq, uid, apply });
  if (recentPatches.length > 50) recentPatches.shift();
  if (historyCache?.uid === uid) historyCache = { uid, history: apply(historyCache.history) };
}

/** users/{uid}/swipedVenues as a SwipeHistory: one collection read, cached (see above). */
export async function fetchSwipeHistory(
  userId: string,
  opts?: { force?: boolean }
): Promise<SwipeHistory> {
  const cached = historyCache?.uid === userId ? historyCache.history : null;
  if (cached && !opts?.force && Date.now() - cached.fetchedAt < HISTORY_TTL_MS) return cached;

  const startSeq = patchSeq;
  const snapshot = await getDocs(collection(db, 'users', userId, 'swipedVenues'));
  const entries = snapshot.docs
    .map((d) => normalizeSwipeRecord(d.id, d.data() as SwipeRecord))
    .filter((e): e is HistoryEntry => e !== null);
  let history = historyFrom(entries, Date.now());
  for (const patch of recentPatches) {
    if (patch.seq > startSeq && patch.uid === userId) history = patch.apply(history);
  }
  historyCache = { uid: userId, history };
  return history;
}

/** The cached history for the signed-in user, or null before the first fetch. */
export function getCachedSwipeHistory(): SwipeHistory | null {
  return historyCache?.history ?? null;
}

// SwipeWrite (epoch ms) → Firestore payload: Timestamps, deleteField() removals.
function toFirestoreSwipe(write: SwipeWrite): Record<string, unknown> {
  const { swipedAtMs, updatedAtMs, expiresAtMs, secondLook, ...rest } = write.set;
  const data: Record<string, unknown> = { ...rest, updatedAt: Timestamp.fromMillis(updatedAtMs) };
  if (swipedAtMs != null) data.swipedAt = Timestamp.fromMillis(swipedAtMs);
  if (expiresAtMs != null) data.expiresAt = Timestamp.fromMillis(expiresAtMs);
  if (secondLook) data.secondLook = { ...secondLook, at: Timestamp.fromMillis(secondLook.at) };
  for (const field of write.remove) data[field] = deleteField();
  // No ignoreUndefinedProperties here: one undefined key would fail the whole batch.
  for (const key of Object.keys(data)) if (data[key] === undefined) delete data[key];
  return data;
}

/**
 * Records a swipe atomically — one writeBatch, two documents:
 *
 * 1. users/{userId}/swipedVenues/{venueId} — the user's swipe history, read
 *    on app launch so the same venue card is never shown twice. With `write`
 *    (records.buildSwipeWrite) it is the v2 record, set with merge; without
 *    it, the legacy v1 doc.
 *
 * 2. venues/{venueId}/analytics/{YYYY-MM-DD} — the daily log the B2B Creator
 *    dashboard reads. Its analyticsService queries this subcollection with
 *    orderBy('date' desc) and aggregates `swipedRight` / `swipedLeft`
 *    (impressions are DERIVED there as swipedRight + swipedLeft, so no
 *    impressions field is stored). `date` must be a Firestore Timestamp —
 *    the dashboard calls .toDate() on it. The deterministic day-keyed doc ID
 *    plus set(..., { merge: true }) with increment() makes the write an
 *    upsert that is safe under concurrent swipes from many users.
 *
 * Auto-created stubs skip step 2 — see skipAnalytics below. Personal swipe
 * history is still recorded, so a stub is never shown twice.
 *
 * 3. userLikes/{userId} — ONLY when `shareWithFriends` is true and this is a
 *    right-swipe. This is the document accepted friends read to derive
 *    matches, so it is written only under an explicit opt-in
 *    (profile.socialDiscoveryEnabled). One arrayUnion regardless of friend
 *    count — deliberately not fanned out per friendship, which would cost a
 *    write per friend per swipe.
 */
export async function recordSwipe(
  userId: string,
  venueId: string,
  direction: SwipeDirection,
  shareWithFriends = false,
  write?: SwipeWrite
): Promise<void> {
  const now = new Date();
  const dayKey = localDayKey(now);
  const localMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  const batch = writeBatch(db);
  const swipeRef = doc(db, 'users', userId, 'swipedVenues', venueId);

  if (write) {
    // A prior found only by placeId (a stub swiped before its owner claimed it)
    // lives in another doc, so this doc would get no swipedAt: carry the first one over.
    const cache = historyCache?.uid === userId ? historyCache.history : null;
    if (write.set.swipedAtMs == null && cache && !cache.byId[venueId]) {
      const first = lookupHistory(cache, venueId, write.set.placeId ?? null)?.swipedAt;
      write = { ...write, set: { ...write.set, swipedAtMs: first ?? write.set.updatedAtMs } };
    }
    patchHistory(userId, venueId, write, null);
    batch.set(swipeRef, toFirestoreSwipe(write), { merge: true });
  } else {
    batch.set(swipeRef, {
      venueId,
      direction,
      swipedAt: serverTimestamp(),
    });
  }

  if (shareWithFriends && direction === 'right') {
    batch.set(
      doc(db, 'userLikes', userId),
      { venueIds: arrayUnion(venueId), updatedAt: serverTimestamp() },
      { merge: true }
    );
  }

  if (!skipAnalytics(venueId)) {
    batch.set(
      doc(db, 'venues', venueId, 'analytics', dayKey),
      {
        date: Timestamp.fromDate(localMidnight),
        swipedRight: increment(direction === 'right' ? 1 : 0),
        swipedLeft: increment(direction === 'left' ? 1 : 0),
      },
      { merge: true }
    );
  }

  await batch.commit();
}

/**
 * Auto-created stubs have no venues/{id} document and no owner, so there is no
 * B2B dashboard to report to.
 *
 * This guard is load-bearing, not cosmetic: Firestore happily creates a
 * subcollection under a MISSING parent document, and the analytics `create`
 * rule intentionally doesn't check venue ownership (any signed-in consumer may
 * log a swipe). An unguarded write would therefore SUCCEED and litter the
 * venues collection with phantom venues/{stubId}/analytics paths that no
 * dashboard ever reads. Analytics start when an owner claims the venue.
 */
function skipAnalytics(venueId: string): boolean {
  return isStubVenueId(venueId);
}

/**
 * Analytics-only swipe write for SQUAD mode: increments the same daily log the
 * B2B dashboard reads, but records nothing under users/{uid}/swipedVenues —
 * squad sessions must not pollute personal history (the squad deck is shared
 * and unfiltered). Squad likes themselves live on the squad doc.
 */
async function recordSquadSwipeActivity(
  venueId: string,
  direction: SwipeDirection
): Promise<void> {
  if (skipAnalytics(venueId)) return;
  const now = new Date();
  const localMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  await setDoc(
    doc(db, 'venues', venueId, 'analytics', localDayKey(now)),
    {
      date: Timestamp.fromDate(localMidnight),
      swipedRight: increment(direction === 'right' ? 1 : 0),
      swipedLeft: increment(direction === 'left' ? 1 : 0),
    },
    { merge: true }
  );
}

/** Everything a squad swipe writes, from the deck or from a venue opened in chat. */
export async function recordSquadDeckSwipe(
  squadId: string,
  venueId: string,
  userId: string,
  direction: SwipeDirection
): Promise<void> {
  // Venue analytics still count squad activity; personal history doesn't.
  const writes: Promise<unknown>[] = [recordSquadSwipeActivity(venueId, direction)];
  // The squad listener raises the match modal for everyone.
  if (direction === 'right') writes.push(recordSquadSwipe(squadId, venueId, userId));
  // Separate, never awaited before or batched with the writes above.
  addSquadSeen(userId, squadId, venueId);
  await Promise.all(writes);
}

// Counted once per venue per session, or reopening the same card would inflate
// the owner's "Profile Expansions" KPI into meaninglessness.
const countedClickThroughs = new Set<string>();

/**
 * Records a profile expansion — the venue details sheet being opened. Feeds the
 * B2B dashboard's "Profile Expansions" KPI.
 *
 * Deliberately fire-and-forget: this is a telemetry nicety, and a failed write
 * must never block or error the sheet the user is trying to read.
 *
 * NOTE there is no matching writer for `groupMatches`, and there must not be.
 * A squad match is ONE event that every member's device observes independently
 * (each derives it from the shared squad doc), so a client-side counter would
 * inflate it by member count. It is written server-side by the onSquadMatch
 * trigger instead, and is excluded from the client-writable rule entirely.
 */
export async function recordVenueClickThrough(venueId: string): Promise<void> {
  if (skipAnalytics(venueId) || countedClickThroughs.has(venueId)) return;
  countedClickThroughs.add(venueId);
  const now = new Date();
  const localMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  try {
    await setDoc(
      doc(db, 'venues', venueId, 'analytics', localDayKey(now)),
      {
        date: Timestamp.fromDate(localMidnight),
        clickThroughs: increment(1),
      },
      { merge: true }
    );
  } catch (error) {
    console.warn('[swipeService] clickThrough write failed:', error);
  }
}

/**
 * Pro Rewind: restores the personal history record to what it was before the
 * rewound swipe (deleting it when there was none), so the venue can be swiped
 * on again. Venue
 * analytics deliberately keep both interactions — owner metrics count
 * activity, which is standard for rewind features.
 *
 * The shared like is removed too (unconditionally — arrayRemove on a venue
 * that isn't there is a harmless no-op, and it self-heals a like left behind
 * by a since-disabled opt-in). Skipping it would strand a friend match on a
 * venue the user has taken back.
 */
export async function undoSwipeRecord(
  userId: string,
  venueId: string,
  prior?: HistoryEntry | null
): Promise<void> {
  // With a prior record (a second look), write it back whole (no merge);
  // otherwise delete. A prior from a sibling doc (same placeId) is not ours to restore.
  const restore = prior && prior.venueId === venueId ? prior : null;
  patchHistory(userId, venueId, null, restore);
  const batch = writeBatch(db);
  const swipeRef = doc(db, 'users', userId, 'swipedVenues', venueId);
  if (restore) batch.set(swipeRef, restore.raw);
  else batch.delete(swipeRef);
  batch.set(
    doc(db, 'userLikes', userId),
    { venueIds: arrayRemove(venueId), updatedAt: serverTimestamp() },
    { merge: true }
  );
  await batch.commit();
}

// Day bucket in the device's local timezone (SAST for the launch market).
function localDayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}
