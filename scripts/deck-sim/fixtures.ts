// deck-sim fixtures: a seeded Johannesburg world (about 1,200 district stubs and
// 150 Creator venues: 10 LGBTQ+, 10 without coordinates, 25 in Cape Town),
// v1-shaped swipe records (300 left swipes older than 60 days), malformed
// enrichment fields, the pool builder that stands in for venueService, the
// rank context builder, and a throwing engine for SessionInit.engine.

import type {
  DeckItem,
  FirestoreTimestamp,
  OperatingHours,
  SwipeRecord,
  VenueWithId,
} from '../../src/types';
import { VENUE_CATEGORIES } from '../../src/types';
import { haversineKm } from '../../src/utils/geo';
import { buildDeck, rerankTail } from '../../src/deck/engine';
import { DEFAULT_DECK_CONFIG, REACH_KM } from '../../src/deck/config';
import { historyFrom, normalizeSwipeRecord } from '../../src/deck/records';
import { emptyTaste } from '../../src/deck/taste';
import type {
  DeckState,
  LatLng,
  RankContext,
  RankContextInput,
  ReachCentre,
  RerankResult,
  SessionInit,
  SwipeHistory,
} from '../../src/deck/types';
import { DAY_MS, makeRng, type Rng } from './harness';

// ── Places ──────────────────────────────────────────────────────────────────

export interface District {
  id: string;
  name: string;
  center: LatLng;
  radiusM: number;
}

/** The 11 seeded JHB districts (approximate centres). */
export const JHB_DISTRICTS: readonly District[] = [
  { id: 'sandton', name: 'Sandton', center: { latitude: -26.1076, longitude: 28.0567 }, radiusM: 3000 },
  { id: 'rosebank', name: 'Rosebank', center: { latitude: -26.1452, longitude: 28.0436 }, radiusM: 2000 },
  { id: 'melville', name: 'Melville', center: { latitude: -26.1766, longitude: 28.008 }, radiusM: 1500 },
  { id: 'maboneng', name: 'Maboneng', center: { latitude: -26.2045, longitude: 28.0592 }, radiusM: 1200 },
  { id: 'braamfontein', name: 'Braamfontein', center: { latitude: -26.1929, longitude: 28.0305 }, radiusM: 1500 },
  { id: 'parkhurst', name: 'Parkhurst', center: { latitude: -26.138, longitude: 28.018 }, radiusM: 1200 },
  { id: 'fourways', name: 'Fourways', center: { latitude: -26.015, longitude: 28.011 }, radiusM: 3000 },
  { id: 'greenside', name: 'Greenside', center: { latitude: -26.146, longitude: 28.012 }, radiusM: 1200 },
  { id: 'soweto', name: 'Soweto', center: { latitude: -26.2386, longitude: 27.9086 }, radiusM: 4000 },
  { id: 'linden', name: 'Linden', center: { latitude: -26.136, longitude: 27.992 }, radiusM: 1500 },
  { id: 'midrand', name: 'Midrand', center: { latitude: -25.999, longitude: 28.126 }, radiusM: 3500 },
];

export const CAPE_TOWN: LatLng = { latitude: -33.9249, longitude: 18.4241 };
export const ROSEBANK: LatLng = JHB_DISTRICTS[1].center;

/** A point `km` from `from` on `bearingDeg` (flat-earth; fine at city scale). */
export function offsetKm(from: LatLng, km: number, bearingDeg: number): LatLng {
  const b = (bearingDeg * Math.PI) / 180;
  return {
    latitude: from.latitude + (km / 111.32) * Math.cos(b),
    longitude: from.longitude + (km / (111.32 * Math.cos((from.latitude * Math.PI) / 180))) * Math.sin(b),
  };
}

function scatter(rng: Rng, from: LatLng, maxKm: number): LatLng {
  return offsetKm(from, Math.sqrt(rng()) * maxKm, rng() * 360);
}

export function fixCentre(at: LatLng): ReachCentre {
  return { latitude: at.latitude, longitude: at.longitude, kind: 'fix', districtId: null };
}

/** Real coordinates of a venue: its own, else those borrowed from its stub (trusted). */
export function coordsOf(venue: VenueWithId): LatLng | null {
  if (Number.isFinite(venue.latitude) && Number.isFinite(venue.longitude)) {
    return { latitude: venue.latitude as number, longitude: venue.longitude as number };
  }
  const t = venue.trusted;
  if (t && Number.isFinite(t.latitude) && Number.isFinite(t.longitude)) {
    return { latitude: t.latitude as number, longitude: t.longitude as number };
  }
  return null;
}

// ── Hours ───────────────────────────────────────────────────────────────────

const BLANK = { open: '', close: '', closed: false };
/** Same shape as districtService.NO_HOURS (blank times read as 'unknown'). */
export const NO_HOURS: OperatingHours = {
  monday: BLANK,
  tuesday: BLANK,
  wednesday: BLANK,
  thursday: BLANK,
  friday: BLANK,
  saturday: BLANK,
  sunday: BLANK,
};

export function dailyHours(open: string, close: string, closedDays: readonly string[] = []): OperatingHours {
  const day = (name: string) => ({ open, close, closed: closedDays.includes(name) });
  return {
    monday: day('monday'),
    tuesday: day('tuesday'),
    wednesday: day('wednesday'),
    thursday: day('thursday'),
    friday: day('friday'),
    saturday: day('saturday'),
    sunday: day('sunday'),
  };
}

function hoursFor(rng: Rng, cat: string): OperatingHours {
  if (cat === 'club') return rng.chance(0.5) ? dailyHours('21:00', '04:00', ['monday', 'tuesday', 'wednesday']) : dailyHours('20:00', '05:00');
  if (cat === 'restaurant') return dailyHours('12:00', '22:00');
  if (cat === 'live music') return dailyHours('18:00', '02:00');
  return rng.pick([dailyHours('16:00', '02:00'), dailyHours('17:00', '00:00'), dailyHours('10:00', '23:00')]);
}

// ── Venues ──────────────────────────────────────────────────────────────────

const CATEGORY_WEIGHTS: Record<string, number> = {
  bar: 18,
  club: 10,
  lounge: 9,
  pub: 10,
  'cocktail bar': 9,
  'wine bar': 6,
  rooftop: 6,
  'live music': 7,
  restaurant: 15,
  'sports bar': 7,
  'adult entertainment': 3,
};
const GENRES = ['house', 'amapiano', 'hip hop', 'jazz', 'rock', 'deep house', 'afrobeats'];

function weightedCategory(rng: Rng): string {
  const total = VENUE_CATEGORIES.reduce((sum, c) => sum + CATEGORY_WEIGHTS[c], 0);
  let roll = rng() * total;
  for (const c of VENUE_CATEGORIES) {
    roll -= CATEGORY_WEIGHTS[c];
    if (roll <= 0) return c;
  }
  return 'bar';
}

export function ts(ms: number): FirestoreTimestamp {
  return { seconds: Math.floor(ms / 1000), nanoseconds: (ms % 1000) * 1e6 };
}

/** A minimal valid venue doc; `over` wins. */
export function venue(over: Partial<VenueWithId> & { id: string; name: string }): VenueWithId {
  return {
    placeId: over.id,
    ownerId: '',
    address: '1 Main Rd',
    description: '',
    tagline: '',
    images: [],
    video: null,
    hours: NO_HOURS,
    offers: [],
    phone: '',
    website: '',
    socialLinks: { facebook: '', instagram: '', tiktok: '' },
    useCustomCard: false,
    published: true,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    verified: false,
    ...over,
  };
}

/** A hand-placed single-category stub (has a photo, so variety rules don't sink it). */
export function craftStub(
  key: string,
  cat: string,
  at: LatLng,
  extra: Partial<VenueWithId> = {}
): VenueWithId {
  return venue({
    id: `stub:craft-${key}`,
    placeId: `craft-${key}`,
    name: `Craft ${key}`,
    category: cat,
    categories: [cat],
    images: [`https://img.example/craft/${key}.jpg`],
    latitude: at.latitude,
    longitude: at.longitude,
    autoCreated: true,
    ...extra,
  });
}

export interface World {
  stubs: VenueWithId[];
  creators: VenueWithId[];
  /** Raw catalog (claimed stubs included): what venueById indexes. */
  catalog: VenueWithId[];
  byId: Map<string, VenueWithId>;
  /** placeIds a Creator venue has claimed (their stubs are merged away). */
  claimed: Set<string>;
  /** Creator venues with no coordinates of their own and no stub to borrow from. */
  unlocatable: VenueWithId[];
  capeTown: VenueWithId[];
  /** Venues with malformed enrichment fields (cast past the types on purpose). */
  malformed: VenueWithId[];
}

export function buildWorld(now: number): World {
  const rng = makeRng(20261127);
  const stubs: VenueWithId[] = [];
  for (let i = 0; i < 1200; i += 1) {
    const district = JHB_DISTRICTS[i % JHB_DISTRICTS.length];
    const at = scatter(rng, district.center, 2.5);
    const primary = weightedCategory(rng);
    const second = rng.chance(0.25) ? weightedCategory(rng) : null;
    const categories = second && second !== primary ? [primary, second] : [primary];
    const placeId = `fsq-${i}`;
    const stub = venue({
      id: `stub:${placeId}`,
      placeId,
      name: `${district.name} ${primary} ${i}`,
      category: primary,
      categories,
      images: rng.chance(0.12) ? [`https://fsq.example/p/${i}.jpg?size=800`] : [],
      hours: rng.chance(0.25) ? hoursFor(rng, primary) : NO_HOURS,
      latitude: at.latitude,
      longitude: at.longitude,
      autoCreated: true,
    });
    if (rng.chance(0.3)) Object.assign(stub, { rating: Math.round((3 + rng() * 2) * 10) / 10, ratingSource: 'foursquare' });
    if (rng.chance(0.3)) stub.fsqPopularity = Math.round(rng() * 100) / 100;
    if (rng.chance(0.4)) stub.priceTier = rng.int(1, 4);
    if (i % 150 === 7) stub.lgbtqFriendly = true;
    else if (rng.chance(0.05)) stub.lgbtqFriendly = false;
    if (rng.chance(0.05)) stub.publishedAt = ts(now - rng.int(1, 20) * DAY_MS);
    else if (rng.chance(0.2)) stub.publishedAt = ts(now - rng.int(30, 300) * DAY_MS);
    stubs.push(stub);
  }

  const claimed = new Set<string>();
  const creators: VenueWithId[] = [];
  for (let i = 0; i < 150; i += 1) {
    const cats = [weightedCategory(rng)];
    while (cats.length < 3 && rng.chance(0.4)) {
      const extra = weightedCategory(rng);
      if (!cats.includes(extra)) cats.push(extra);
    }
    const id = `cv-${i}`;
    const images =
      i % 37 === 0
        ? []
        : Array.from({ length: rng.int(1, 5) }, (_, k) => `https://img.example/${id}/${k}.jpg?w=1080&t=${k * 7}`);
    let coords: LatLng | null;
    let placeId = `own-${i}`;
    let stub: VenueWithId | null = null;
    if (i < 25) coords = scatter(rng, CAPE_TOWN, 4);
    else if (i >= 35 && i < 45) coords = null;
    else coords = scatter(rng, rng.pick(JHB_DISTRICTS).center, 2.5);
    // Creators 35-38 (no coords) and 45-80 claimed a stub: owner wins, the stub lends trusted data.
    if ((i >= 35 && i < 39) || (i >= 45 && i < 81)) {
      stub = stubs[1000 + i];
      placeId = stub.placeId;
      claimed.add(placeId);
      if (coords) coords = { latitude: stub.latitude as number, longitude: stub.longitude as number };
    }
    const v = venue({
      id,
      placeId,
      ownerId: `owner-${i}`,
      name: `Creator ${cats[0]} ${i}`,
      description: rng.chance(0.8) ? 'A proper night out.' : '',
      tagline: 'Come through',
      category: cats[0],
      categories: cats,
      images,
      hours: hoursFor(rng, cats[0]),
      phone: '+27110000000',
      website: rng.chance(0.7) ? `https://${id}.example` : '',
      socialLinks: { facebook: '', instagram: rng.chance(0.6) ? `@${id}` : '', tiktok: '' },
      subscriptionTier: rng.pick(['starter', 'pro', 'enterprise'] as const),
      musicGenres: rng.shuffle(GENRES).slice(0, rng.int(0, 2)),
      verified: true,
    });
    if (coords) {
      v.latitude = coords.latitude;
      v.longitude = coords.longitude;
    }
    if (i >= 25 && i < 35) v.lgbtqFriendly = true;
    if (i % 2 === 0) Object.assign(v, { rating: 4.9, ratingSource: 'owner' }); // owner-written: never trusted
    if (i % 10 === 0) v.publishedAt = new Date(now - rng.int(1, 20) * DAY_MS);
    else if (i % 10 !== 1) v.publishedAt = new Date(now - rng.int(30, 400) * DAY_MS);
    if (stub) {
      v.trusted = {
        ...(stub.hours !== NO_HOURS ? { hours: stub.hours } : {}),
        ...(stub.ratingSource === 'foursquare' ? { rating: stub.rating, ratingSource: 'foursquare' as const } : {}),
        ...(stub.fsqPopularity !== undefined ? { fsqPopularity: stub.fsqPopularity } : {}),
        ...(stub.priceTier !== undefined ? { priceTier: stub.priceTier } : {}),
        ...(stub.lgbtqFriendly !== undefined ? { lgbtqFriendly: stub.lgbtqFriendly } : {}),
        latitude: stub.latitude,
        longitude: stub.longitude,
      };
    }
    creators.push(v);
  }

  const malformed = buildMalformed(now);
  const catalog = [...creators, ...stubs];
  return {
    stubs,
    creators,
    catalog,
    byId: new Map(catalog.map((v) => [v.id, v])),
    claimed,
    unlocatable: creators.filter((v) => coordsOf(v) === null),
    capeTown: creators.slice(0, 25),
    malformed,
  };
}

/** Enrichment fields that slipped past validation. Every score must stay finite. */
function buildMalformed(now: number): VenueWithId[] {
  const at = (k: number) => offsetKm(ROSEBANK, 0.2 + k * 0.05, k * 33);
  const bad: Record<string, unknown>[] = [
    { hours: 'open late' },
    { hours: { monday: { open: '25:99', close: 'x', closed: 'no' } } },
    { hours: null },
    { rating: 'five', ratingSource: 'foursquare' },
    { rating: 99, ratingSource: 'foursquare' },
    { rating: Number.NaN, ratingSource: 'foursquare' },
    { fsqPopularity: Number.POSITIVE_INFINITY },
    { fsqPopularity: -4 },
    { priceTier: 'cheap' },
    { priceTier: -3 },
    { lgbtqFriendly: 'yes' },
    { publishedAt: 'yesterday' },
    { publishedAt: { seconds: Number.NaN, nanoseconds: 0 } },
    { publishedAt: new Date(now + 400 * DAY_MS) },
    { images: [null, 42, ''] },
    { categories: ['not-a-category', 7], category: 12 },
    { categories: undefined, category: undefined },
    { musicGenres: 'house' },
    { latitude: Number.NaN, longitude: 28.04 },
    { trusted: { rating: 'x', fsqPopularity: Number.NaN, hours: 'nope' } },
  ];
  return bad.map((fields, k) =>
    venue({
      id: `stub:bad-${k}`,
      placeId: `bad-${k}`,
      name: `Malformed ${k}`,
      category: 'bar',
      categories: ['bar'],
      latitude: at(k).latitude,
      longitude: at(k).longitude,
      autoCreated: true,
      ...(fields as Partial<VenueWithId>),
    })
  );
}

/**
 * Stands in for venueService.fetchReachVenues: owner wins on placeId (claimed
 * stubs merged away), unlocatable venues excluded, kept within REACH_KM of a centre.
 */
export function poolFor(world: World, centres: readonly LatLng[], source: readonly VenueWithId[] = world.catalog): VenueWithId[] {
  return source.filter((v) => {
    if (v.autoCreated && world.claimed.has(v.placeId)) return false;
    const c = coordsOf(v);
    return c !== null && centres.some((centre) => haversineKm(centre, c) <= REACH_KM);
  });
}

/** Clones stubs (new ids, nudged coordinates) until the pool holds `size` venues. */
export function growPool(pool: readonly VenueWithId[], size: number): VenueWithId[] {
  const out = pool.slice();
  for (let k = 0; out.length < size; k += 1) {
    const src = pool[k % pool.length];
    const c = coordsOf(src) ?? ROSEBANK;
    const moved = offsetKm(c, 0.1, k * 17);
    out.push({ ...src, id: `${src.id}~${k}`, placeId: `${src.placeId}~${k}`, latitude: moved.latitude, longitude: moved.longitude });
  }
  return out;
}

// ── Swipe records (v1-shaped plus a few v2) ─────────────────────────────────

export interface RecordFixture {
  id: string;
  raw: SwipeRecord;
}

export function v1(id: string, direction: 'left' | 'right', at: number, asDate = false): RecordFixture {
  return { id, raw: { venueId: id, direction, swipedAt: asDate ? new Date(at) : ts(at) } };
}

/**
 * 300 v1 left swipes older than 60 days, 40 recent v1 lefts, 60 v1 rights and
 * 20 v2 records, on distinct JHB venues.
 */
export function buildHistoryRecords(world: World, now: number): RecordFixture[] {
  const rng = makeRng(4242);
  const venues = rng.shuffle(poolFor(world, [ROSEBANK]));
  let next = 0;
  const take = () => venues[next++ % venues.length];
  const out: RecordFixture[] = [];
  for (let i = 0; i < 300; i += 1) out.push(v1(take().id, 'left', now - rng.int(61, 400) * DAY_MS, i % 5 === 0));
  for (let i = 0; i < 40; i += 1) out.push(v1(take().id, 'left', now - rng.int(3, 50) * DAY_MS));
  for (let i = 0; i < 60; i += 1) out.push(v1(take().id, 'right', now - rng.int(1, 300) * DAY_MS));
  for (let i = 0; i < 20; i += 1) {
    const v = take();
    const swipedAt = now - rng.int(5, 200) * DAY_MS;
    const passCount = i % 4 === 0 ? 3 : 1;
    out.push({
      id: v.id,
      raw: {
        venueId: v.id,
        direction: i % 5 === 0 ? 'right' : 'left',
        swipedAt: ts(swipedAt),
        v: 2,
        updatedAt: ts(swipedAt + rng.int(0, 3) * DAY_MS),
        placeId: v.placeId,
        creator: !v.autoCreated,
        imgKeys: [],
        firstDirection: 'left',
        passCount,
        friendLikesAtPass: 0,
      },
    });
  }
  return out;
}

export function historyOf(records: readonly RecordFixture[], now: number): SwipeHistory {
  const entries = records
    .map((r) => normalizeSwipeRecord(r.id, r.raw))
    .filter((e): e is NonNullable<typeof e> => e !== null);
  return historyFrom(entries, now);
}

export const EMPTY_HISTORY = (now: number): SwipeHistory => ({ byId: {}, byPlaceId: {}, fetchedAt: now });

// ── Rank context ────────────────────────────────────────────────────────────

export function ctxInput(now: number, over: Partial<RankContextInput> = {}): RankContextInput {
  return {
    now,
    uid: 'u-me',
    mode: 'solo',
    squad: null,
    centres: [fixCentre(ROSEBANK)],
    ownFix: true,
    taste: emptyTaste(now),
    favoriteCategories: [],
    history: EMPTY_HISTORY(now),
    friendLikers: {},
    sharesLikes: false,
    popularity: null,
    config: DEFAULT_DECK_CONFIG,
    vibe: null,
    returnsTonight: [],
    ...over,
  };
}

export function withLookup(input: RankContextInput, catalog: readonly VenueWithId[]): RankContext {
  const map = new Map(catalog.map((v) => [v.id, v]));
  return { ...input, venueById: (id) => map.get(id) };
}

// ── Throwing engine (SessionInit.engine test seam) ──────────────────────────

/** Delegates to the real engine for `after` calls in total, then throws on every call. */
export function throwingEngine(after: number): NonNullable<SessionInit['engine']> & { calls: () => number } {
  let calls = 0;
  const gate = () => {
    calls += 1;
    if (calls > after) throw new Error('deck-sim: engine exploded on purpose');
  };
  return {
    calls: () => calls,
    buildDeck: (pool: readonly VenueWithId[], state: DeckState, ctx: RankContext): RerankResult => {
      gate();
      return buildDeck(pool, state, ctx);
    },
    rerankTail: (queue: readonly DeckItem[], locked: number, state: DeckState, ctx: RankContext): RerankResult => {
      gate();
      return rerankTail(queue, locked, state, ctx);
    },
  };
}
