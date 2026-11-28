// The kill-switch FALLBACK deck order, plus the small venue helpers the Night
// Engine (src/deck) shares with it.
//
// The engine ranks the live deck. This comparator runs only when the engine is
// switched off (deckConfig.enabled:false) or has thrown this app session, so it
// stays simple, deterministic and impossible for an owner to game.
//
// Deck MEMBERSHIP is decided upstream (districtService resolves which areas a
// user sees; applyProFilters narrows by genre/dress/cover/dietary). By the time
// venues reach this file the question is only "in what order", which keeps the
// two concerns independently testable and stops an ordering tweak from
// silently emptying somebody's deck.

import { haversineKm } from './geo';
import type { VenueWithId } from '../types';

/** Any point with coordinates: a stored location, a reach centre, a fix. */
type Origin = { latitude: number; longitude: number };

/** Venues carrying at least one image lead the stack; the rest sink below. */
export function hasImage(venue: VenueWithId): boolean {
  return (venue.images ?? []).some((url) => typeof url === 'string' && url.length > 0);
}

/**
 * Owner-created venues — the ones a Creator built in the webapp.
 *
 * Keyed on `autoCreated` rather than a truthy `ownerId`: inflateStub writes
 * `ownerId: ''`, so the flag is the field that actually distinguishes them, and
 * it is the same flag VenueCard uses to draw the "Unclaimed" chip.
 */
export function isCreatorVenue(venue: VenueWithId): boolean {
  return venue.autoCreated !== true;
}

/**
 * Distance from `origin` in km, or null when the venue has no REAL coordinates.
 *
 * Deliberately not resolveVenueCoords: that helper invents deterministic dummy
 * coordinates around the Johannesburg CBD so maps and routing have something to
 * draw. Sorting on a fabricated position would look like proximity ranking
 * while actually being a hash, so an unlocatable venue reports null here and is
 * ranked last within its group instead.
 */
export function venueDistanceKm(
  venue: VenueWithId,
  origin: Origin | null | undefined
): number | null {
  if (!origin) return null;
  if (typeof venue.latitude !== 'number' || typeof venue.longitude !== 'number') return null;
  return haversineKm(origin, { latitude: venue.latitude, longitude: venue.longitude });
}

/**
 * "Out tonight" range. Venues inside it are all treated as equally reachable
 * and ranked purely on merit; anything beyond falls into a second block.
 *
 * A BUCKET, not a sort key, and that distinction is the whole point. Sorting on
 * raw distance would put a mediocre bar 400 m away above an excellent one 3 km
 * away, which is not how anyone picks a night out. Published venues are fetched
 * for the WHOLE country, so without the bucket a venue in Cape Town could lead
 * the deck for a user standing in Johannesburg.
 */
const NEARBY_RADIUS_KM = 25;

/**
 * Deck order, strongest card first:
 *
 *   1. Nearby before far      — the "show me places near me" step, as a single
 *                               NEARBY_RADIUS_KM bucket rather than a fine
 *                               distance sort (see the constant above). It comes
 *                               first so a photo never pulls a far venue ahead
 *                               of a near one.
 *   2. Has an image           — a card that is nothing but a 🍸 fallback is the
 *                               weakest thing to lead with, so imageless venues
 *                               go to the BOTTOM of their block rather than being
 *                               dropped (they are still real places).
 *   3. Distance, near to far  — a tiebreak within the block, not the ranking.
 *   4. Name                   — a stable final tiebreak (locale fixed to 'en' so
 *                               every phone agrees), so the same venues never
 *                               shuffle between two loads of one deck.
 *
 * There is no rating key: owners can write `rating` on their own venue doc, so
 * it cannot order a fallback deck.
 *
 * `origin` is null when there is no reach centre, and then steps 1 and 3
 * collapse. A venue with no stored coordinates is treated as far: unknown, not
 * bad.
 */
export function orderDeckVenues(
  venues: readonly VenueWithId[],
  origin: Origin | null | undefined
): VenueWithId[] {
  const ranked = venues.map((venue) => {
    const km = venueDistanceKm(venue, origin);
    return {
      venue,
      image: hasImage(venue) ? 0 : 1,
      nearby: km !== null && km <= NEARBY_RADIUS_KM ? 0 : 1,
      km,
    };
  });

  ranked.sort((a, b) => {
    if (a.nearby !== b.nearby) return a.nearby - b.nearby;
    if (a.image !== b.image) return a.image - b.image;

    if (a.km !== b.km) {
      if (a.km === null) return 1;
      if (b.km === null) return -1;
      return a.km - b.km;
    }

    return a.venue.name.localeCompare(b.venue.name, 'en');
  });

  return ranked.map((entry) => entry.venue);
}
