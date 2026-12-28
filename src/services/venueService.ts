import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
import { db } from '../firebase/config';
import {
  dropInvalid,
  fetchAllDistricts,
  fetchStubsForDistricts,
  isStubVenueId,
  isValidHours,
  lookupStubs,
  NO_HOURS,
  stubVenueId,
} from './districtService';
import { REACH_KM } from '../deck/config';
import { computeReach } from '../deck/reach';
import type { Reach, ReachInput } from '../deck/types';
import { haversineKm } from '../utils/geo';
import type { TrustedStubData, Venue, VenueWithId } from '../types';

// Dev sample venues (src/dev/sampleVenues.ts) are seeded with this placeId
// prefix. They can end up in the production `venues` collection if seeded from
// a dev build pointed at prod, so they're filtered out here — the single read
// path for both solo and squad decks — as a permanent safeguard. Real
// Foursquare / owner place IDs never carry this prefix.
const SAMPLE_VENUE_PREFIX = 'sample-';

const PUBLISHED_TTL_MS = 30 * 60 * 1000;
let publishedCache: { at: number; venues: Promise<VenueWithId[]> } | null = null;

/**
 * All venues the B2B webapp has published to the consumer app. Cached for 30
 * minutes (one collection read per window; concurrent callers share it).
 * Enrichment fields are validated (plan 1f): bad values are dropped and
 * malformed hours read as unknown. Callers must not mutate the result.
 */
export function fetchPublishedVenues(): Promise<VenueWithId[]> {
  if (publishedCache && Date.now() - publishedCache.at < PUBLISHED_TTL_MS) {
    return publishedCache.venues;
  }
  const entry = { at: Date.now(), venues: readPublishedVenues() };
  publishedCache = entry;
  entry.venues.catch(() => {
    if (publishedCache === entry) publishedCache = null;
  });
  return entry.venues;
}

async function readPublishedVenues(): Promise<VenueWithId[]> {
  const q = query(collection(db, 'venues'), where('published', '==', true));
  const snapshot = await getDocs(q);
  // Offline, getDocs answers from an empty cache instead of failing.
  if (snapshot.empty && snapshot.metadata.fromCache) throw new Error('offline: no venues loaded');
  return snapshot.docs
    .map((d) => ({ id: d.id, ...(d.data() as Venue) }))
    .filter((v) => !(v.placeId ?? '').startsWith(SAMPLE_VENUE_PREFIX))
    .map((v) => ({ ...dropInvalid(v), hours: isValidHours(v.hours) ? v.hours : NO_HOURS }));
}

type Located = VenueWithId & { latitude: number; longitude: number };

const hasCoords = (v: VenueWithId): v is Located =>
  typeof v.latitude === 'number' && typeof v.longitude === 'number';

/**
 * The deck pool for any mode (solo, Pro areas, squad): published venues within
 * REACH_KM of a reach centre, plus the stubs of reach.districtIds, merged on
 * placeId with the owner winning. A claimed stub's Foursquare data rides on the
 * owner venue as `trusted`, and lends its coordinates when the venue has none.
 * Venues still without coordinates are excluded.
 */
export async function fetchReachVenues(reach: Reach): Promise<VenueWithId[]> {
  let stubError: unknown = null;
  const [owned, stubs] = await Promise.all([
    fetchPublishedVenues(),
    // A stub failure must not take the deck down while owner venues can fill it.
    fetchStubsForDistricts(reach.districtIds).catch((error): VenueWithId[] => {
      console.warn('[venueService] district stub fetch failed:', error);
      stubError = error;
      return [];
    }),
  ]);

  const stubByPlace = new Map(stubs.map((stub) => [stub.placeId, stub]));
  const inReach = (v: Located) => reach.centres.some((c) => haversineKm(c, v) <= REACH_KM);
  const claimed = new Set(owned.map((v) => v.placeId).filter(Boolean));

  const ownedInReach = owned
    .map((venue) => withStub(venue, stubByPlace.get(venue.placeId)))
    .filter((v): v is Located => hasCoords(v) && inReach(v));
  // Nothing loaded at all: the connection screen, not "you've seen every spot".
  if (stubError && !ownedInReach.length) throw stubError;
  return [...ownedInReach, ...stubs.filter((s) => !claimed.has(s.placeId) && hasCoords(s))];
}

// A stub's lat/lng and Foursquare fields; hours only when the stub had real ones.
function withStub(venue: VenueWithId, stub: VenueWithId | undefined): VenueWithId {
  if (!stub) return venue;
  const trusted: TrustedStubData = {};
  if (stub.hours !== NO_HOURS) trusted.hours = stub.hours;
  if (stub.rating !== undefined && stub.ratingSource === 'foursquare') {
    trusted.rating = stub.rating;
    trusted.ratingSource = 'foursquare';
  }
  for (const key of ['fsqPopularity', 'priceTier', 'lgbtqFriendly', 'latitude', 'longitude'] as const) {
    if (stub[key] !== undefined) (trusted as Record<string, unknown>)[key] = stub[key];
  }
  return hasCoords(venue) || !hasCoords(stub)
    ? { ...venue, trusted }
    : { ...venue, trusted, latitude: stub.latitude, longitude: stub.longitude };
}

/** The district index plus reach.computeReach. Throws when no index, saved or live, can be read. */
export async function loadReach(input: Omit<ReachInput, 'districts'>): Promise<Reach> {
  return computeReach({ ...input, districts: await fetchAllDistricts() });
}

/** IDs of venues the user right-swiped — solo itinerary candidates. */
export async function fetchLikedVenueIds(userId: string): Promise<string[]> {
  const snapshot = await getDocs(
    query(collection(db, 'users', userId, 'swipedVenues'), where('direction', '==', 'right'))
  );
  return snapshot.docs.map((d) => d.id);
}

/**
 * Resolves venue docs by ID (parallel reads), dropping unpublished/deleted ones.
 *
 * Auto-created stub IDs are split out first: they have no venues/{id} document,
 * so a getDoc would always miss and a right-swiped stub would silently vanish
 * on its way into an itinerary. Those resolve from the local stub directory
 * instead (see districtService.lookupStubs).
 */
export async function fetchVenuesByIds(ids: string[]): Promise<VenueWithId[]> {
  const realIds = ids.filter((id) => !isStubVenueId(id));

  const [snapshots, stubs] = await Promise.all([
    Promise.all(realIds.map((id) => getDoc(doc(db, 'venues', id)))),
    lookupStubs(ids),
  ]);

  const owned = snapshots
    .filter((snap) => snap.exists() && (snap.data() as Venue).published)
    .map((snap) => ({ id: snap.id, ...(snap.data() as Venue) }));

  return [...owned, ...stubs];
}

/**
 * Venues someone else pointed at (squad chat, matches), keyed by the id asked
 * for. null = not on BarHop anymore. Unlike fetchVenuesByIds this also finds
 * stubs this phone was never dealt (from the squad's districts), and follows a
 * stub to the venue its owner has since claimed. Throws when offline.
 */
export async function fetchLinkedVenues(
  ids: string[],
  districtIds: string[]
): Promise<Record<string, VenueWithId | null>> {
  const [owned, stubs] = await Promise.all([
    fetchPublishedVenues(),
    ids.some(isStubVenueId) ? fetchStubsForDistricts(districtIds) : [],
  ]);
  const found = await Promise.all(
    ids.map(
      async (id) =>
        owned.find((v) => v.id === id || (v.placeId && stubVenueId(v.placeId) === id)) ??
        stubs.find((v) => v.id === id) ??
        // Published since the list was cached, or a stub remembered on this phone.
        fetchVenuesByIds([id]).then(
          ([venue]) => venue ?? null,
          (error) => {
            if (error?.code === 'unavailable') throw error;
            return null; // the rules refuse deleted and unpublished venues
          }
        )
    )
  );
  return Object.fromEntries(ids.map((id, i) => [id, found[i]]));
}
