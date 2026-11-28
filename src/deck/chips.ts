// One reason chip per card, stored on the deck item. Featured, return, squad and
// friends always show when earned, in that order; next stop, moment, popular,
// taste and new show only by margin, at most on every chipEvery-th card.
// PURE. Owner: A (ENGINE).

import { friendCount, isNewlyPublished, isTrending, squadVotes } from './factors';
import type { Ranked } from './score';
import type { ChipKind, FriendLiker, RankContext, ReasonChip } from './types';
import { CATEGORY_PLURALS } from './vocab';

const MARGIN_KINDS: ReadonlySet<ChipKind> = new Set(['nextStop', 'moment', 'popular', 'taste', 'new']);

export const isMarginChip = (chip: ReasonChip | null | undefined): boolean =>
  !!chip && MARGIN_KINDS.has(chip.kind);

const chip = (kind: ChipKind, text: string, icon: string, a11yLabel = text): ReasonChip => ({
  kind,
  text,
  a11yLabel,
  icon,
});

/** First names of likers who acknowledged the naming notice. */
const namedLikers = (likers: readonly FriendLiker[]): string[] =>
  likers.filter((l) => l.nameInChips && l.firstName.trim()).map((l) => l.firstName.trim());

/** "2am", "11:30pm", "midnight" from minutes after the night's noon. */
function clockText(closesAtMin: number): string {
  const abs = (((closesAtMin + 720) % 1440) + 1440) % 1440;
  if (abs === 0) return 'midnight';
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''}${h < 12 ? 'am' : 'pm'}`;
}

function alwaysChip(r: Ranked, ctx: RankContext): ReasonChip | null {
  const { card } = r;
  const id = card.features.id;
  if (card.featured) return chip('featured', 'Featured', 'star', 'Featured, paid placement');
  if (card.returnReason === 'new-photos') return chip('return', 'Back with new photos', 'images-outline');
  if (card.returnReason === 'creator-look' || card.returnReason === 'aged') {
    return chip('return', 'Take another look', 'refresh-outline');
  }
  const likers = ctx.sharesLikes ? ctx.friendLikers[id] ?? [] : [];
  if (card.returnReason === 'friend-liked') {
    // Generic: the pass baseline is a count, so a named liker may have liked it before the pass.
    return chip('return', 'A friend liked it since', 'people-outline');
  }
  const { k, n } = squadVotes(ctx, id);
  if (n >= 2 && k >= 1 && k === n - 1) {
    return chip(
      'squad',
      'Everyone else is in · your call',
      'people-circle-outline',
      'Everyone else in your squad liked this, your call'
    );
  }
  const count = friendCount(ctx, id);
  if (count > 0) {
    const name = namedLikers(likers)[0];
    const others = count - 1;
    const text = name
      ? others > 0
        ? `${name} + ${others} friend${others === 1 ? '' : 's'} liked this`
        : `${name} liked this`
      : count === 1
        ? 'A friend liked this'
        : `${count} friends liked this`;
    return chip('friends', text, 'heart-circle-outline');
  }
  return null;
}

function marginChip(r: Ranked, ctx: RankContext): ReasonChip | null {
  const { card, window } = r;
  const f = card.features;
  if (card.nextStop) {
    const { minutes, mode } = card.nextStop;
    const unit = mode === 'walk' ? 'walk' : 'drive';
    return chip(
      'nextStop',
      `Next stop · ${minutes} min ${unit}`,
      mode === 'walk' ? 'walk-outline' : 'car-outline',
      `Next stop, ${minutes} minute ${unit}`
    );
  }
  if (
    window.state === 'open' &&
    window.closesAtMin !== null &&
    (window.minutesToClose ?? 0) >= 90 &&
    card.factors.M >= 0.75
  ) {
    const until = `Open till ${clockText(window.closesAtMin)}`;
    if (ctx.ownFix && r.km !== null) {
      const km = r.km < 10 ? r.km.toFixed(1) : String(Math.round(r.km));
      return chip('moment', `${until} · ${km} km`, 'time-outline', `${until}, ${km} kilometres away`);
    }
    return chip('moment', until, 'time-outline');
  }
  if (isTrending(f, ctx.popularity)) return chip('popular', 'Popular tonight', 'flame-outline');
  const plural = r.tasteCat ? CATEGORY_PLURALS[r.tasteCat] : undefined;
  // Squad T is blended toward the squad's likes, so it is not the member's own taste.
  if (ctx.mode !== 'squad' && !f.sensitive && plural && card.factors.T >= 0.7 && r.tasteEvidence >= 2) {
    return chip('taste', `Because you like ${plural}`, 'heart-outline');
  }
  if (isNewlyPublished(f, ctx.now)) return chip('new', 'New on BarHop', 'sparkles-outline');
  return null;
}

/**
 * Sets card.chip on each slated card, in deck order. `sinceMargin` = venue cards since
 * the prefix's last margin chip (Infinity when none), so the cadence continues.
 */
export function assignChips(slated: readonly Ranked[], sinceMargin: number, ctx: RankContext): void {
  let since = sinceMargin;
  for (const r of slated) {
    const earned =
      alwaysChip(r, ctx) ?? (since >= ctx.config.chipEvery ? marginChip(r, ctx) : null);
    r.card.chip = earned;
    since = isMarginChip(earned) ? 1 : since + 1;
  }
}
