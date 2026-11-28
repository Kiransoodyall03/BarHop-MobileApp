// Taste model: decayed Beta counts, applied and inverted. PURE. Owner: A (ENGINE).
// Every function returns a NEW TasteDoc; inputs are never mutated.
//
// Priors (from favoriteCategories) are never stored; factors.tasteReader adds them at
// read time. The LGBTQ+ count lives only in doc.lgbtq.affinity, never in the profile.

import type { VenueWithId } from '../types';
import { HALF_LIFE_DAYS } from './config';
import { featuresOf } from './features';
import { LINK_WEIGHT, implicitWeight, isConsideredPass } from './signals';
import { DAY_MS, momentOf } from './time';
import type {
  BetaCount,
  LgbtqConsent,
  LgbtqState,
  SwipeHistory,
  SwipeInput,
  TasteDelta,
  TasteDoc,
  TasteProfile,
  TasteSignal,
  VibeMode,
} from './types';

const HALF_LIFE_MS = HALF_LIFE_DAYS * DAY_MS;
/** Weight of a venue's 2nd/3rd category and of each music genre (primary category = 1). */
const SECONDARY = 0.5;
const ITINERARY_WEIGHT = 1.2;
/** Counts below this are dropped so the doc stays small. */
const PRUNE = 1e-3;

type Counts = Record<string, BetaCount>;

interface Target {
  venueId: string;
  cats: string[];
  genres: string[];
  lgbtq: boolean;
}

/** 0.5 ^ (elapsed / 45 days). Above 1 when `to` is before `from` (undo after a reset). */
export function decayFactor(from: number, to: number): number {
  return Math.pow(0.5, (to - from) / HALF_LIFE_MS);
}

function emptyProfile(now: number): TasteProfile {
  return { v: 1, cats: {}, catTime: {}, genres: {}, likedKm: { sum: 0, n: 0 }, n: 0, decayedAt: now };
}

function emptyLgbtq(now: number): LgbtqState {
  return { affinity: { a: 0, b: 0 }, affinityAt: now, consent: null, consentAt: null };
}

function emptyDelta(venueId: string, kind: TasteDelta['kind'], at: number): TasteDelta {
  return {
    venueId,
    kind,
    at,
    cats: {},
    catTime: {},
    genres: {},
    likedKm: { sum: 0, n: 0 },
    n: 0,
    lgbtq: null,
    implicit: 0,
    empty: true,
  };
}

const canLearn = (doc: TasteDoc): boolean => doc.learning && doc.profile !== null;

function scaleCounts(counts: Counts, k: number): Counts {
  const out: Counts = {};
  for (const key of Object.keys(counts)) {
    const a = counts[key].a * k;
    const b = counts[key].b * k;
    if (a + b >= PRUNE) out[key] = { a, b };
  }
  return out;
}

/** counts + k·add, floored at 0 (an undo after decay can leave float dust). */
function addCounts(counts: Counts, add: Counts, k: number): Counts {
  const out: Counts = { ...counts };
  for (const key of Object.keys(add)) {
    const a = Math.max(0, (out[key]?.a ?? 0) + k * add[key].a);
    const b = Math.max(0, (out[key]?.b ?? 0) + k * add[key].b);
    if (a + b >= PRUNE) out[key] = { a, b };
    else delete out[key];
  }
  return out;
}

function decayProfile(profile: TasteProfile, to: number): TasteProfile {
  if (!(to > profile.decayedAt)) return profile;
  const k = decayFactor(profile.decayedAt, to);
  return {
    v: 1,
    cats: scaleCounts(profile.cats, k),
    catTime: scaleCounts(profile.catTime, k),
    genres: scaleCounts(profile.genres, k),
    likedKm: { sum: profile.likedKm.sum * k, n: profile.likedKm.n * k },
    n: profile.n * k,
    decayedAt: to,
  };
}

function targetOf(venue: VenueWithId): Target {
  const f = featuresOf(venue);
  return { venueId: venue.id, cats: f.cats, genres: f.genres, lgbtq: f.lgbtq };
}

/** One update's counts: α `a` and β `b` on every category (primary full weight), its time bucket, and genres. */
function buildDelta(
  target: Target,
  kind: TasteDelta['kind'],
  at: number,
  a: number,
  b: number,
  extra: { likedKm?: number | null; verdict?: boolean; implicit?: number } = {}
): TasteDelta {
  const cats: Counts = {};
  const catTime: Counts = {};
  const genres: Counts = {};
  const bucket = momentOf(at).bucket;
  target.cats.forEach((cat, i) => {
    const w = i === 0 ? 1 : SECONDARY;
    cats[cat] = { a: a * w, b: b * w };
    catTime[`${cat}|${bucket}`] = { a: a * w, b: b * w };
  });
  for (const genre of target.genres) genres[genre] = { a: a * SECONDARY, b: b * SECONDARY };
  const km = extra.likedKm;
  return {
    venueId: target.venueId,
    kind,
    at,
    cats,
    catTime,
    genres,
    likedKm: km != null && Number.isFinite(km) && km >= 0 ? { sum: km, n: 1 } : { sum: 0, n: 0 },
    n: extra.verdict ? 1 : 0,
    lgbtq: target.lgbtq ? { a, b } : null,
    implicit: extra.implicit ?? 0,
    empty: false,
  };
}

/** sign +1 applies a delta (decaying the doc forward to it first); -1 subtracts it, decayed from delta.at. */
function applyDelta(doc: TasteDoc, delta: TasteDelta, sign: 1 | -1): TasteDoc {
  if (delta.empty || !doc.profile) return doc;
  const p = sign > 0 ? decayProfile(doc.profile, delta.at) : doc.profile;
  const k = sign * decayFactor(delta.at, p.decayedAt);
  const profile: TasteProfile = {
    v: 1,
    cats: addCounts(p.cats, delta.cats, k),
    catTime: addCounts(p.catTime, delta.catTime, k),
    genres: addCounts(p.genres, delta.genres, k),
    likedKm: {
      sum: Math.max(0, p.likedKm.sum + k * delta.likedKm.sum),
      n: Math.max(0, p.likedKm.n + k * delta.likedKm.n),
    },
    n: Math.max(0, p.n + k * delta.n),
    decayedAt: p.decayedAt,
  };

  let lgbtq = doc.lgbtq;
  if (delta.lgbtq && (sign > 0 || lgbtq)) {
    const base = lgbtq ?? emptyLgbtq(delta.at);
    const at = sign > 0 ? Math.max(base.affinityAt, delta.at) : base.affinityAt;
    const decay = decayFactor(base.affinityAt, at);
    const kk = sign * decayFactor(delta.at, at);
    lgbtq = {
      ...base,
      affinity: {
        a: Math.max(0, base.affinity.a * decay + kk * delta.lgbtq.a),
        b: Math.max(0, base.affinity.b * decay + kk * delta.lgbtq.b),
      },
      affinityAt: at,
    };
  }
  const updatedAt = sign > 0 ? Math.max(doc.updatedAt, delta.at) : doc.updatedAt;
  return { ...doc, profile, lgbtq, updatedAt };
}

/** A fresh, learning-on doc: empty profile, no vibe, lgbtq null, resetAt/deletedAt null. */
export function emptyTaste(now: number): TasteDoc {
  return {
    profile: emptyProfile(now),
    vibe: null,
    vibeUpdatedAt: null,
    updatedAt: now,
    resetAt: null,
    deletedAt: null,
    learning: true,
    lgbtq: null,
  };
}

/**
 * One card's verdict plus its implicit signals as a single update.
 * Empty delta (taste unchanged) when learning is off, the profile is null, or input.squad.
 * The lgbtq count goes to doc.lgbtq.affinity only, never into profile.
 */
export function applySwipe(
  doc: TasteDoc,
  input: SwipeInput
): { taste: TasteDoc; delta: TasteDelta } {
  if (!canLearn(doc) || input.squad) {
    return { taste: doc, delta: emptyDelta(input.venue.id, 'swipe', input.now) };
  }
  const s = input.signals;
  // Link taps were already applied by applySignal; only the rest of the 1.0 cap is left.
  const linkUsed = Math.min(1, LINK_WEIGHT * (Number.isFinite(s.linkTaps) ? s.linkTaps : 0));
  const implicit = Math.max(0, implicitWeight(s) - linkUsed);
  const shaky = s.hesitation || s.caught ? 0.7 : 1;
  const right = input.direction === 'right';
  const pass = isConsideredPass(s) ? 0.5 : s.dwellMs < 800 ? 1.3 : 1;
  const delta = buildDelta(
    targetOf(input.venue),
    'swipe',
    input.now,
    implicit + (right ? shaky : 0),
    right ? 0 : 0.6 * pass * shaky,
    { likedKm: right ? input.km : null, verdict: true, implicit }
  );
  return { taste: applyDelta(doc, delta, 1), delta };
}

/** Link tap or itinerary add, applied at once. signal.squad (link or itinerary) returns an empty delta. */
export function applySignal(
  doc: TasteDoc,
  signal: TasteSignal,
  now: number
): { taste: TasteDoc; delta: TasteDelta } {
  const empty = { taste: doc, delta: emptyDelta(signal.venue.id, signal.kind, now) };
  if (!canLearn(doc) || signal.squad) return empty;
  let a = ITINERARY_WEIGHT;
  if (signal.kind === 'link') {
    const used = Number.isFinite(signal.capUsed) ? Math.max(0, signal.capUsed) : 0;
    a = Math.min(LINK_WEIGHT, Math.max(0, 1 - used));
    if (a <= 0) return empty;
  }
  const delta = buildDelta(targetOf(signal.venue), signal.kind, now, a, 0, {
    implicit: signal.kind === 'link' ? a : 0,
  });
  return { taste: applyDelta(doc, delta, 1), delta };
}

/** Exact inverse of the apply that produced `delta` (decayed from delta.at). No-op on an empty delta. */
export function undoSwipe(doc: TasteDoc, delta: TasteDelta): TasteDoc {
  return applyDelta(doc, delta, -1);
}

/**
 * "Reset my taste": empty profile, vibe cleared, lgbtq.affinity emptied (consent kept),
 * resetAt = now. Gate with records.resetGate first.
 */
export function resetTaste(doc: TasteDoc, now: number): TasteDoc {
  return {
    ...doc,
    profile: emptyProfile(now),
    vibe: null,
    vibeUpdatedAt: now,
    updatedAt: now,
    resetAt: now,
    lgbtq: doc.lgbtq ? { ...doc.lgbtq, affinity: { a: 0, b: 0 }, affinityAt: now } : null,
  };
}

/** "Delete my taste data": { profile:null, vibe:null, lgbtq:null, learning:false, deletedAt:now, resetAt kept }. */
export function deleteTaste(doc: TasteDoc, now: number): TasteDoc {
  return {
    profile: null,
    vibe: null,
    vibeUpdatedAt: null,
    updatedAt: now,
    resetAt: doc.resetAt,
    deletedAt: now,
    learning: false,
    lgbtq: null,
  };
}

/** "Turn learning back on": emptyTaste with resetAt = now (uses up the free reset). No replay. */
export function enableLearning(doc: TasteDoc, now: number): TasteDoc {
  return { ...emptyTaste(now), resetAt: now, deletedAt: doc.deletedAt };
}

/** Sets the vibe and vibeUpdatedAt. The vibe expires at the next 05:00 (see engine.effectiveVibe). */
export function withVibe(doc: TasteDoc, vibe: VibeMode | null, now: number): TasteDoc {
  // updatedAt is left alone: it decides which copy's PROFILE wins a merge, and a vibe is not a profile change.
  return { ...doc, vibe, vibeUpdatedAt: now };
}

/** Records the one-time LGBTQ+ consent answer (consentAt = now when granted). */
export function withConsent(doc: TasteDoc, consent: Exclude<LgbtqConsent, null>, now: number): TasteDoc {
  const base = doc.lgbtq ?? emptyLgbtq(now);
  return {
    ...doc,
    lgbtq: { ...base, consent, consentAt: consent === 'granted' ? now : null },
    updatedAt: Math.max(doc.updatedAt, now),
  };
}

/**
 * Rebuilds a profile from swipe history (records newer than resetAt only). Categories for
 * v1 records come from `lookup` by id or placeId. Caller guarantees: no remote doc
 * (not-found), no local copy, learning not false.
 */
export function replayTaste(
  history: SwipeHistory,
  lookup: (idOrPlaceId: string) => VenueWithId | undefined,
  favoriteCategories: readonly string[],
  resetAt: number | null,
  now: number
): TasteDoc {
  void favoriteCategories; // priors are applied at read time, never stored
  // The profile starts decayed to `now`, so each past verdict lands already decayed.
  let doc: TasteDoc = { ...emptyTaste(now), resetAt };
  for (const entry of Object.values(history.byId)) {
    if (resetAt !== null && !(entry.updatedAt > resetAt)) continue;
    const venue = lookup(entry.venueId) ?? (entry.placeId ? lookup(entry.placeId) : undefined);
    const known = venue ? featuresOf(venue) : null;
    const cats = entry.cats ?? known?.cats ?? [];
    if (!known && cats.length === 0) continue; // nothing to learn from
    const target: Target = {
      venueId: entry.venueId,
      cats,
      genres: entry.genres ?? known?.genres ?? [],
      lgbtq: known?.lgbtq ?? false,
    };
    const right = entry.direction === 'right';
    const at = Math.min(entry.updatedAt, now);
    doc = applyDelta(doc, buildDelta(target, 'swipe', at, right ? 1 : 0, right ? 0 : 0.6, { verdict: true }), 1);
  }
  return { ...doc, updatedAt: now };
}
