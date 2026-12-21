// Venue → VenueFeatures, derived once per venue per build. PURE. Owner: A (ENGINE).

import { VENUE_CATEGORIES } from '../types';
import type { OperatingHours, TrustedStubData, VenueWithId } from '../types';
import { hasImage, isCreatorVenue } from '../utils/deckOrder';
import { toMs } from './records';
import type { LatLng, VenueFeatures } from './types';
import { ADULT_CATEGORY } from './vocab';

const CANONICAL = new Set<string>(VENUE_CATEGORIES);
const HHMM = /^\d{1,2}:\d{2}$/;

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

function inRange(value: unknown, lo: number, hi: number): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= lo && value <= hi
    ? value
    : null;
}

function coordsOf(lat: unknown, lng: unknown): LatLng | null {
  const latitude = inRange(lat, -90, 90);
  const longitude = inRange(lng, -180, 180);
  if (latitude === null || longitude === null || (latitude === 0 && longitude === 0)) return null;
  return { latitude, longitude };
}

/** The hours object when at least one day is parseable (blank NO_HOURS → null). */
function usableHours(hours: OperatingHours | null | undefined): OperatingHours | null {
  if (!hours || typeof hours !== 'object') return null;
  const known = Object.values(hours).some(
    (day) =>
      !!day &&
      (day.closed === true || (HHMM.test(text(day.open)) && HHMM.test(text(day.close))))
  );
  return known ? hours : null;
}

function categoriesOf(venue: VenueWithId): string[] {
  const out: string[] = [];
  const raw = [venue.category, ...(Array.isArray(venue.categories) ? venue.categories : [])];
  for (const value of raw) {
    const cat = text(value).toLowerCase();
    if (CANONICAL.has(cat) && !out.includes(cat)) out.push(cat);
    if (out.length === 3) break;
  }
  return out;
}

/**
 * Stable keys for a venue's images (URL without query string), deduped, at most 6,
 * in display order. Stored on swipe records as the new-photos baseline.
 */
export function imageKeysOf(venue: VenueWithId): string[] {
  const keys: string[] = [];
  for (const url of Array.isArray(venue.images) ? venue.images : []) {
    const key = text(url).split('?')[0];
    if (key && !keys.includes(key)) keys.push(key);
    if (keys.length === 6) break;
  }
  return keys;
}

/**
 * Trusted, normalised features. Rating/fsqPopularity/priceTier/FSQ hours for a
 * Creator venue come ONLY from venue.trusted (its stub); a stub's rating counts
 * only with ratingSource. Never reads dateOfBirth, gender or dietary fields.
 */
export function featuresOf(venue: VenueWithId): VenueFeatures {
  const creator = isCreatorVenue(venue);
  const trusted = creator ? venue.trusted : undefined;
  // A stub IS the Foursquare record; a Creator venue's FSQ data lives on its stub twin.
  const fsq: TrustedStubData | VenueWithId = creator ? trusted ?? {} : venue;
  const cats = categoriesOf(venue);
  const genres: string[] = [];
  for (const g of Array.isArray(venue.musicGenres) ? venue.musicGenres : []) {
    const genre = text(g).toLowerCase();
    if (genre && !genres.includes(genre)) genres.push(genre);
  }
  const lgbtq = creator
    ? typeof venue.lgbtqFriendly === 'boolean'
      ? venue.lgbtqFriendly
      : trusted?.lgbtqFriendly === true
    : venue.lgbtqFriendly === true;
  const adult = cats.includes(ADULT_CATEGORY);
  const image = hasImage(venue);
  const fsqHours = usableHours(fsq.hours);
  const hours = creator ? usableHours(venue.hours) ?? fsqHours : fsqHours;
  const social = venue.socialLinks;
  const hasLinks = [venue.phone, venue.website, social?.instagram, social?.facebook, social?.tiktok]
    .some((link) => text(link) !== '');
  const hasCopy = text(venue.description) !== '' || text(venue.tagline) !== '';
  const placeId = text(venue.placeId);

  return {
    id: venue.id,
    placeId: placeId || null,
    cats,
    primaryCat: cats[0] ?? null,
    genres,
    creator,
    lgbtq,
    adult,
    sensitive: adult || lgbtq,
    hasImage: image,
    imgKeys: imageKeysOf(venue),
    coords:
      coordsOf(venue.latitude, venue.longitude) ??
      (trusted ? coordsOf(trusted.latitude, trusted.longitude) : null),
    hours,
    rating: fsq.ratingSource ? inRange(fsq.rating, 0, 5) : null,
    fsqPopularity: inRange(fsq.fsqPopularity, 0, 1),
    priceTier: inRange(fsq.priceTier, 1, 4),
    fsqHours: fsqHours !== null,
    publishedAtMs: toMs(venue.publishedAt),
    completeness:
      (image ? 0.4 : 0) + (hasCopy ? 0.2 : 0) + (hours ? 0.2 : 0) + (hasLinks ? 0.2 : 0),
  };
}

/** LGBTQ+ or adult venue: a like there is never shared with friends. A venue that can't be read counts as one. */
export function isSensitiveVenue(venue: VenueWithId): boolean {
  try {
    return featuresOf(venue).sensitive;
  } catch {
    return true;
  }
}
