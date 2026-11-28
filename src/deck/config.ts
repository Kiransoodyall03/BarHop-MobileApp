// Deck tuning: bundled defaults and the clamp/renormalise step applied to the
// live deckConfig/current doc. PURE (see types.ts header). Owner: A (ENGINE).

import type { DeckConfig, FactorWeights, VibeMode } from './types';

/** Reach radius around every centre, km. A constant, not remote config. */
export const REACH_KM = 25;

/** Taste half-life. A constant so the phone and the ranker always agree. */
export const HALF_LIFE_DAYS = 45;

/** Plan 1a values. deckConfig/current may override them through normalizeDeckConfig. */
export const DEFAULT_DECK_CONFIG: DeckConfig = {
  v: 1,
  enabled: true,
  weights: {
    solo: { T: 0.34, M: 0.2, P: 0.14, S: 0.1, Pop: 0.08, F: 0.04, Q: 0.1 },
    squad: { T: 0.26, M: 0.2, P: 0.07, S: 0.25, Pop: 0.08, F: 0.04, Q: 0.1 },
  },
  modeFit: 0.22,
  modeFitLgbtq: 0.35,
  boost: { cap: 0.06, frac: 0.1, minFitPercentile: 0.4, featuredLeap: 3 },
  widenUncertainty: 0.15,
  passPenalty: { per: 0.06, max: 0.18 },
  imagelessMul: 0.6,
  closedMul: 0.7,
  jitter: 0.01,
  slateSize: 40,
  wildcard: { every: 6, from: 5, minMoment: 0.4 },
  returns: { maxPerNight: 6, minGap: 8, agedDays: 60, quickDays: 3 },
  nextStop: { span: 4, weights: [1, 0.8, 0.6, 0.4], maxInRow: 2 },
  chipEvery: 2,
  modes: {
    chill: true,
    dinner: true,
    bigNight: true,
    date: true,
    boys: true,
    girls: true,
    sunrise: true,
    lgbtq: false,
  },
};

type Obj = Record<string, unknown>;

const obj = (value: unknown): Obj =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Obj) : {};

function num(value: unknown, fallback: number, lo: number, hi: number, int = false): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(hi, Math.max(lo, int ? Math.round(value) : value));
}

const bool = (value: unknown, fallback: boolean): boolean =>
  typeof value === 'boolean' ? value : fallback;

function weightSet(value: unknown, fallback: FactorWeights): FactorWeights {
  const raw = obj(value);
  const keys = Object.keys(fallback) as (keyof FactorWeights)[];
  const out = { ...fallback };
  let sum = 0;
  for (const key of keys) {
    out[key] = num(raw[key], fallback[key], 0, 1);
    sum += out[key];
  }
  if (sum <= 0) return { ...fallback };
  for (const key of keys) out[key] /= sum;
  return out;
}

/**
 * Untrusted doc → a complete, valid DeckConfig. Missing or bad fields take the
 * default, numbers are clamped, each weight set is renormalised to sum 1.
 * Never throws.
 */
export function normalizeDeckConfig(raw: unknown): DeckConfig {
  try {
    const d = DEFAULT_DECK_CONFIG;
    const r = obj(raw);
    const weights = obj(r.weights);
    const boost = obj(r.boost);
    const pass = obj(r.passPenalty);
    const wildcard = obj(r.wildcard);
    const returns = obj(r.returns);
    const nextStop = obj(r.nextStop);
    const modes = obj(r.modes);
    const nsWeights = Array.isArray(nextStop.weights)
      ? nextStop.weights.map((w) => num(w, 0, 0, 1))
      : [];
    const modeFlags = { ...d.modes };
    for (const mode of Object.keys(modeFlags) as VibeMode[]) {
      modeFlags[mode] = bool(modes[mode], d.modes[mode]);
    }
    return {
      v: 1,
      enabled: bool(r.enabled, d.enabled),
      weights: {
        solo: weightSet(weights.solo, d.weights.solo),
        squad: weightSet(weights.squad, d.weights.squad),
      },
      modeFit: num(r.modeFit, d.modeFit, 0, 1),
      modeFitLgbtq: num(r.modeFitLgbtq, d.modeFitLgbtq, 0, 1),
      boost: {
        cap: num(boost.cap, d.boost.cap, 0, 0.2),
        frac: num(boost.frac, d.boost.frac, 0, 0.5),
        minFitPercentile: num(boost.minFitPercentile, d.boost.minFitPercentile, 0, 1),
        featuredLeap: num(boost.featuredLeap, d.boost.featuredLeap, 1, 20, true),
      },
      widenUncertainty: num(r.widenUncertainty, d.widenUncertainty, 0, 0.5),
      passPenalty: {
        per: num(pass.per, d.passPenalty.per, 0, 0.2),
        max: num(pass.max, d.passPenalty.max, 0, 0.5),
      },
      imagelessMul: num(r.imagelessMul, d.imagelessMul, 0.1, 1),
      closedMul: num(r.closedMul, d.closedMul, 0.1, 1),
      jitter: num(r.jitter, d.jitter, 0, 0.05),
      slateSize: num(r.slateSize, d.slateSize, 0, 200, true),
      wildcard: {
        every: num(wildcard.every, d.wildcard.every, 2, 50, true),
        from: num(wildcard.from, d.wildcard.from, 0, 50, true),
        minMoment: num(wildcard.minMoment, d.wildcard.minMoment, 0, 1),
      },
      returns: {
        maxPerNight: num(returns.maxPerNight, d.returns.maxPerNight, 0, 20, true),
        minGap: num(returns.minGap, d.returns.minGap, 1, 50, true),
        agedDays: num(returns.agedDays, d.returns.agedDays, 1, 365),
        quickDays: num(returns.quickDays, d.returns.quickDays, 0, 60),
      },
      nextStop: {
        span: num(nextStop.span, d.nextStop.span, 0, 8, true),
        weights: nsWeights.length ? nsWeights.slice(0, 8) : [...d.nextStop.weights],
        maxInRow: num(nextStop.maxInRow, d.nextStop.maxInRow, 1, 8, true),
      },
      chipEvery: num(r.chipEvery, d.chipEvery, 1, 10, true),
      modes: modeFlags,
    };
  } catch {
    return DEFAULT_DECK_CONFIG; // a hostile getter or proxy; never let config break the deck
  }
}
