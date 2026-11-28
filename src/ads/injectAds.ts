// PURE (no adsModule import): deck-sim compiles this file in Node. The caller
// passes `enabled = adsSupported && showAds`.
import type { DeckItem } from '../types';

/**
 * Venue cards between native ad slots.
 *
 * Sized against the free session budget, not chosen in isolation: a free user
 * gets 45–55 swipes before the rewarded-video wall, so this puts roughly three
 * native cards in a full session. Widening it much past this and most sessions
 * would end having shown no native ad at all, which hands the entire ad surface
 * to the rewarded video.
 */
export const SWIPES_BETWEEN_ADS = 15;

/**
 * Interleaves native ad slots into the re-ranked tail of a deck for free-tier
 * users: one ad after every `gap` venues — never first, never consecutive, and
 * never trailing after the last venue of the tail (a locked ad in the prefix
 * may still end the list). Returns `[...prefix, ...tail with ads]`; the prefix
 * is untouched, so the cards on screen never move.
 *
 * The cadence continues from the venues counted since the prefix's last ad, and
 * ids are positional (`ad-k`, k continuing from the prefix's highest), so a
 * re-rank that keeps the prefix keeps every ad id and nothing remounts.
 */
export function placeAds(
  prefix: readonly DeckItem[],
  tailVenues: readonly DeckItem[],
  enabled: boolean,
  gap = SWIPES_BETWEEN_ADS
): DeckItem[] {
  const tail = tailVenues.filter((item) => item.kind === 'venue');
  if (!enabled || gap < 1) return [...prefix, ...tail];

  let sinceAd = 0;
  let adNumber = 0;
  for (const item of prefix) {
    if (item.kind === 'venue') {
      sinceAd += 1;
      continue;
    }
    sinceAd = 0;
    const match = /^ad-(\d+)$/.exec(item.id);
    if (match) adNumber = Math.max(adNumber, Number(match[1]));
  }

  const out: DeckItem[] = [...prefix];
  for (const venue of tail) {
    // Placed BEFORE the next venue, so an ad is never first, never trailing, never doubled.
    if (sinceAd >= gap) {
      adNumber += 1;
      out.push({ kind: 'ad', id: `ad-${adNumber}` });
      sinceAd = 0;
    }
    out.push(venue);
    sinceAd += 1;
  }
  return out;
}
