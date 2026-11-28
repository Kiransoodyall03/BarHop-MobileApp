// Implicit-signal weights per card (dwell, details, photos, links, hesitation).
// PURE. Owner: A (ENGINE). Used by taste.applySwipe; exported for the harness.

import type { CardSignals } from './types';

/** Weight of one link tap; taste.applySignal applies it at once, within the card's 1.0 cap. */
export const LINK_WEIGHT = 0.6;

const count = (value: number): number => (Number.isFinite(value) && value > 0 ? value : 0);

/** Implicit positive weight from one card's signals, capped at 1.0 (link taps included in the cap). */
export function implicitWeight(signals: CardSignals): number {
  const dwell = count(signals.dwellMs);
  let weight = dwell >= 2500 && dwell <= 20000 ? 0.15 : 0;
  if (count(signals.detailOpens) > 0) weight += count(signals.detailMaxMs) >= 8000 ? 0.5 : 0.3;
  weight += Math.min(0.2, 0.05 * count(signals.photoTaps));
  weight += LINK_WEIGHT * count(signals.linkTaps);
  return Math.min(1, weight);
}

/** Left after >= 2.5 s of dwell or after a detail open: a weaker negative. */
export function isConsideredPass(signals: CardSignals): boolean {
  return count(signals.dwellMs) >= 2500 || count(signals.detailOpens) > 0;
}
