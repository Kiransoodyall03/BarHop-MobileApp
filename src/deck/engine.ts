// Night Engine entry points. PURE. Owner: A (ENGINE).

import type { DeckItem, VenueWithId } from '../types';
import { assignChips, isMarginChip } from './chips';
import { eligibilityOf, squadJudgedIds } from './eligibility';
import { featuresOf } from './features';
import { fnv1a } from './rng';
import { scoreCandidates } from './score';
import type { Candidate } from './score';
import { slate } from './slate';
import { DAY_MS, nextRolloverAt, nightKeyOf } from './time';
import type {
  DeckConfig,
  DeckState,
  NextStopAnchor,
  RankContext,
  RecentVerdict,
  RerankResult,
  TasteDoc,
  VenueFeatures,
  VibeMode,
} from './types';

type VenueItem = Extract<DeckItem, { kind: 'venue' }>;

const RECENT_CAP = 20;
const isVenue = (item: DeckItem): item is VenueItem => item.kind === 'venue';

// Features depend only on the venue object, and reranks see the same objects again and again.
// shortcut: assumes a venue object is never mutated after it reaches the engine; services build new ones.
const featureCache = new WeakMap<VenueWithId, VenueFeatures>();
function cachedFeatures(venue: VenueWithId): VenueFeatures {
  let f = featureCache.get(venue);
  if (!f) {
    f = featuresOf(venue);
    featureCache.set(venue, f);
  }
  return f;
}

/** Fresh per-session state: seed = fnv1a(uid|nightKey|squadId|vibe), leftStreak 0, no anchor. */
export function createSession(ctx: RankContext): DeckState {
  const nightKey = nightKeyOf(ctx.now);
  return {
    seed: fnv1a(`${ctx.uid}|${nightKey}|${ctx.squad?.squadId ?? ''}|${ctx.vibe ?? ''}`),
    nightKey,
    leftStreak: 0,
    recent: [],
    anchor: null,
    matchLanded: false,
  };
}

/** A whole deck from scratch: rerankTail with an empty locked prefix. Venue items only, chips set. */
export function buildDeck(
  pool: readonly VenueWithId[],
  state: DeckState,
  ctx: RankContext
): RerankResult {
  return rerankTail(
    pool.map((venue) => ({ kind: 'venue', id: venue.id, venue })),
    0,
    state,
    ctx
  );
}

/**
 * `queue` = the locked prefix (venues and ads, exactly as shown) followed by candidate
 * venue items. The first `lockedVenueCount` VENUE items (and everything before the last
 * of them) come back identical (===). The rest is filtered for eligibility and
 * duplicates of the prefix, scored, slated (variety and wildcards continue from the
 * prefix) and chipped. Ads after the locked part are dropped. Never throws on finite input
 * by contract, but callers still wrap it (error containment).
 */
export function rerankTail(
  queue: readonly DeckItem[],
  lockedVenueCount: number,
  state: DeckState,
  ctx: RankContext
): RerankResult {
  let lockedEnd = 0;
  let counted = 0;
  for (let i = 0; i < queue.length && counted < lockedVenueCount; i += 1) {
    if (queue[i].kind === 'venue') {
      counted += 1;
      lockedEnd = i + 1;
    }
  }
  const prefix = queue.slice(0, lockedEnd);
  const prefixVenues = prefix.filter(isVenue);

  // Candidates: venue items after the prefix, de-duplicated by id and placeId, then eligibility.
  const takenIds = new Set<string>();
  const takenPlaces = new Set<string>();
  for (const item of prefixVenues) {
    takenIds.add(item.venue.id);
    if (item.venue.placeId) takenPlaces.add(item.venue.placeId);
  }
  const nightKey = nightKeyOf(ctx.now);
  const squadJudged = squadJudgedIds(ctx);
  const candidates: Candidate[] = [];
  for (const item of queue.slice(lockedEnd)) {
    if (!isVenue(item) || takenIds.has(item.venue.id)) continue;
    const features = cachedFeatures(item.venue);
    if (features.placeId && takenPlaces.has(features.placeId)) continue;
    takenIds.add(features.id);
    if (features.placeId) takenPlaces.add(features.placeId);
    const verdict = eligibilityOf(features, ctx, nightKey, squadJudged);
    if (!verdict.eligible) continue;
    candidates.push({
      venue: item.venue,
      features,
      returnReason: verdict.returnReason,
      entry: verdict.entry,
    });
  }

  // What the prefix already decided: variety run, return cap and gap, chip cadence.
  const returnIds = new Set(ctx.returnsTonight);
  let lastReturnPos: number | null = null;
  prefixVenues.forEach((item, i) => {
    if (item.returnReason != null) {
      returnIds.add(item.venue.id);
      lastReturnPos = i;
    }
  });
  let sinceMargin = Infinity;
  for (let i = prefixVenues.length - 1; i >= 0; i -= 1) {
    if (isMarginChip(prefixVenues[i].chip)) {
      sinceMargin = prefixVenues.length - i;
      break;
    }
  }

  const ranked = scoreCandidates(candidates, state, ctx);
  const slated = slate(
    ranked,
    {
      venueCount: prefixVenues.length,
      recent: prefixVenues.slice(-8).map((item) => cachedFeatures(item.venue)),
      lastReturnPos,
      returnsLeft: Math.max(0, ctx.config.returns.maxPerNight - returnIds.size),
    },
    state,
    ctx
  );
  assignChips(slated, sinceMargin, ctx);

  const tail: DeckItem[] = slated.map(({ card }) => ({
    kind: 'venue',
    id: card.venue.id,
    venue: card.venue,
    chip: card.chip,
    returnReason: card.returnReason,
  }));
  return { items: [...prefix, ...tail], lockedEnd, tail, cards: slated.map((r) => r.card) };
}

/** After a venue swipe: leftStreak (+1 left, 0 right), recent (newest last, cap 20). Squads too. */
export function recordVerdict(state: DeckState, verdict: RecentVerdict): DeckState {
  return {
    ...state,
    leftStreak: verdict.direction === 'left' ? state.leftStreak + 1 : 0,
    recent: [...state.recent, verdict].slice(-RECENT_CAP),
  };
}

/** Rewind: removes the newest verdict for venueId and restores leftStreak as it was before it. */
export function forgetVerdict(state: DeckState, venueId: string): DeckState {
  let index = -1;
  for (let i = state.recent.length - 1; i >= 0 && index < 0; i -= 1) {
    if (state.recent[i].venueId === venueId) index = i;
  }
  if (index < 0) return state;
  const removed = state.recent[index];
  const recent = state.recent.filter((_, i) => i !== index);
  let leftStreak: number;
  if (index === state.recent.length - 1 && removed.direction === 'left') {
    leftStreak = Math.max(0, state.leftStreak - 1);
  } else {
    // shortcut: a streak longer than the 20 kept verdicts is recounted from those 20.
    leftStreak = 0;
    for (let i = recent.length - 1; i >= 0 && recent[i].direction === 'left'; i -= 1) leftStreak += 1;
  }
  return { ...state, recent, leftStreak };
}

/**
 * Next-stop anchor. Newest wins; anchors from another night key are ignored; a
 * 'squad-match' sets matchLanded, after which 'squad-own-like' anchors are ignored.
 * null clears it.
 */
export function setAnchor(state: DeckState, anchor: NextStopAnchor | null): DeckState {
  if (anchor === null) return { ...state, anchor: null };
  if (nightKeyOf(anchor.at) !== state.nightKey) return state;
  if (anchor.source === 'squad-own-like' && state.matchLanded) return state;
  if (state.anchor && anchor.at < state.anchor.at) return state;
  return {
    ...state,
    anchor,
    matchLanded: state.matchLanded || anchor.source === 'squad-match',
  };
}

/**
 * The vibe that ranks right now: taste.vibe if set on the current night (expires at 05:00),
 * canTuneDeck is true and config.modes[vibe] is on; otherwise null (Balanced).
 */
export function effectiveVibe(
  taste: TasteDoc | null,
  now: number,
  canTuneDeck: boolean,
  config: DeckConfig
): VibeMode | null {
  const vibe = taste?.vibe ?? null;
  if (!vibe || !canTuneDeck || !config.modes[vibe]) return null;
  const setAt = taste?.vibeUpdatedAt ?? null;
  const lastRollover = nextRolloverAt(now) - DAY_MS;
  return setAt !== null && setAt >= lastRollover ? vibe : null;
}
