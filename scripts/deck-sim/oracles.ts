// Independent oracles for the deck invariants (BRIEF section 4), shared by the
// engine scenarios and the controller sessions. They re-derive each rule from
// the plan instead of calling engine internals.

import type { DeckItem, VenueWithId } from '../../src/types';
import { featuresOf, imageKeysOf } from '../../src/deck/features';
import { nightKeyOf } from '../../src/deck/time';
import type { HistoryEntry, RankContextInput, ReturnReason, SwipeHistory } from '../../src/deck/types';
import { hasImage, venueDistanceKm } from '../../src/utils/deckOrder';
import { check, DAY_MS } from './harness';

export const MARGIN_KINDS = new Set(['nextStop', 'moment', 'popular', 'taste', 'new']);
export const SQUAD_CHIP_TEXT = 'Everyone else is in · your call';

export function venuesOf(items: readonly DeckItem[]): VenueWithId[] {
  return items.flatMap((item) => (item.kind === 'venue' ? [item.venue] : []));
}

export function lookup(history: SwipeHistory, venue: VenueWithId): HistoryEntry | null {
  return history.byId[venue.id] ?? (venue.placeId ? history.byPlaceId[venue.placeId] ?? null : null);
}

export function primaryCat(venue: VenueWithId): string | null {
  return featuresOf(venue).primaryCat;
}

/** null when `reason` is a valid second chance for this entry, else why not. */
export function returnProblem(
  entry: HistoryEntry | null,
  reason: ReturnReason,
  venue: VenueWithId,
  ctx: RankContextInput
): string | null {
  if (ctx.mode !== 'solo') return 'squad decks have no second chances';
  if (!entry) return 'returnReason on a venue with no history entry';
  if (entry.direction !== 'left') return 'a right-swiped venue returned';
  if (entry.passCount >= 3) return 'a venue passed 3+ times returned';
  if (entry.updatedAt <= 0) return 'a just-swiped venue (unreadable clock) returned';
  const age = ctx.now - entry.updatedAt;
  const quick = ctx.config.returns.quickDays * DAY_MS;
  switch (reason) {
    case 'creator-look':
      if (venue.autoCreated === true) return 'creator-look on a non-Creator venue';
      if (entry.secondLook) return 'creator-look on a venue already second-looked';
      return nightKeyOf(entry.updatedAt) < nightKeyOf(ctx.now) ? null : 'creator-look on the same night';
    case 'aged':
      return age >= ctx.config.returns.agedDays * DAY_MS ? null : `aged return after ${(age / DAY_MS).toFixed(1)} days`;
    case 'new-photos': {
      if (!entry.imgKeys) return 'new-photos without an imgKeys baseline (v1)';
      if (age < quick) return 'new-photos before 3 days';
      // Plan Freshness: a stub gaining its first photo, or a Creator venue with 2+ unseen image keys.
      const baseline = entry.imgKeys;
      const unseen = imageKeysOf(venue).filter((k) => !baseline.includes(k)).length;
      if (venue.autoCreated === true) return baseline.length === 0 && unseen > 0 ? null : 'new-photos on a stub that already had a photo';
      return unseen >= 2 ? null : `new-photos with ${unseen} unseen image keys`;
    }
    case 'friend-liked': {
      if (!ctx.sharesLikes) return 'friend-liked while not sharing';
      if (entry.friendLikesAtPass === null) return 'friend-liked without a baseline';
      if (age < quick) return 'friend-liked before 3 days';
      const live = ctx.friendLikers[venue.id]?.length ?? 0;
      return live > entry.friendLikesAtPass ? null : 'friend-liked without a new friend like';
    }
  }
}

export function returnTextProblem(reason: ReturnReason, text: string): string | null {
  if (reason === 'new-photos') return text === 'Back with new photos' ? null : `"${text}"`;
  if (reason === 'friend-liked') return /friend/i.test(text) ? null : `"${text}"`;
  return text === 'Take another look' ? null : `"${text}"`;
}

/** Ids unique, venue ids = venue.id, ad ids `ad-k` increasing, never first, never adjacent, no trailing tail ad. */
export function checkDeckShape(label: string, items: readonly DeckItem[], lockedLast: number): void {
  const ids = items.map((i) => i.id);
  const dup = ids.find((id, k) => ids.indexOf(id) !== k);
  check(`${label}: no duplicate ids`, dup === undefined, `duplicate ${dup}`);
  const badVenue = items.find((i) => i.kind === 'venue' && i.id !== i.venue.id);
  check(`${label}: venue item id is venue.id`, !badVenue, badVenue?.id);
  if (items.length > 0) check(`${label}: an ad is never first`, items[0].kind !== 'ad');
  let lastAd = -1;
  for (let k = 0; k < items.length; k += 1) {
    const item = items[k];
    if (item.kind !== 'ad') continue;
    const n = /^ad-(\d+)$/.exec(item.id);
    check(`${label}: ad id is positional ad-k`, n !== null, item.id);
    if (n) {
      check(`${label}: ad numbers increase`, Number(n[1]) > lastAd, `${item.id} after ad-${lastAd}`);
      lastAd = Number(n[1]);
    }
    if (k > 0) check(`${label}: ads never back to back`, items[k - 1].kind !== 'ad', `at ${k}`);
  }
  const last = items.length - 1;
  if (last >= 0 && items[last].kind === 'ad') {
    check(`${label}: no trailing ad in the tail`, last <= lockedLast, `ad at ${last}, locked to ${lockedLast}`);
  }
}

/**
 * Chip and return invariants. Structural ones apply to every item; the ones that
 * depend on `ctx` apply from `ctxFrom` (the tail chipped with this ctx).
 * Items from `fallbackFrom` on must carry no chip and no return.
 */
export function checkChips(
  label: string,
  items: readonly DeckItem[],
  ctx: RankContextInput,
  ctxFrom: number,
  fallbackFrom: number | null = null
): void {
  let prevMargin = false;
  const returnIdx: number[] = [];
  for (let k = 0; k < items.length; k += 1) {
    const item = items[k];
    if (item.kind !== 'venue') continue;
    const v = item.venue;
    const f = featuresOf(v);
    const chip = item.chip ?? null;
    const reason = item.returnReason ?? null;
    if (reason) returnIdx.push(k);
    if (fallbackFrom !== null && k >= fallbackFrom) {
      check(`${label}: fallback tail has no chips`, chip === null, `${v.id} ${chip?.kind}`);
      check(`${label}: fallback tail has no returns`, reason === null, v.id);
    }
    if (chip) {
      check(
        `${label}: chip has one line of text, a label and an icon`,
        chip.text.length > 0 && !chip.text.includes('\n') && chip.a11yLabel.length > 0 && chip.icon.length > 0,
        JSON.stringify(chip)
      );
      if (chip.kind === 'featured') {
        check(`${label}: Featured only on Creator venues`, f.creator, v.id);
        check(`${label}: Featured never on a returning card`, reason === null, v.id);
        check(`${label}: Featured label says paid placement`, /paid/i.test(chip.a11yLabel), chip.a11yLabel);
      }
      if (chip.kind === 'return') {
        check(`${label}: return chip only on returning cards`, reason !== null, v.id);
        if (reason) check(`${label}: return chip copy`, returnTextProblem(reason, chip.text) === null, `${reason}: ${chip.text}`);
      }
      if (chip.kind === 'taste') check(`${label}: no taste chip on adult or LGBTQ+ venues`, !f.sensitive, v.id);
      if (chip.kind === 'nextStop') {
        check(`${label}: next-stop chip copy`, /^Next stop · \d+ min (walk|drive)$/.test(chip.text), chip.text);
      }
    }
    if (reason) check(`${label}: a returning card always shows its return chip`, chip?.kind === 'return', `${v.id} ${chip?.kind}`);
    const margin = chip !== null && MARGIN_KINDS.has(chip.kind);
    check(`${label}: margin chips at most on every 2nd card`, !(margin && prevMargin), `${v.id} at ${k}`);
    prevMargin = margin;

    if (k < ctxFrom || (fallbackFrom !== null && k >= fallbackFrom)) continue;
    if (reason) {
      const problem = returnProblem(lookup(ctx.history, v), reason, v, ctx);
      check(`${label}: every return is an eligible second chance`, problem === null, `${v.id} ${reason}: ${problem}`);
    }
    const squad = ctx.squad;
    const n = squad?.memberCount ?? 0;
    const k2 = (squad?.likes[v.id] ?? []).filter((u) => u !== ctx.uid).length;
    const squadEarned = ctx.mode === 'squad' && n >= 2 && k2 >= 1 && k2 === n - 1;
    if (chip?.kind === 'squad') {
      check(`${label}: squad chip only when everyone else is in`, squadEarned, `${v.id} n=${n} k=${k2}`);
      check(`${label}: squad chip copy`, chip.text === SQUAD_CHIP_TEXT, chip.text);
    }
    if (squadEarned) check(`${label}: earned squad chip always shows`, chip?.kind === 'featured' || chip?.kind === 'squad', `${v.id} ${chip?.kind}`);
    const likers = ctx.sharesLikes ? ctx.friendLikers[v.id] ?? [] : [];
    if (chip?.kind === 'friends') {
      check(`${label}: friends chip only when sharing and liked`, likers.length > 0, v.id);
      for (const l of likers) {
        // Two friends can share a first name; the name is fine when an opted-in liker carries it.
        const namedByOptIn = likers.some((o) => o.nameInChips && o.firstName === l.firstName);
        if (!l.nameInChips && !namedByOptIn) check(`${label}: friends chip never names an un-opted friend`, !chip.text.includes(l.firstName), chip.text);
      }
    }
    if (likers.length > 0) {
      check(
        `${label}: earned friends chip always shows`,
        chip !== null && ['featured', 'return', 'squad', 'friends'].includes(chip.kind),
        `${v.id} ${chip?.kind}`
      );
    }
    if (chip?.kind === 'popular') {
      const trending = ctx.popularity?.trending ?? [];
      check(`${label}: Popular only for trending venues`, trending.includes(v.placeId) || trending.includes(v.id), v.id);
    }
    if (chip?.kind === 'moment' && !ctx.ownFix) check(`${label}: no km in the Moment chip without an own fix`, !/km/.test(chip.text), chip.text);
  }
  if (ctx.mode === 'squad') check(`${label}: squad decks have no returns`, returnIdx.length === 0 || returnIdx.every((k) => k < ctxFrom));
}

/** At most maxPerNight returns tonight (returnsTonight ∪ returning items), at least minGap apart. */
export function checkReturnCap(label: string, items: readonly DeckItem[], ctx: RankContextInput): void {
  const positions: number[] = [];
  const ids = new Set(ctx.returnsTonight);
  items.forEach((item, k) => {
    if (item.kind === 'venue' && item.returnReason) {
      positions.push(k);
      ids.add(item.id);
    }
  });
  check(`${label}: at most ${ctx.config.returns.maxPerNight} returns tonight`, ids.size <= ctx.config.returns.maxPerNight, `${ids.size}`);
  for (let i = 1; i < positions.length; i += 1) {
    check(`${label}: returns at least ${ctx.config.returns.minGap} apart`, positions[i] - positions[i - 1] >= ctx.config.returns.minGap, `${positions[i - 1]} → ${positions[i]}`);
  }
}

/** The 0c fallback order keys: nearby (25 km of centres[0]) first, then image first. */
export function checkFallbackOrder(label: string, venues: readonly VenueWithId[], ctx: RankContextInput): void {
  const origin = ctx.centres[0] ?? null;
  const key = (v: VenueWithId) => {
    const km = venueDistanceKm(v, origin);
    return (km !== null && km <= 25 ? 0 : 2) + (hasImage(v) ? 0 : 1);
  };
  for (let i = 1; i < venues.length; i += 1) {
    if (!check(`${label}: fallback order (nearby, then images first)`, key(venues[i - 1]) <= key(venues[i]), `${venues[i - 1].id} before ${venues[i].id}`)) break;
  }
}
