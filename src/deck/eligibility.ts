// Which judged venues may come back (second chances). PURE. Owner: A (ENGINE).
// The per-night cap and the 8-card gap are enforced by the slate, not here.

import { lookupHistory } from './records';
import { friendCount, hasNewPhotos } from './factors';
import { nightKeyOf, DAY_MS } from './time';
import type {
  Eligibility,
  HistoryEntry,
  NightKey,
  RankContext,
  VenueFeatures,
} from './types';

export interface EligibilityResult extends Eligibility {
  /** The solo history entry, when there is one (freshness reads its image baseline). */
  entry: HistoryEntry | null;
}

const NOT_ELIGIBLE: EligibilityResult = { eligible: false, returnReason: null, entry: null };
const FRESH: EligibilityResult = { eligible: true, returnReason: null, entry: null };

/** Squad-judged ids, built once per rerank: squadSeen, or my squad likes only when squadSeen was unreadable. */
export function squadJudgedIds(ctx: RankContext): Set<string> {
  const squad = ctx.mode === 'squad' ? ctx.squad : null;
  if (!squad) return new Set();
  if (squad.seenVenueIds !== null) return new Set(squad.seenVenueIds);
  const mine = Object.entries(squad.likes ?? {}).filter(([, uids]) => uids?.includes(ctx.uid));
  return new Set(mine.map(([venueId]) => venueId));
}

/**
 * Squad: judged = squadSeen ids (or, only when those could not be read, my own squad likes);
 * no second chances. Solo: never after a right swipe or 3 passes; otherwise a return reason
 * from the clocks, which run from updatedAt (v1: swipedAt).
 */
export function eligibilityOf(
  f: VenueFeatures,
  ctx: RankContext,
  nightKey: NightKey,
  squadJudged: ReadonlySet<string>
): EligibilityResult {
  if (ctx.mode === 'squad') return squadJudged.has(f.id) ? NOT_ELIGIBLE : FRESH;

  const entry = lookupHistory(ctx.history, f.id, f.placeId);
  if (!entry) return FRESH;
  if (entry.direction === 'right' || entry.passCount >= 3) return NOT_ELIGIBLE;
  // An unreadable clock (0: a pending serverTimestamp) means the swipe is brand new: just now.
  if (entry.updatedAt <= 0) return NOT_ELIGIBLE;

  const { agedDays, quickDays } = ctx.config.returns;
  const age = ctx.now - entry.updatedAt;
  const back = (returnReason: EligibilityResult['returnReason']): EligibilityResult => ({
    eligible: true,
    returnReason,
    entry,
  });
  // Specific reasons first: their chips say more than "Take another look".
  if (age >= quickDays * DAY_MS) {
    if (hasNewPhotos(entry, f)) return back('new-photos');
    if (entry.friendLikesAtPass !== null && friendCount(ctx, f.id) > entry.friendLikesAtPass) {
      return back('friend-liked'); // friendCount is 0 unless I share
    }
  }
  if (f.creator && entry.secondLook === null && nightKeyOf(entry.updatedAt) < nightKey) {
    return back('creator-look');
  }
  if (age >= agedDays * DAY_MS) return back('aged');
  return NOT_ELIGIBLE;
}
