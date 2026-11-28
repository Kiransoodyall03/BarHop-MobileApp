// Turns score order into deck order: wildcards, variety, next stop, and the
// second-chance cap and gap. The first slateSize positions are slated; the rest
// stay in score order (returns still respect the cap and gap). PURE. Owner: A (ENGINE).

import { estimateTravel, haversineKm } from '../utils/geo';
import { momentFactor } from './factors';
import type { Ranked } from './score';
import { widenOf } from './score';
import { momentOf, nightKeyOf } from './time';
import type { DeckState, NextStopAnchor, RankContext, VenueFeatures } from './types';
import { SUCCESSORS } from './vocab';

/** How much a next-stop fit of 1 lifts a card in a covered slot at weight 1. */
const NEXT_STOP_LEAN = 0.25;
/** No next-stop lean beyond this straight-line distance. */
const NEXT_STOP_MAX_KM = 5;
const NINETY_MIN_MS = 90 * 60000;

/** What the locked prefix already decided. Positions count venue cards only, from the deck start. */
export interface SlatePrefix {
  venueCount: number;
  /** Features of the last prefix venues (up to 8), oldest first: variety and the next-stop run continue. */
  recent: VenueFeatures[];
  /** Position of the last returning card in the prefix, or null. */
  lastReturnPos: number | null;
  /** maxPerNight − |returnsTonight ∪ prefix returns|, floored at 0. */
  returnsLeft: number;
}

/** Tonight's anchor and how many verdicts came after it (each one uses up a covered slot). */
function activeAnchor(
  state: DeckState,
  ctx: RankContext
): { anchor: NextStopAnchor; since: number } | null {
  const anchor = state.anchor;
  if (!anchor || nightKeyOf(anchor.at) !== nightKeyOf(ctx.now)) return null;
  const since = state.recent.filter((v) => v.at > anchor.at).length;
  return since < ctx.config.nextStop.span ? { anchor, since } : null;
}

/** 0..1: a natural successor, walkable, and a good fit 90 minutes from now. */
function nextStopFit(
  anchor: NextStopAnchor,
  next: ReadonlySet<string>,
  f: VenueFeatures,
  ctx: RankContext
): number {
  if (!f.coords || f.adult || f.id === anchor.venueId) return 0;
  const km = haversineKm(anchor.coords, f.coords);
  const walk =
    km <= 0.4 ? 1 : km <= 0.7 ? 0.6 : km <= 1 ? 0.3 : km <= NEXT_STOP_MAX_KM ? 0.1 : 0;
  if (walk === 0) return 0;
  const match = next.size === 0 ? 0.5 : f.cats.some((cat) => next.has(cat)) ? 1 : 0;
  if (match === 0) return 0;
  const later = ctx.now + NINETY_MIN_MS;
  return walk * match * momentFactor(f, later, momentOf(later)).M;
}

export function slate(ranked: readonly Ranked[], prefix: SlatePrefix, state: DeckState, ctx: RankContext): Ranked[] {
  const cfg = ctx.config;
  const every = Math.max(1, Math.round(cfg.wildcard.every * (1 - widenOf(state) / 2)));
  const active = activeAnchor(state, ctx);
  const next = new Set(active ? active.anchor.cats.flatMap((cat) => SUCCESSORS[cat] ?? []) : []);
  const fitOf = (f: VenueFeatures) => (active ? nextStopFit(active.anchor, next, f, ctx) : 0);
  const fits = active ? ranked.map((r) => fitOf(r.card.features)) : null;
  const used = new Array<boolean>(ranked.length).fill(false);
  const out: Ranked[] = [];
  let lastCats = prefix.recent.slice(-2).map((f) => f.primaryCat);
  let lastReturn = prefix.lastReturnPos;
  let returnsLeft = prefix.returnsLeft;
  // shortcut: a prefix card counts toward the run when it fits the anchor; items do not record a next-stop pick.
  let nextStopRun = 0;
  // Only the last `since` prefix cards sat in leaned slots; earlier ones were placed before the anchor.
  for (let i = prefix.recent.length - 1; active && i >= Math.max(0, prefix.recent.length - active.since) && fitOf(prefix.recent[i]) > 0; i -= 1) {
    nextStopRun += 1;
  }

  const pos = () => prefix.venueCount + out.length;
  const returnOk = (r: Ranked) =>
    r.card.returnReason === null ||
    (returnsLeft > 0 && (lastReturn === null || pos() - lastReturn >= cfg.returns.minGap));
  const varietyOk = (r: Ranked) => {
    const cat = r.card.features.primaryCat;
    const third = cat !== null && lastCats.length === 2 && lastCats[0] === cat && lastCats[1] === cat;
    return !third && (pos() >= 5 || r.card.features.hasImage);
  };
  const wildcardOk = (r: Ranked) => {
    const { features: f, factors, returnReason } = r.card;
    return (
      !f.sensitive &&
      f.coords !== null &&
      returnReason === null &&
      factors.M >= cfg.wildcard.minMoment &&
      (factors.T < 0.45 || r.uncertainty >= 0.75)
    );
  };
  const firstWhere = (ok: (r: Ranked) => boolean) => ranked.findIndex((r, j) => !used[j] && ok(r));
  const place = (j: number) => {
    const r = ranked[j];
    if (r.card.returnReason !== null) {
      lastReturn = pos();
      returnsLeft -= 1;
    }
    used[j] = true;
    out.push(r);
    lastCats = [lastCats[lastCats.length - 1] ?? null, r.card.features.primaryCat];
  };

  for (let i = 0; i < Math.min(cfg.slateSize, ranked.length); i += 1) {
    let pick = -1;
    let nextStop = false;
    const slot = active ? active.since + i : -1;
    const lean = active && slot < cfg.nextStop.span ? cfg.nextStop.weights[slot] ?? 0 : 0;
    if (fits && lean > 0 && nextStopRun < cfg.nextStop.maxInRow) {
      let best = -Infinity;
      ranked.forEach((r, j) => {
        if (used[j] || !returnOk(r) || !varietyOk(r)) return;
        const value = r.card.score + lean * NEXT_STOP_LEAN * fits[j];
        if (value > best) {
          best = value;
          pick = j;
        }
      });
      nextStop = pick >= 0 && fits[pick] > 0;
    } else if (pos() >= cfg.wildcard.from && (pos() - cfg.wildcard.from) % every === 0) {
      pick = firstWhere((r) => wildcardOk(r) && varietyOk(r));
      if (pick >= 0) ranked[pick].card.wildcard = true;
    }
    if (pick < 0) pick = firstWhere((r) => returnOk(r) && varietyOk(r));
    if (pick < 0) pick = firstWhere(returnOk); // variety gives way before the deck runs dry
    if (pick < 0) break; // only blocked returns remain
    if (nextStop && active) {
      const coords = ranked[pick].card.features.coords;
      if (coords) {
        const { minutes, mode } = estimateTravel(active.anchor.coords, coords);
        ranked[pick].card.nextStop = { minutes, mode };
      }
    }
    nextStopRun = nextStop ? nextStopRun + 1 : 0;
    place(pick);
  }

  // The rest in score order; a blocked return waits for its gap or is dropped at the cap.
  const pending: number[] = [];
  const drain = () => {
    while (pending.length && returnsLeft > 0 && returnOk(ranked[pending[0]])) place(pending.shift()!);
    if (returnsLeft <= 0) pending.length = 0;
  };
  ranked.forEach((r, j) => {
    if (used[j]) return;
    if (r.card.returnReason !== null) pending.push(j);
    else {
      drain();
      place(j);
    }
    drain();
  });
  return out;
}
