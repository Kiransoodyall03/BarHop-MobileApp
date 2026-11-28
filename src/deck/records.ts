// Swipe-record and taste-doc rules: merge, normalise, resolve, gate. PURE.
// Owner: B (SESSION). Services convert Timestamps <-> epoch ms with toMs and
// apply these results; the rules themselves live here so the harness can test them.

import type { SwipeDirection, SwipeRecord } from '../types';
import type {
  BetaCount,
  HistoryEntry,
  LgbtqState,
  RemoteTastePayload,
  ResetGateResult,
  ReturnReason,
  SecondLook,
  SwipeHistory,
  SwipeWrite,
  SwipeWriteInput,
  TasteDoc,
  TasteProfile,
  TasteResolution,
  VibeMode,
} from './types';
import { VIBE_MODES } from './vocab';

const DAY_MS = 86_400_000;
const FREE_RESET_DAYS = 60;
const RETURN_REASONS: readonly ReturnReason[] = ['creator-look', 'aged', 'new-photos', 'friend-liked'];

/** BRIEF 0: "N months" in exact UTC calendar arithmetic, so every owner agrees to the ms. */
function addUtcMonths(ms: number, months: number): number {
  const d = new Date(ms);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.getTime();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isDirection(value: unknown): value is SwipeDirection {
  return value === 'left' || value === 'right';
}

function finite(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function stringList(value: unknown): string[] | null {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : null;
}

/** Epoch ms from a Firestore Timestamp ({seconds,nanoseconds} or toMillis()), Date or number; else null. */
export function toMs(value: unknown): number | null {
  if (typeof value === 'number') return finite(value);
  if (value instanceof Date) return finite(value.getTime());
  if (!isRecord(value)) return null;
  if (typeof value.toMillis === 'function') {
    try {
      return finite((value.toMillis as () => unknown).call(value));
    } catch {
      return null;
    }
  }
  const seconds = finite(value.seconds);
  if (seconds === null) return null;
  const nanos = finite(value.nanoseconds) ?? 0;
  return seconds * 1000 + Math.floor(nanos / 1e6);
}

function secondLookFrom(value: unknown): SecondLook | null {
  if (!isRecord(value)) return null;
  const at = toMs(value.at);
  const reason = value.reason as ReturnReason;
  if (at === null || !RETURN_REASONS.includes(reason)) return null;
  if (!isDirection(value.direction) || !isDirection(value.prevDirection)) return null;
  return { reason, direction: value.direction, at, prevDirection: value.prevDirection };
}

/**
 * One swipedVenues doc → HistoryEntry. v1: updatedAt = swipedAt, passCount 1 for left
 * (0 for right), no baselines; placeId derived from a `stub:` id. Bad docs → null.
 */
export function normalizeSwipeRecord(id: string, raw: SwipeRecord): HistoryEntry | null {
  if (!isRecord(raw) || !id || !isDirection(raw.direction)) return null;
  const direction = raw.direction;
  const v: 1 | 2 = raw.v === 2 ? 2 : 1;
  // A pending serverTimestamp (v1 writes, local-cache reads) has no time yet. Keep the
  // verdict (the venue is judged) with a 0 clock rather than dropping the record; 0 reads
  // as "just now" (eligibilityOf never returns it, buildSwipeWrite never copies it).
  const swipedAt = toMs(raw.swipedAt) ?? toMs(raw.updatedAt) ?? 0;
  const updatedAt = toMs(raw.updatedAt) ?? swipedAt;
  const passCount = finite(raw.passCount);
  const placeId =
    typeof raw.placeId === 'string' && raw.placeId
      ? raw.placeId
      : id.startsWith('stub:') && id.length > 5
        ? id.slice(5)
        : null;
  const friendLikes = finite(raw.friendLikesAtPass);
  return {
    venueId: id,
    placeId,
    direction,
    firstDirection: isDirection(raw.firstDirection) ? raw.firstDirection : direction,
    swipedAt,
    updatedAt,
    passCount: passCount !== null && passCount >= 0 ? Math.floor(passCount) : direction === 'left' ? 1 : 0,
    v,
    cats: stringList(raw.cats),
    genres: stringList(raw.genres),
    creator: typeof raw.creator === 'boolean' ? raw.creator : null,
    imgKeys: v === 2 ? stringList(raw.imgKeys) : null,
    friendLikesAtPass: v === 2 && friendLikes !== null && friendLikes >= 0 ? friendLikes : null,
    secondLook: secondLookFrom(raw.secondLook),
    raw,
  };
}

/** Indexes entries by venueId and placeId. */
export function historyFrom(entries: readonly HistoryEntry[], fetchedAt: number): SwipeHistory {
  const byId: Record<string, HistoryEntry> = {};
  const byPlaceId: Record<string, HistoryEntry> = {};
  for (const entry of entries) {
    byId[entry.venueId] = entry;
    if (!entry.placeId) continue;
    // A stub doc and its claimed owner venue share a placeId: the newest verdict speaks for both.
    const held = byPlaceId[entry.placeId];
    if (!held || entry.updatedAt >= held.updatedAt) byPlaceId[entry.placeId] = entry;
  }
  return { byId, byPlaceId, fetchedAt };
}

/** History lookup by id, then placeId. */
export function lookupHistory(
  history: SwipeHistory,
  venueId: string,
  placeId: string | null
): HistoryEntry | null {
  const index = historyIndex(history);
  return index.byId.get(venueId) ?? (placeId ? index.byPlaceId.get(placeId) : undefined) ?? null;
}

// Map lookups: a miss on a big plain object is slow (the rerank hot path misses ~1,500 times)
// and would find Object.prototype keys such as "constructor".
// shortcut: assumes a SwipeHistory is never mutated after creation; historyFrom always builds a new one.
const indexCache = new WeakMap<SwipeHistory, { byId: Map<string, HistoryEntry>; byPlaceId: Map<string, HistoryEntry> }>();
function historyIndex(history: SwipeHistory) {
  let index = indexCache.get(history);
  if (!index) {
    index = { byId: new Map(Object.entries(history.byId)), byPlaceId: new Map(Object.entries(history.byPlaceId)) };
    indexCache.set(history, index);
  }
  return index;
}

/**
 * The set(merge) payload for a verdict. swipedAt only when there is no prior;
 * updatedAt = now; passCount += 1 on left; firstDirection kept; secondLook written
 * when returnReason is set; expiresAt only on left with passCount < 3 (now + 18 months),
 * otherwise listed in `remove`; cats/genres omitted (and removed) while learning is off;
 * friendLikesAtPass (a count, = friendLikesNow) only on left while sharing, removed on a left
 * while not sharing, untouched on right. "+18 months" = addUtcMonths(now, 18) (BRIEF 0).
 */
export function buildSwipeWrite(prior: HistoryEntry | null, input: SwipeWriteInput): SwipeWrite {
  const { direction, now } = input;
  const left = direction === 'left';
  const passCount = (prior?.passCount ?? 0) + (left ? 1 : 0);
  // A prior found by placeId lives in another doc (stub id vs claimed id): this doc is new,
  // so it gets the first-swipe time carried over instead of none.
  const sameDoc = prior !== null && prior.venueId === input.venueId;
  const set: SwipeWrite['set'] = {
    venueId: input.venueId,
    direction,
    v: 2,
    creator: input.creator,
    imgKeys: input.imgKeys.slice(0, 6),
    firstDirection: prior?.firstDirection ?? direction,
    passCount,
    swipedAtMs: sameDoc ? null : prior?.swipedAt || now,
    updatedAtMs: now,
  };
  const remove: SwipeWrite['remove'] = [];
  const placeId = input.placeId ?? prior?.placeId ?? null;
  if (placeId) set.placeId = placeId;
  if (input.learning) {
    set.cats = input.cats.slice(0, 3);
    set.genres = [...input.genres];
  } else {
    remove.push('cats', 'genres');
  }
  if (left) {
    if (input.sharesLikes) set.friendLikesAtPass = Math.max(0, Math.floor(input.friendLikesNow));
    else remove.push('friendLikesAtPass');
  }
  if (input.returnReason) {
    set.secondLook = {
      reason: input.returnReason,
      direction,
      at: now,
      prevDirection: prior?.direction ?? direction,
    };
  }
  if (left && passCount < 3) set.expiresAtMs = addUtcMonths(now, 18);
  else remove.push('expiresAt');
  return { set, remove };
}

/** The doc a set(merge) of `write` leaves behind, as a Firestore-ready SwipeRecord (Dates, no undefined). */
function mergeRaw(base: SwipeRecord | null, write: SwipeWrite): SwipeRecord {
  const { swipedAtMs, updatedAtMs, expiresAtMs, secondLook, ...fields } = write.set;
  const raw: Record<string, unknown> = { ...(base ?? {}), ...fields };
  for (const key of write.remove) delete raw[key];
  raw.swipedAt =
    swipedAtMs !== null ? new Date(swipedAtMs) : (base?.swipedAt ?? new Date(updatedAtMs));
  raw.updatedAt = new Date(updatedAtMs);
  if (expiresAtMs !== undefined) raw.expiresAt = new Date(expiresAtMs);
  if (secondLook) raw.secondLook = { ...secondLook, at: new Date(secondLook.at) };
  return raw as unknown as SwipeRecord;
}

/**
 * Local mirror of a write or a rewind. write != null: upsert the merged entry.
 * write == null: restore `prior` (or delete the entry when prior is null).
 * A synthesised `raw` uses Date values for times and omits absent keys (never `undefined`:
 * Firestore here has no ignoreUndefinedProperties), so undoSwipeRecord can set() it back.
 */
export function applyWriteToHistory(
  history: SwipeHistory,
  venueId: string,
  write: SwipeWrite | null,
  prior: HistoryEntry | null
): SwipeHistory {
  const byId = { ...history.byId };
  if (write) {
    const merged = normalizeSwipeRecord(venueId, mergeRaw(byId[venueId]?.raw ?? null, write));
    if (merged) byId[venueId] = merged;
  } else if (prior) {
    byId[venueId] = prior;
  } else {
    delete byId[venueId];
  }
  // Rebuilt rather than patched so byPlaceId falls back to a sibling doc after a delete.
  return historyFrom(Object.values(byId), history.fetchedAt);
}

// ── Taste docs ──────────────────────────────────────────────────────────────

function stamp(doc: TasteDoc): number {
  return Math.max(doc.resetAt ?? 0, doc.deletedAt ?? 0);
}

function maxOrNull(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  if (b === null) return a;
  return Math.max(a, b);
}

/** Structural equality for plain JSON-ish values (key order ignored, undefined keys ignored). */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a).filter((k) => (a as Record<string, unknown>)[k] !== undefined);
  const kb = Object.keys(b).filter((k) => (b as Record<string, unknown>)[k] !== undefined);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/**
 * Two-copy taste resolution inside the flush transaction (BRIEF 4.12). stamp(d) =
 * max(resetAt ?? 0, deletedAt ?? 0). remote null (not-found) → 'write' local.
 * stamp(remote) > stamp(local), or equal stamps with remote learning:false → 'adopt'
 * (next = remote; when remote has no lgbtq and learning is on, keep the local lgbtq consent
 * with an emptied affinity). stamp(local) > stamp(remote) → 'write' local (a newer local
 * reset/delete/enable wins, so "turn learning back on" can sync). Otherwise merge: profile +
 * learning from the newer updatedAt, vibe + vibeUpdatedAt from the newer vibeUpdatedAt,
 * lgbtq via mergeLgbtq (its own clock), updatedAt = max →
 * 'write', or 'noop' when the merged doc equals remote.
 * Equal stamps where BOTH copies have learning:false are the same deleted lifecycle, so they
 * merge instead of adopting: a vibe or consent picked after a delete is not thrown away.
 */
export function resolveTaste(local: TasteDoc, remote: TasteDoc | null): TasteResolution {
  if (!remote) return { next: local, action: 'write' };
  // A delete this copy never saw wins; only a re-enable (which keeps deletedAt) may override it.
  if (!remote.learning && remote.deletedAt !== null && remote.deletedAt > (local.deletedAt ?? 0)) {
    return { next: remote, action: 'adopt' };
  }
  const sl = stamp(local);
  const sr = stamp(remote);
  if (sr > sl || (sr === sl && !remote.learning && local.learning)) {
    if (!remote.lgbtq && remote.learning && local.lgbtq) {
      const lgbtq: LgbtqState = { ...local.lgbtq, affinity: { a: 0, b: 0 } };
      return { next: { ...remote, lgbtq }, action: 'adopt' };
    }
    return { next: remote, action: 'adopt' };
  }
  if (sl > sr) return { next: local, action: 'write' };

  const profileSrc = remote.updatedAt > local.updatedAt ? remote : local;
  const vibeSrc =
    (remote.vibeUpdatedAt ?? -Infinity) > (local.vibeUpdatedAt ?? -Infinity) ? remote : local;
  const next: TasteDoc = {
    profile: profileSrc.profile,
    learning: profileSrc.learning,
    vibe: vibeSrc.vibe,
    vibeUpdatedAt: vibeSrc.vibeUpdatedAt,
    updatedAt: Math.max(local.updatedAt, remote.updatedAt),
    resetAt: maxOrNull(local.resetAt, remote.resetAt),
    deletedAt: maxOrNull(local.deletedAt, remote.deletedAt),
    lgbtq: mergeLgbtq(local, remote, profileSrc),
  };
  // Compared as Firestore would hold them, so a local-only lgbtq signal doesn't force a write.
  const action = same(toRemoteTaste(next), toRemoteTaste(remote)) ? 'noop' : 'write';
  return { next, action };
}

/**
 * lgbtq on its own clock (consentAt ?? affinityAt), ties to the newer profile. A remote with no
 * lgbtq that is newer than a local grant means another device stopped syncing: local → declined.
 */
function mergeLgbtq(local: TasteDoc, remote: TasteDoc, profileSrc: TasteDoc): LgbtqState | null {
  const l = local.lgbtq;
  const r = remote.lgbtq;
  if (!r) {
    if (l && l.consent === 'granted' && remote.updatedAt > (l.consentAt ?? 0)) {
      return { ...l, consent: 'declined', consentAt: null };
    }
    return l;
  }
  if (!l) return r;
  const cl = l.consentAt ?? l.affinityAt;
  const cr = r.consentAt ?? r.affinityAt;
  return cr > cl ? r : cl > cr ? l : profileSrc.lgbtq;
}

/**
 * What Firestore gets: lgbtq only when consent === 'granted'; vibe/vibeUpdatedAt null
 * when vibe is 'lgbtq' without consent; expiresAt = updatedAt + 12 months except on the
 * delete-state doc, which is {profile:null, vibe:null, vibeUpdatedAt:null, learning:false,
 * resetAt, deletedAt, updatedAt} with no lgbtq. Written with set() (no merge) so stale fields go.
 */
export function toRemoteTaste(doc: TasteDoc): RemoteTastePayload {
  if (!doc.learning && doc.deletedAt !== null) {
    return {
      profile: null,
      vibe: null,
      vibeUpdatedAt: null,
      learning: false,
      resetAt: doc.resetAt,
      deletedAt: doc.deletedAt,
      updatedAt: doc.updatedAt,
    };
  }
  const granted = doc.lgbtq?.consent === 'granted';
  const hideVibe = doc.vibe === 'lgbtq' && !granted;
  const payload: RemoteTastePayload = {
    profile: doc.profile,
    vibe: hideVibe ? null : doc.vibe,
    vibeUpdatedAt: hideVibe ? null : doc.vibeUpdatedAt,
    updatedAt: doc.updatedAt,
    resetAt: doc.resetAt,
    deletedAt: doc.deletedAt,
    learning: doc.learning,
    expiresAt: addUtcMonths(doc.updatedAt, 12),
  };
  if (granted && doc.lgbtq) payload.lgbtq = { ...doc.lgbtq, affinity: { ...doc.lgbtq.affinity } };
  return payload;
}

function betaFrom(value: unknown): BetaCount | null {
  if (!isRecord(value)) return null;
  const a = finite(value.a);
  const b = finite(value.b);
  return a !== null && b !== null && a >= 0 && b >= 0 ? { a, b } : null;
}

function betaMap(value: unknown): Record<string, BetaCount> {
  const out: Record<string, BetaCount> = {};
  if (!isRecord(value)) return out;
  for (const [key, entry] of Object.entries(value)) {
    const beta = betaFrom(entry);
    if (beta) out[key] = beta;
  }
  return out;
}

/** Malformed counts are dropped entry by entry; a wrong version makes the profile unusable. */
function profileFrom(value: unknown, fallbackAt: number): TasteProfile | null | undefined {
  if (value === null || value === undefined) return null;
  if (!isRecord(value) || value.v !== 1) return undefined;
  const km = isRecord(value.likedKm) ? value.likedKm : {};
  const sum = finite(km.sum);
  const kmN = finite(km.n);
  const n = finite(value.n);
  return {
    v: 1,
    cats: betaMap(value.cats),
    catTime: betaMap(value.catTime),
    genres: betaMap(value.genres),
    likedKm: sum !== null && kmN !== null && sum >= 0 && kmN >= 0 ? { sum, n: kmN } : { sum: 0, n: 0 },
    n: n !== null && n >= 0 ? n : 0,
    decayedAt: toMs(value.decayedAt) ?? fallbackAt,
  };
}

function lgbtqFrom(value: unknown, fallbackAt: number): LgbtqState | null {
  if (!isRecord(value)) return null;
  const consent = value.consent;
  if (consent !== 'granted' && consent !== 'declined' && consent !== null) return null;
  return {
    affinity: betaFrom(value.affinity) ?? { a: 0, b: 0 },
    affinityAt: toMs(value.affinityAt) ?? fallbackAt,
    consent,
    consentAt: toMs(value.consentAt),
  };
}

/** Untrusted tasteProfile/current data (Timestamps or ms) → TasteDoc, or null if unusable. */
export function fromRemoteTaste(raw: unknown): TasteDoc | null {
  if (!isRecord(raw)) return null;
  const updatedAt = toMs(raw.updatedAt);
  if (updatedAt === null) return null;
  const profile = profileFrom(raw.profile, updatedAt);
  if (profile === undefined) return null;
  const vibe = VIBE_MODES.some((m) => m.id === raw.vibe) ? (raw.vibe as VibeMode) : null;
  return {
    profile,
    vibe,
    // Kept with a null vibe too: "Balanced" picked on another device is a dated choice.
    vibeUpdatedAt: toMs(raw.vibeUpdatedAt),
    updatedAt,
    resetAt: toMs(raw.resetAt),
    deletedAt: toMs(raw.deletedAt),
    learning: raw.learning !== false,
    lgbtq: lgbtqFrom(raw.lgbtq, updatedAt),
  };
}

/** Pro: always allowed. Free: allowed when resetAt is null or >= 60 days ago. */
export function resetGate(isPro: boolean, resetAt: number | null, now: number): ResetGateResult {
  if (isPro || resetAt === null) return { allowed: true, nextFreeAt: null };
  const nextFreeAt = resetAt + FREE_RESET_DAYS * DAY_MS;
  return now >= nextFreeAt ? { allowed: true, nextFreeAt: null } : { allowed: false, nextFreeAt };
}
