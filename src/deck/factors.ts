// The seven ranking factors (taste, moment, proximity, social, popularity,
// freshness, quality) plus mode fit. Each returns a finite number. PURE. Owner: A (ENGINE).

import { haversineKm } from '../utils/geo';
import { getOpenWindow } from '../utils/openStatus';
import type { OpenWindow } from '../utils/openStatus';
import { featuresOf } from './features';
import { decayFactor } from './taste';
import { DAY_MS, momentOf, nextRolloverAt } from './time';
import type {
  HistoryEntry,
  LatLng,
  MomentInfo,
  PopularityDoc,
  RankContext,
  ReachCentre,
  TasteProfile,
  VenueFeatures,
  VibeMode,
} from './types';
import {
  ADULT_CATEGORY,
  ARC,
  BAND_INDEX,
  LATE_CLOSE_BONUS,
  MODE_WEIGHTS,
  WEEKEND_LIFT,
} from './vocab';

const NEW_DAYS = 21;

export const clamp01 = (x: number): number => (x > 0 ? (x < 1 ? x : 1) : 0);
export const finite = (x: number, fallback = 0): number => (Number.isFinite(x) ? x : fallback);

// ── Moment ──────────────────────────────────────────────────────────────────

/** Night-arc fit of a venue's categories for a moment (primary category weighs double). */
export function arcOf(cats: readonly string[], moment: MomentInfo): number {
  const band = BAND_INDEX[moment.band];
  const lift = moment.weekPart === 'weekend' ? WEEKEND_LIFT[band] : 1;
  let sum = 0;
  let weight = 0;
  cats.forEach((cat, i) => {
    const row = ARC[cat];
    if (!row) return;
    const w = i === 0 ? 1 : 0.5;
    sum += w * Math.min(1, row[band] * lift);
    weight += w;
  });
  return weight > 0 ? sum / weight : 0.5;
}

/** Open-hours value for the Moment factor; null when the hours are unknown. */
function openValue(win: OpenWindow, now: number): { value: number | null; closedTonight: boolean } {
  if (win.state === 'unknown') return { value: null, closedTonight: false };
  if (win.state === 'open') {
    const left = win.minutesToClose ?? 0;
    return { value: left >= 90 ? 1 : 0.3 + 0.3 * clamp01(left / 90), closedTonight: false };
  }
  const toRollover = (nextRolloverAt(now) - now) / 60000;
  if (win.minutesToOpen !== null && win.minutesToOpen <= 90) return { value: 0.7, closedTonight: false };
  if (win.minutesToOpen !== null && win.minutesToOpen <= toRollover) {
    return { value: 0.5, closedTonight: false };
  }
  return { value: 0.05, closedTonight: true };
}

// getOpenWindow reads whole minutes only, so a window is reusable for the rest of its minute.
// Two slots per hours object: the slate also asks for now + 90 min.
const windowCache = new WeakMap<object, Map<number, OpenWindow>>();
function openWindowAt(hours: VenueFeatures['hours'], now: number): OpenWindow {
  if (!hours) return getOpenWindow(hours, now);
  const minute = Math.floor(now / 60000);
  let slots = windowCache.get(hours);
  if (!slots) windowCache.set(hours, (slots = new Map()));
  let window = slots.get(minute);
  if (!window) {
    if (slots.size >= 2) slots.clear();
    window = getOpenWindow(hours, now);
    slots.set(minute, window);
  }
  return window;
}

/** M = .55·arc + .45·open with known hours, else arc. */
export function momentFactor(
  f: VenueFeatures,
  now: number,
  moment: MomentInfo
): { M: number; window: OpenWindow; closedTonight: boolean } {
  const window = openWindowAt(f.hours, now);
  const arc = arcOf(f.cats, moment);
  const { value, closedTonight } = openValue(window, now);
  return { M: value === null ? arc : 0.55 * arc + 0.45 * value, window, closedTonight };
}

// ── Proximity ───────────────────────────────────────────────────────────────

/** Distance tolerance D = clamp(1.25·likedKm mean, 2, 15), with a prior of 3 likes at 6 km. */
export function distanceTolerance(profile: TasteProfile | null, now: number): number {
  const k = profile ? decayFactor(profile.decayedAt, now) : 0;
  const sum = finite((profile?.likedKm.sum ?? 0) * k);
  const n = finite((profile?.likedKm.n ?? 0) * k);
  return Math.min(15, Math.max(2, (1.25 * (sum + 18)) / (n + 3)));
}

/** Km from the nearest reach centre; null when the venue has no coordinates. */
export function nearestKm(coords: LatLng | null, centres: readonly ReachCentre[]): number | null {
  if (!coords || centres.length === 0) return null;
  let best = Infinity;
  for (const centre of centres) best = Math.min(best, haversineKm(centre, coords));
  return Number.isFinite(best) ? best : null;
}

export const proximityFactor = (km: number | null, tolerance: number): number =>
  km === null ? 0 : 1 / (1 + (km / tolerance) ** 2);

// ── Social ──────────────────────────────────────────────────────────────────

/** Friends who liked it, counted only while I share my own likes. */
export const friendCount = (ctx: RankContext, venueId: string): number =>
  ctx.sharesLikes ? ctx.friendLikers[venueId]?.length ?? 0 : 0;

/** k = other squad members who liked it, n = squad size (>= 1). */
export function squadVotes(ctx: RankContext, venueId: string): { k: number; n: number } {
  const squad = ctx.mode === 'squad' ? ctx.squad : null;
  if (!squad) return { k: 0, n: 1 };
  const n = Number.isFinite(squad.memberCount) ? Math.max(1, Math.floor(squad.memberCount)) : 1;
  const others = new Set((squad.likes?.[venueId] ?? []).filter((uid) => uid !== ctx.uid));
  return { k: Math.min(others.size, n - 1), n };
}

export function socialFactor(ctx: RankContext, venueId: string): number {
  const friends = 1 - 0.5 ** friendCount(ctx, venueId);
  if (ctx.mode !== 'squad' || !ctx.squad) return friends;
  const { k, n } = squadVotes(ctx, venueId);
  if (n < 2) return 0.6 * friends; // a one-member squad: no consensus to measure
  const consensus = (k / (n - 1)) ** 0.8 + (k >= 1 && k === n - 1 ? 0.08 : 0);
  return Math.max(consensus, 0.6 * friends);
}

// ── Popularity, freshness, quality ──────────────────────────────────────────

export function popularityFactor(f: VenueFeatures, doc: PopularityDoc | null): number {
  if (!doc) return 0.5;
  const raw = (f.placeId ? doc.scores[f.placeId] : undefined) ?? doc.scores[f.id];
  return typeof raw === 'number' && Number.isFinite(raw) ? clamp01(raw / 100) : 0.25;
}

export const isTrending = (f: VenueFeatures, doc: PopularityDoc | null): boolean =>
  !!doc && doc.trending.includes(f.placeId ?? f.id);

/** publishedAt within 21 days. A missing publishedAt means not new. */
export function isNewlyPublished(f: VenueFeatures, now: number): boolean {
  const age = f.publishedAtMs === null ? NaN : now - f.publishedAtMs;
  return age >= 0 && age <= NEW_DAYS * DAY_MS;
}

/** Judged only against a stored imgKeys baseline: a stub gaining its first photo, or a Creator venue with 2+ unseen images. */
export function hasNewPhotos(entry: HistoryEntry, f: VenueFeatures): boolean {
  const baseline = entry.imgKeys;
  if (!baseline) return false;
  if (!f.creator) return baseline.length === 0 && f.imgKeys.length > 0;
  return f.imgKeys.filter((key) => !baseline.includes(key)).length >= 2;
}

export const freshnessFactor = (f: VenueFeatures, entry: HistoryEntry | null, now: number): number =>
  isNewlyPublished(f, now) || (entry !== null && hasNewPhotos(entry, f)) ? 1 : 0;

/** Completeness plus trusted inputs only (features already dropped untrusted ones). */
export function qualityFactor(f: VenueFeatures): number {
  const scores = [f.rating === null ? null : f.rating / 5, f.fsqPopularity].filter(
    (x): x is number => x !== null
  );
  const known =
    [f.rating, f.fsqPopularity, f.priceTier].filter((x) => x !== null).length + (f.fsqHours ? 1 : 0);
  const trusted = scores.length ? scores.reduce((s, x) => s + x, 0) / scores.length : 0.5;
  return 0.5 * f.completeness + 0.3 * trusted + 0.2 * (known / 4);
}

// ── Mode fit ────────────────────────────────────────────────────────────────

/** Fit of a venue to the vibe. Never positive for adult entertainment. */
export function modeFitOf(vibe: VibeMode | null, f: VenueFeatures, window: OpenWindow): number {
  if (!vibe) return 0;
  if (vibe === 'lgbtq') return f.lgbtq && !f.adult ? 1 : 0;
  const weights = MODE_WEIGHTS[vibe];
  let best = 0;
  let worst = 0;
  for (const cat of f.cats) {
    const w = weights[cat] ?? 0;
    best = Math.max(best, w);
    worst = Math.min(worst, w);
  }
  let fit = best > 0 ? best : worst;
  const late = LATE_CLOSE_BONUS[vibe];
  if (late && window.closesAtMin !== null && window.closesAtMin >= late.atMin) fit += late.bonus;
  return f.adult ? Math.min(fit, 0) : fit;
}

// ── Taste ───────────────────────────────────────────────────────────────────

export interface TasteRead {
  /** 0..1 expected liking. */
  T: number;
  /** 0..1, from the primary category's Beta spread (1 = nothing known). */
  uncertainty: number;
  /** The venue category the user likes most (taste chip). */
  bestCat: string | null;
  /** Decayed verdict weight behind bestCat. */
  evidence: number;
}

/** Builds a per-build taste scorer: priors from favourites, decayed counts, squad blend. */
export function tasteReader(ctx: RankContext): (f: VenueFeatures) => TasteRead {
  const profile = ctx.taste.profile;
  const k = profile ? decayFactor(profile.decayedAt, ctx.now) : 0;
  const favs = new Set(ctx.favoriteCategories.map((c) => c.trim().toLowerCase()));
  const bucket = momentOf(ctx.now).bucket;
  const prior = (cat: string): [number, number] =>
    cat === ADULT_CATEGORY ? [0.5, 2] : favs.size === 0 ? [1, 1] : favs.has(cat) ? [3, 1] : [1, 1.4];
  const counts = (rec: TasteProfile['cats'] | undefined, key: string): [number, number] => {
    const c = rec?.[key];
    return c ? [finite(c.a * k), finite(c.b * k)] : [0, 0];
  };
  const affinity = ctx.taste.lgbtq?.affinity;
  const affinityK = ctx.taste.lgbtq ? decayFactor(ctx.taste.lgbtq.affinityAt, ctx.now) : 0;

  // Squad: blend toward the categories the squad liked, λ = min(.6, L/(L+6)).
  const squadShare = new Map<string, number>();
  let lambda = 0;
  if (ctx.mode === 'squad' && ctx.squad) {
    let liked = 0;
    for (const [venueId, uids] of Object.entries(ctx.squad.likes ?? {})) {
      const venue = uids?.length ? ctx.venueById(venueId) : undefined;
      if (!venue) continue;
      liked += 1;
      for (const cat of featuresOf(venue).cats) squadShare.set(cat, (squadShare.get(cat) ?? 0) + 1);
    }
    const top = Math.max(0, ...squadShare.values());
    if (top > 0) for (const [cat, n] of squadShare) squadShare.set(cat, n / top);
    lambda = Math.min(0.6, liked / (liked + 6));
  }

  // Per-category and per-genre reads depend only on the name, so each is computed once per build.
  const catMemo = new Map<string, { mean: number; uncertainty: number; evidence: number }>();
  const catRead = (cat: string) => {
    let read = catMemo.get(cat);
    if (!read) {
      const [a0, b0] = prior(cat);
      const [a, b] = counts(profile?.cats, cat);
      const [ta, tb] = counts(profile?.catTime, `${cat}|${bucket}`);
      const A = a0 + a;
      const B = b0 + b;
      read = {
        mean: 0.6 * (A / (A + B)) + 0.4 * ((a0 + ta) / (a0 + b0 + ta + tb)),
        uncertainty: Math.min(1, Math.sqrt((12 * A * B) / ((A + B) ** 2 * (A + B + 1)))),
        evidence: a + b,
      };
      catMemo.set(cat, read);
    }
    return read;
  };
  const genreMemo = new Map<string, number>();
  const genreRead = (genre: string) => {
    let mean = genreMemo.get(genre);
    if (mean === undefined) {
      const [a, b] = counts(profile?.genres, genre);
      mean = (1 + a) / (2 + a + b);
      genreMemo.set(genre, mean);
    }
    return mean;
  };

  return (f) => {
    let sum = 0;
    let weight = 0;
    let uncertainty = 1;
    let bestCat: string | null = null;
    let bestMean = -1;
    let evidence = 0;
    for (let i = 0; i < f.cats.length; i += 1) {
      const cat = f.cats[i];
      const read = catRead(cat);
      const w = i === 0 ? 1 : 0.5;
      sum += w * read.mean;
      weight += w;
      if (read.mean > bestMean) {
        bestMean = read.mean;
        bestCat = cat;
        evidence = read.evidence;
      }
      if (i === 0) uncertainty = read.uncertainty;
    }
    let T = weight > 0 ? sum / weight : 0.5;
    if (f.genres.length && profile) {
      let g = 0;
      for (const genre of f.genres) g += genreRead(genre);
      g /= f.genres.length;
      T = weight > 0 ? 0.8 * T + 0.2 * g : g;
    }
    if (f.lgbtq && affinity) {
      const a = finite(affinity.a * affinityK);
      const b = finite(affinity.b * affinityK);
      T = 0.8 * T + 0.2 * ((1 + a) / (2 + a + b));
    }
    if (lambda > 0) {
      let share = 0;
      for (const cat of f.cats) share = Math.max(share, squadShare.get(cat) ?? 0);
      T = (1 - lambda) * T + lambda * share;
    }
    return { T: finite(T, 0.5), uncertainty: finite(uncertainty, 1), bestCat, evidence };
  };
}
