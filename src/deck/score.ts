// Score = Σ w·factor + mode fit + Creator boost + widen − pass penalty, then the
// imageless/closed multipliers and a seeded jitter. PURE. Owner: A (ENGINE).

import type { OpenWindow } from '../utils/openStatus';
import type { VenueWithId } from '../types';
import {
  clamp01,
  distanceTolerance,
  finite,
  freshnessFactor,
  modeFitOf,
  momentFactor,
  nearestKm,
  popularityFactor,
  proximityFactor,
  qualityFactor,
  socialFactor,
  tasteReader,
} from './factors';
import { seededUnit } from './rng';
import { decayFactor } from './taste';
import { momentOf } from './time';
import type {
  DeckState,
  FactorBreakdown,
  HistoryEntry,
  RankContext,
  ReturnReason,
  ScoredCard,
  VenueFeatures,
} from './types';

export interface Candidate {
  venue: VenueWithId;
  features: VenueFeatures;
  returnReason: ReturnReason | null;
  entry: HistoryEntry | null;
}

/** A scored card plus what the slate and chips need that ScoredCard does not carry. */
export interface Ranked {
  card: ScoredCard;
  km: number | null;
  window: OpenWindow;
  uncertainty: number;
  tasteCat: string | null;
  tasteEvidence: number;
}

/** Boredom: widen = clamp((leftStreak − 2) / 4). */
export const widenOf = (state: DeckState): number => clamp01((state.leftStreak - 2) / 4);

/** A multiplier that always lowers the score, also when the score is negative. */
const penalize = (x: number, mul: number): number => x - (1 - mul) * Math.abs(x);

/** The final score with a given Creator boost (shared, not a per-row closure: the hot path scores ~1,500 rows). */
const finish = (r: { base: number; adds: ScoredCard['adds'] }, boost: number): number => {
  const a = r.adds;
  return finite(
    penalize(penalize(r.base + a.modeFit + boost + a.widen - a.passPenalty, a.imagelessMul), a.closedMul) + a.jitter
  );
};

// Per-venue terms that only change with the session seed or the centres array, kept across reranks.
// shortcut: keyed by identity; assumes features and centres arrays are never mutated (both are rebuilt, not patched).
const staticTerms = new WeakMap<
  VenueFeatures,
  { seed: number; unit: number; centres: RankContext['centres']; km: number | null }
>();
function termsOf(f: VenueFeatures, seed: number, centres: RankContext['centres']) {
  let t = staticTerms.get(f);
  if (!t) {
    t = { seed, unit: seededUnit(seed, f.id), centres, km: nearestKm(f.coords, centres) };
    staticTerms.set(f, t);
  } else {
    if (t.seed !== seed) t = { ...t, seed, unit: seededUnit(seed, f.id) };
    if (t.centres !== centres) t = { ...t, centres, km: nearestKm(f.coords, centres) };
    staticTerms.set(f, t);
  }
  return t;
}

const byScore = (a: { score: number; id: string }, b: { score: number; id: string }): number =>
  b.score - a.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Scores every candidate, applies the capped Creator boost and Featured; returns them best first. */
export function scoreCandidates(
  candidates: readonly Candidate[],
  state: DeckState,
  ctx: RankContext
): Ranked[] {
  const cfg = ctx.config;
  const w = ctx.mode === 'squad' ? cfg.weights.squad : cfg.weights.solo;
  const moment = momentOf(ctx.now);
  const readTaste = tasteReader(ctx);
  const profile = ctx.taste.profile;
  const tolerance = distanceTolerance(profile, ctx.now);
  const widen = widenOf(state);
  const n = profile ? finite(profile.n * decayFactor(profile.decayedAt, ctx.now)) : 0;
  const tasteWeight = w.T * (0.6 + 0.4 * Math.min(1, n / 15)) * (1 - 0.6 * widen);
  const vibe = ctx.vibe && cfg.modes[ctx.vibe] ? ctx.vibe : null;
  const modeScale = vibe === 'lgbtq' ? cfg.modeFitLgbtq : cfg.modeFit;
  const passes = new Map<string, number>();
  for (const verdict of state.recent) {
    if (verdict.direction !== 'left') continue;
    for (const cat of new Set(verdict.cats)) passes.set(cat, (passes.get(cat) ?? 0) + 1);
  }

  const rows = candidates.map((c) => {
    const f = c.features;
    const taste = readTaste(f);
    const { M, window, closedTonight } = momentFactor(f, ctx.now, moment);
    const terms = termsOf(f, state.seed, ctx.centres);
    const km = terms.km;
    const factors: FactorBreakdown = {
      T: taste.T,
      M: finite(M),
      P: finite(proximityFactor(km, tolerance)),
      S: finite(socialFactor(ctx, f.id)),
      Pop: popularityFactor(f, ctx.popularity),
      F: freshnessFactor(f, c.entry, ctx.now),
      Q: finite(qualityFactor(f)),
    };
    const base = finite(
      tasteWeight * factors.T +
        w.M * factors.M +
        w.P * factors.P +
        w.S * factors.S +
        w.Pop * factors.Pop +
        w.F * factors.F +
        w.Q * factors.Q
    );
    const modeFit = finite(modeScale * modeFitOf(vibe, f, window));
    const widenAdd = finite(widen * cfg.widenUncertainty * taste.uncertainty);
    const passPenalty = f.primaryCat
      ? Math.min(cfg.passPenalty.max, cfg.passPenalty.per * (passes.get(f.primaryCat) ?? 0))
      : 0;
    const imagelessMul = f.hasImage ? 1 : cfg.imagelessMul;
    const closedMul = closedTonight ? cfg.closedMul : 1;
    const jitter = cfg.jitter * terms.unit;
    // The returned Ranked object itself (fewer allocations on the hot path); unboosted/rank/score/id are sort scratch.
    const card: ScoredCard = {
      venue: c.venue,
      features: f,
      score: 0,
      base,
      factors,
      adds: { modeFit, boost: 0, widen: widenAdd, passPenalty, imagelessMul, closedMul, jitter },
      returnReason: c.returnReason,
      featured: false,
      wildcard: false,
      nextStop: null,
      chip: null,
    };
    return {
      card,
      km,
      window,
      uncertainty: taste.uncertainty,
      tasteCat: taste.bestCat,
      tasteEvidence: taste.evidence,
      unboosted: 0,
      score: 0,
      rank: 0,
      id: f.id,
    };
  });

  // Unboosted order, best first: gives the fit percentile and each card's rank before the boost.
  for (const r of rows) r.score = r.unboosted = finish(r.card, 0);
  rows.sort(byScore);
  rows.forEach((r, i) => (r.rank = i));
  // Boost: Creator venues at or above the fit percentile, never a returning card.
  const threshold = rows.length
    ? rows[rows.length - 1 - Math.floor(cfg.boost.minFitPercentile * (rows.length - 1))].unboosted
    : 0;
  for (const r of rows) {
    const { card } = r;
    if (card.features.creator && card.returnReason === null && r.unboosted >= threshold) {
      card.adds.boost = Math.min(cfg.boost.cap, cfg.boost.frac * Math.max(0, card.base));
      if (card.adds.boost > 0) r.score = finish(card, card.adds.boost);
    }
  }
  // Featured: the boost leapfrogged 3+ places in score order (before slating). Nearly sorted, so cheap.
  rows.sort(byScore);
  rows.forEach((r, i) => {
    r.card.score = r.score;
    r.card.featured = r.card.adds.boost > 0 && r.rank - i >= cfg.boost.featuredLeap;
  });
  return rows;
}
