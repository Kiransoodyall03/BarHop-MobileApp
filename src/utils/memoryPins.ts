// What the memory map draws. Pure, so deck-sim tests it.
import { metersBetween, type Point } from './visits';
import { toDate } from './timestamps';
import type { FirestoreTimestamp } from '../types';

interface PinPhoto {
  id: string;
  venueKey: string;
  nightKey: string;
  createdAt: FirestoreTimestamp | null; // null while it is still being saved: that counts as newest
}
interface PinVenue extends Point {
  venueKey: string;
  auto: boolean;
}

export interface VenuePin<V, M> {
  venue: V;
  /** Newest first. */
  photos: M[];
  /** How many are from tonight. More than none = the venue is lit. */
  tonight: number;
}

const at = (m: Pick<PinPhoto, 'createdAt'>) => toDate(m.createdAt)?.getTime() ?? Infinity;
export const newestFirst = (a: Pick<PinPhoto, 'createdAt'>, b: Pick<PinPhoto, 'createdAt'>) => at(b) - at(a) || 0;

/** One pin per listed venue with photos, busiest tonight first. An unlisted venue gets none. */
export function venuePins<V extends PinVenue, M extends PinPhoto>(photos: M[], venues: V[], tonightKey: string): VenuePin<V, M>[] {
  // By id: the same photo can arrive through more than one list (public and linked, say).
  const byVenue = new Map<string, Map<string, M>>();
  for (const m of photos) {
    const here = byVenue.get(m.venueKey) ?? new Map<string, M>();
    byVenue.set(m.venueKey, here.set(m.id, m));
  }
  return venues
    .flatMap((venue) => {
      const here = byVenue.get(venue.venueKey);
      if (!here) return [];
      const sorted = [...here.values()].sort(newestFirst);
      return [{ venue, photos: sorted, tonight: sorted.filter((m) => m.nightKey === tonightKey).length }];
    })
    .sort((a, b) => b.tonight - a.tonight);
}

/** Venues still waiting for a photo, nearest first. Hidden and sensitive ones are never pointed out. */
export function unlitVenues<V extends PinVenue>(venues: V[], pins: { venue: V }[], near: Point, max: number): V[] {
  const pinned = new Set(pins.map((p) => p.venue.venueKey));
  return venues
    .filter((v) => v.auto && !pinned.has(v.venueKey))
    .map((v) => ({ v, d: metersBetween(near, v) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, max)
    .map((x) => x.v);
}
