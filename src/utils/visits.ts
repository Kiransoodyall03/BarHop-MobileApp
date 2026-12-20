// Visit rules (MEMORY_MAP_WRAPPED_PLAN.md, step 3 and settled question a).
// Pure: no I/O, so deck-sim tests it and the background tasks reuse it.
import { haversineKm } from './geo';

export const DWELL_MS = 15 * 60 * 1000;
export const VISIT_RADIUS_M = 50;
export const FENCE_RADIUS_M = 150;
export const VISIT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const NEAR_TIMEOUT_MS = 2 * 60 * 60 * 1000;
export const MIN_RING_M = 300;

export interface Point {
  latitude: number;
  longitude: number;
}

export interface VisitVenue extends Point {
  venueKey: string;
  name: string;
  // false for hidden and sensitive venues: no fence and no automatic visit.
  auto: boolean;
  sensitive: boolean;
}

export interface Fix extends Point {
  accuracy: number | null;
  at: number; // ms since epoch
}

export interface DwellCandidate extends Point {
  venueKey: string;
  firstAt: number;
  lastAt: number;
}

export interface DwellState {
  candidate: DwellCandidate | null;
}

export const metersBetween = (a: Point, b: Point): number => haversineKm(a, b) * 1000;

const isAccurate = (fix: Fix) => fix.accuracy != null && fix.accuracy <= VISIT_RADIUS_M;

// True once a visit is at least 15 min old and the user is within 50 m of it.
export function isVisitVerified(arrivedAt: number, now: number, distanceM: number): boolean {
  return now - arrivedAt >= DWELL_MS && distanceM <= VISIT_RADIUS_M;
}

// Venues within `m` metres of the fix, nearest first.
export function venuesWithin<V extends Point>(fix: Point, venues: V[], m: number): V[] {
  return venues
    .map((v) => ({ v, d: metersBetween(fix, v) }))
    .filter((x) => x.d <= m)
    .sort((a, b) => a.d - b.d)
    .map((x) => x.v);
}

// What the map's button offers, from tonight's visits on the device.
export type FabState = { kind: 'checkin' } | { kind: 'countdown'; minutes: number } | { kind: 'camera' };

export function fabState(visits: { source: 'dwell' | 'checkin'; arrivedAt: number }[], now: number): FabState {
  if (visits.length === 0) return { kind: 'checkin' };
  const newest = Math.max(...visits.filter((v) => v.source === 'checkin').map((v) => v.arrivedAt));
  const left = newest + DWELL_MS - now;
  return left > 0 ? { kind: 'countdown', minutes: Math.ceil(left / 60_000) } : { kind: 'camera' };
}

// Feeds one fix into the dwell detector. `venues` must be the auto venues only,
// so a neighbour's fence can never produce a visit at a sensitive or hidden bar.
// `due` is set once two accurate fixes 15+ min apart sit within 50 m of one venue.
export function nextDwell(
  state: DwellState,
  fix: Fix,
  venues: VisitVenue[],
): { state: DwellState; due: DwellCandidate | null } {
  if (!isAccurate(fix)) return { state, due: null };
  const cand = state.candidate;
  // Staying within 50 m of the candidate keeps it, even if a bar 20 m away is closer.
  // A gap of over 2 h means the stay ended unseen, so it never joins up with a later one.
  if (cand && fix.at - cand.lastAt <= NEAR_TIMEOUT_MS && metersBetween(fix, cand) <= VISIT_RADIUS_M) {
    const next = { ...cand, lastAt: fix.at };
    return { state: { candidate: next }, due: next.lastAt - next.firstAt >= DWELL_MS ? next : null };
  }
  const [nearest] = venuesWithin(fix, venues, VISIT_RADIUS_M);
  return {
    state: {
      candidate: nearest
        ? { venueKey: nearest.venueKey, latitude: nearest.latitude, longitude: nearest.longitude, firstAt: fix.at, lastAt: fix.at }
        : null,
    },
    due: null,
  };
}

// Background updates stop after two accurate fixes in a row clear of every auto
// venue's fence (one alone may come from the car park before you walk in), or
// when nothing has been near a bar for 2 h (someone living next to one).
// `clear` is what to pass as prevClear with the next fix.
export function shouldStopUpdates(
  fix: Fix,
  venues: VisitVenue[],
  lastNearAt: number,
  prevClear: boolean,
): { stop: boolean; clear: boolean } {
  if (fix.at - lastNearAt > NEAR_TIMEOUT_MS) return { stop: true, clear: false };
  if (!isAccurate(fix)) return { stop: false, clear: prevClear };
  const clear = venuesWithin(fix, venues, FENCE_RADIUS_M).length === 0;
  return { stop: clear && prevClear, clear };
}

export function needsRecentre(centre: Point, ringM: number, fix: Point): boolean {
  return metersBetween(centre, fix) > ringM;
}

// Ring radius for a fence set: reaches the farthest fenced venue, at least 300 m.
export function ringRadiusFor(centre: Point, fenced: Point[]): number {
  return Math.max(MIN_RING_M, ...fenced.map((v) => Math.ceil(metersBetween(centre, v))));
}
