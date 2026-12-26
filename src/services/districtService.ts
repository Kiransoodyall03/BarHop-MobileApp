// Auto-created venue cards, served from a SHARED district cache.
//
// The problem this solves: calling a places API per user does not scale. A
// thousand people in one district would mean a thousand identical API calls
// (~$7 000/month at Foursquare's Pro rate). A hashmap inside the app does NOT
// fix that — app memory is per-device, so a thousand devices still make a
// thousand calls. The cache has to be SHARED, which means server-side.
//
// So the API call happens exactly once per district per day, in the
// refreshDistrictVenues Cloud Function (Creator webapp repo), which writes the
// result to Firestore. Everything below reads that shared result through three
// local tiers:
//
//   L1  in-memory Map      — session; re-entering the Swipe tab costs nothing
//   L2  AsyncStorage       — survives restarts; avoids repeat Firestore reads
//   L3  Firestore snapshot — the shared cache itself (2 reads per session)
//
// Provider cost is therefore a function of DISTRICT COUNT, never user count.

import AsyncStorage from '@react-native-async-storage/async-storage';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../firebase/config';
import { haversineKm } from '../utils/geo';
import { REACH_KM } from '../deck/config';
import type { LatLng } from '../deck/types';
import type {
  DailyHours,
  DistrictIndex,
  DistrictRef,
  DistrictSnapshot,
  OperatingHours,
  StubVenue,
  VenueWithId,
} from '../types';

// Auto-created venues have no venues/{id} document behind them, so their deck
// IDs are namespaced. Anything holding a venue ID can therefore tell a stub
// from a real venue without a lookup — swipe analytics and the itinerary
// resolver both depend on this.
const STUB_ID_PREFIX = 'stub:';

export function stubVenueId(placeId: string): string {
  return `${STUB_ID_PREFIX}${placeId}`;
}

export function isStubVenueId(id: string): boolean {
  return id.startsWith(STUB_ID_PREFIX);
}

// L2 lifetime. The server refreshes every SECOND day (cron `0 4 */2 * *`), so
// any value under 48h is safe; 6h keeps the deck reasonably fresh while
// collapsing most Firestore reads.
//
// NOTE: this is the only staleness bound in the app. Nothing here reads the
// snapshot's `expiresAt` — an expired L2 entry falls through to Firestore and
// re-reads whatever is there, however old (and is used itself if that read fails). If the refresh job stops (dead key,
// out of Foursquare credits, deleted by an unscoped deploy) the deck keeps
// serving the last snapshot indefinitely, with no signal to the user or to us.
const L2_TTL_MS = 6 * 60 * 60 * 1000;

const INDEX_KEY = 'barhop.districtIndex.v1';
const SNAPSHOT_KEY = (districtId: string) => `barhop.districtVenues.v1.${districtId}`;
const DIRECTORY_KEY = 'barhop.stubDirectory.v1';

// Cap on the local stub directory (see rememberStubs) — bounds AsyncStorage.
const DIRECTORY_LIMIT = 1000;

interface Cached<T> {
  value: T;
  storedAt: number;
}

// ── L1 ───────────────────────────────────────────────────────────────────────
// Module-level, so it lives for the JS session and dies with the app. This is
// the "hashmap" tier: correct as a layer OVER a shared cache, useless as a
// replacement for one.
const memoryIndex = new Map<string, DistrictIndex>();
const memorySnapshots = new Map<string, DistrictSnapshot>();

/** Clears L1 + L2. Exposed for the dev tools and for sign-out. */
export async function clearDistrictCache(): Promise<void> {
  memoryIndex.clear();
  memorySnapshots.clear();
  try {
    const keys = await AsyncStorage.getAllKeys();
    const ours = keys.filter(
      (k) => k.startsWith('barhop.districtVenues.v1.') || k === INDEX_KEY
    );
    if (ours.length) await AsyncStorage.multiRemove(ours);
  } catch {
    // Best-effort: a cache we cannot clear is not a failure worth surfacing.
  }
}

// ── L2 helpers ───────────────────────────────────────────────────────────────
// Every AsyncStorage touch is best-effort. The cache is an optimisation; if it
// misbehaves we fall through to Firestore rather than failing the deck.

async function readL2<T>(key: string, maxAgeMs = L2_TTL_MS): Promise<T | null> {
  try {
    const raw = await AsyncStorage.getItem(key);
    if (!raw) return null;
    const cached = JSON.parse(raw) as Cached<T>;
    if (Date.now() - cached.storedAt > maxAgeMs) return null;
    return cached.value;
  } catch {
    return null;
  }
}

async function writeL2<T>(key: string, value: T): Promise<void> {
  try {
    const payload: Cached<T> = { value, storedAt: Date.now() };
    await AsyncStorage.setItem(key, JSON.stringify(payload));
  } catch {
    // Ignore — quota or serialisation problems must not break the deck.
  }
}

/** One shared-cache doc through L1, L2, then Firestore. Null when it doesn't exist. */
async function readShared<T>(
  memory: Map<string, T>,
  key: string,
  collectionName: string,
  id: string
): Promise<T | null> {
  const l1 = memory.get(key);
  if (l1) return l1;

  const l2 = await readL2<T>(key);
  if (l2) {
    memory.set(key, l2);
    return l2;
  }

  let snap;
  try {
    snap = await getDoc(doc(db, collectionName, id));
  } catch (error) {
    // An old list beats an empty deck. Left out of L1, so the next load tries the network again.
    const expired = await readL2<T>(key, Infinity);
    if (!expired) throw error;
    console.warn(`[districtService] ${collectionName}/${id} read failed, using the saved copy:`, error);
    return expired;
  }
  if (!snap.exists()) return null;
  const value = snap.data() as T;
  memory.set(key, value);
  await writeL2(key, value);
  return value;
}

// ── District resolution ──────────────────────────────────────────────────────

/**
 * Every active district, for the manual area picker. ONE Firestore read
 * (L1/L2-cached after that) — the index carries id/name/center/radiusM only,
 * which is all a map of selectable areas needs. Per-district venue counts cost
 * a snapshot read each, so those are fetched lazily on selection instead.
 */
export async function fetchAllDistricts(): Promise<DistrictRef[]> {
  const index = await fetchDistrictIndex();
  return index?.districts ?? [];
}

/**
 * Venue count + the most common categories for one district, read from the
 * shared daily snapshot. Returns null when the district has no snapshot yet.
 */
export async function fetchDistrictStats(
  districtId: string
): Promise<{ venueCount: number; topCategories: string[] } | null> {
  const snapshot = await fetchSnapshot(districtId);
  if (!snapshot) return null;

  const counts = new Map<string, number>();
  for (const venue of snapshot.venues ?? []) {
    for (const category of venue.categories ?? (venue.category ? [venue.category] : [])) {
      counts.set(category, (counts.get(category) ?? 0) + 1);
    }
  }
  const topCategories = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([category]) => category);

  return { venueCount: snapshot.venues?.length ?? 0, topCategories };
}

/** The venue IDs a district contains — used to count friends' likes in it. */
export async function fetchDistrictVenueIds(districtId: string): Promise<string[]> {
  const snapshot = await fetchSnapshot(districtId);
  return (snapshot?.venues ?? []).map((stub) => stubVenueId(stub.placeId));
}

/** districtIndex/current — one small doc listing every active district. */
function fetchDistrictIndex(): Promise<DistrictIndex | null> {
  return readShared(memoryIndex, INDEX_KEY, 'districtIndex', 'current');
}

// Radii are deliberately NOT district.radiusM: that value is the Foursquare
// SEARCH radius (~1–2 km — how far around the centre we look for venues), not
// how near a user must be to see them.

// Merge EVERY district within this radius. A user in a dense cluster of
// nightlife zones (e.g. Parkview, ringed by Melville / Greenside / Parkhurst /
// Rosebank) should see all of it, not just the single closest zone.
const DISTRICT_AGGREGATE_RADIUS_KM = 10;

/**
 * The districts relevant to this location, nearest first: every district within
 * DISTRICT_AGGREGATE_RADIUS_KM, or — when nothing is that close — the single
 * NEAREST district, at any distance.
 *
 * That fallback is deliberately unbounded (it used to cut off at 50 km, which
 * handed anyone outside greater Johannesburg an empty deck). An empty deck is
 * indistinguishable from a broken app: the user cannot tell that they are
 * simply outside every covered area, and there is no action they can take.
 * Serving the closest area we actually cover is honest — each card carries its
 * own distance label — and leaves them something to swipe. Only a completely
 * empty district index returns [].
 *
 * Deliberately does NOT trigger an API call — provider spend stays bounded to
 * the scheduled job, so widening the fallback costs nothing.
 */
export async function resolveDistricts(
  location: LatLng,
  radiusKm = DISTRICT_AGGREGATE_RADIUS_KM
): Promise<DistrictRef[]> {
  const index = await fetchDistrictIndex();
  if (!index?.districts?.length) return [];

  const ranked = index.districts
    .map((district) => ({ district, km: haversineKm(location, district.center) }))
    .sort((a, b) => a.km - b.km);

  const nearby = ranked.filter((r) => r.km <= radiusKm);
  if (nearby.length) return nearby.map((r) => r.district);

  return ranked[0] ? [ranked[0].district] : [];
}

/** Districts whose centre lies within reachKm + their own radius of `centre`, nearest first. */
export async function districtsForCentre(
  centre: LatLng,
  reachKm = REACH_KM
): Promise<DistrictRef[]> {
  const districts = await fetchAllDistricts();
  return districts
    .map((district) => ({ district, km: haversineKm(centre, district.center) }))
    .filter((r) => r.km <= reachKm + r.district.radiusM / 1000)
    .sort((a, b) => a.km - b.km)
    .map((r) => r.district);
}

/** The nearest district at any distance, or null when the index is empty. */
export async function nearestDistrict(
  location: LatLng
): Promise<{ district: DistrictRef; km: number } | null> {
  let best: { district: DistrictRef; km: number } | null = null;
  for (const district of await fetchAllDistricts()) {
    const km = haversineKm(location, district.center);
    if (!best || km < best.km) best = { district, km };
  }
  return best;
}

// ── Snapshot fetch ───────────────────────────────────────────────────────────

function fetchSnapshot(districtId: string): Promise<DistrictSnapshot | null> {
  return readShared(memorySnapshots, SNAPSHOT_KEY(districtId), 'districtVenues', districtId);
}

// ── Stub → VenueWithId ───────────────────────────────────────────────────────

// Foursquare Pro (default) fields carry no hours — hours are a Premium field,
// billed from the first call with no free allowance, so we never request them.
// Blank times make getOpenStatus return 'unknown', which the card renders as
// "Hours TBD" rather than a wrong Open/Closed badge.
const HOURS_UNKNOWN: DailyHours = { open: '', close: '', closed: false };
export const NO_HOURS: OperatingHours = {
  monday: HOURS_UNKNOWN,
  tuesday: HOURS_UNKNOWN,
  wednesday: HOURS_UNKNOWN,
  thursday: HOURS_UNKNOWN,
  friday: HOURS_UNKNOWN,
  saturday: HOURS_UNKNOWN,
  sunday: HOURS_UNKNOWN,
};

// ── Enrichment validation (plan 1f) ──────────────────────────────────────────
// Server-written enrichment fields are untrusted: a malformed value is dropped,
// never coerced. Shared with venueService for owner venue docs.

const finiteIn = (min: number, max: number) => (v: unknown) =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

const isTimestampLike = (v: unknown) =>
  v instanceof Date
    ? !Number.isNaN(v.getTime())
    : !!v && typeof v === 'object' && Number.isFinite((v as { seconds?: unknown }).seconds);

const ENRICHMENT_CHECKS: Record<string, (v: unknown) => boolean> = {
  rating: finiteIn(0, 5),
  ratingSource: (v) => v === 'owner' || v === 'foursquare',
  fsqPopularity: finiteIn(0, 1),
  priceTier: (v) => finiteIn(1, 4)(v) && Number.isInteger(v),
  lgbtqFriendly: (v) => typeof v === 'boolean',
  publishedAt: isTimestampLike,
  latitude: finiteIn(-90, 90),
  longitude: finiteIn(-180, 180),
};

const DAYS: (keyof OperatingHours)[] = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
];

export function isValidHours(v: unknown): v is OperatingHours {
  return (
    !!v &&
    typeof v === 'object' &&
    DAYS.every((day) => {
      const h = (v as Record<string, Partial<DailyHours> | undefined>)[day];
      return (
        !!h &&
        typeof h.open === 'string' &&
        typeof h.close === 'string' &&
        typeof h.closed === 'boolean'
      );
    })
  );
}

/** A copy without the enrichment/coordinate keys whose values fail validation. */
export function dropInvalid<T extends object>(src: T): T {
  const out = { ...src } as Record<string, unknown>;
  for (const [key, ok] of Object.entries(ENRICHMENT_CHECKS)) {
    if (key in out && !ok(out[key])) delete out[key];
  }
  return out as T;
}

// Firestore here has no ignoreUndefinedProperties, so absent keys are omitted.
function definedOnly<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}

/**
 * Inflates a lean cached stub into the VenueWithId the deck renders. Snapshots
 * store the lean shape so a district's whole venue list fits comfortably inside
 * Firestore's 1 MiB document limit.
 */
export function inflateStub(raw: StubVenue): VenueWithId {
  const stub = dropInvalid(raw);
  const now = new Date();
  return {
    id: stubVenueId(stub.placeId),
    placeId: stub.placeId,
    ownerId: '', // nobody has claimed this venue yet
    name: stub.name,
    address: stub.address,
    description: '',
    category: stub.category,
    categories: stub.categories,
    tagline: '',
    // One cached Foursquare photo when the refresh function captured one;
    // otherwise empty, and VenueCard shows the 🍸 fallback.
    images: stub.photoUrl ? [stub.photoUrl] : [],
    video: null,
    // Usually absent (a Foursquare Premium field). A rating without its source
    // is never trusted (plan 0c), so it is dropped here.
    ...(stub.rating !== undefined && stub.ratingSource === 'foursquare'
      ? { rating: stub.rating, ratingSource: stub.ratingSource }
      : {}),
    ...definedOnly({
      fsqPopularity: stub.fsqPopularity,
      priceTier: stub.priceTier,
      lgbtqFriendly: stub.lgbtqFriendly,
      publishedAt: stub.publishedAt,
    }),
    hours: isValidHours(stub.hours) ? stub.hours : NO_HOURS,
    offers: [],
    phone: '',
    website: '',
    socialLinks: { facebook: '', instagram: '', tiktok: '' },
    useCustomCard: false,
    published: true,
    createdAt: now,
    updatedAt: now,
    verified: false,
    latitude: stub.latitude,
    longitude: stub.longitude,
    autoCreated: true,
  };
}

/** District IDs covering a location, nearest first. [] when outside all of them. */
export async function resolveDistrictIds(location: {
  latitude: number;
  longitude: number;
}): Promise<string[]> {
  const districts = await resolveDistricts(location);
  return districts.map((d) => d.id);
}

/**
 * Auto-created venues for an explicit list of districts, in the order given.
 *
 * Split out from fetchDistrictStubs so a SQUAD deck can be built from the union
 * of every member's districts (stored on the squad doc) rather than from the
 * viewer's own location — members swiping different decks silently breaks
 * consensus matching. See fetchReachVenues in venueService.
 *
 * A district that fails to load is left out. Throws only when every one failed.
 */
export async function fetchStubsForDistricts(districtIds: string[]): Promise<VenueWithId[]> {
  if (!districtIds.length) return [];

  // Each snapshot is L1/L2-cached, so aggregating a handful of districts costs
  // little. Fetch in parallel, preserving the caller's district order.
  const loads = await Promise.allSettled(districtIds.map((id) => fetchSnapshot(id)));
  const failed = loads.filter((r) => r.status === 'rejected');
  if (failed.length === loads.length) throw failed[0].reason;
  if (failed.length) console.warn(`[districtService] ${failed.length} districts failed to load:`, failed[0].reason);
  const snapshots = loads.map((r) => (r.status === 'fulfilled' ? r.value : null));

  // Merge across districts, deduping on placeId: a venue near a district border
  // is caught by both adjacent Foursquare searches and lands in two snapshots.
  // First district wins, which also keeps nearer venues earlier in the deck.
  const byPlaceId = new Map<string, VenueWithId>();
  for (const snapshot of snapshots) {
    if (!snapshot?.venues?.length) continue;
    for (const stub of snapshot.venues) {
      if (!byPlaceId.has(stub.placeId)) byPlaceId.set(stub.placeId, inflateStub(stub));
    }
  }

  const stubs = [...byPlaceId.values()];
  // Load-bearing, not bookkeeping: stubs have no venues/{id} document, so a
  // right-swiped stub can only be resolved later from this local directory.
  // Skip it and matched venues silently vanish when building an itinerary.
  await rememberStubs(stubs);
  return stubs;
}

/**
 * Auto-created venues for the user's own district, or [] when they're outside
 * every covered district / the snapshot hasn't been generated yet.
 */
export async function fetchDistrictStubs(location: {
  latitude: number;
  longitude: number;
}): Promise<VenueWithId[]> {
  return fetchStubsForDistricts(await resolveDistrictIds(location));
}

// ── Local stub directory ─────────────────────────────────────────────────────
//
// Stubs have no venues/{id} document, so fetchVenuesByIds cannot resolve one —
// a right-swiped stub would silently vanish when building an itinerary. Every
// stub the user is shown is recorded here so it can be resolved later, even if
// they've since moved to a different district. Costs zero Firestore reads.

async function rememberStubs(stubs: VenueWithId[]): Promise<void> {
  if (!stubs.length) return;
  try {
    const raw = await AsyncStorage.getItem(DIRECTORY_KEY);
    const directory: Record<string, VenueWithId> = raw ? JSON.parse(raw) : {};
    // Rewriting a key keeps its old place, so delete it first. Stubs arrive nearest
    // district first: written in reverse, the nearest end up newest and survive the trim.
    for (const stub of [...stubs].reverse()) {
      delete directory[stub.id];
      directory[stub.id] = stub;
    }

    // Trim oldest-first if we've drifted past the cap. Object key order is
    // insertion order for string keys, so slicing the front drops the
    // least-recently-written entries.
    const keys = Object.keys(directory);
    if (keys.length > DIRECTORY_LIMIT) {
      for (const key of keys.slice(0, keys.length - DIRECTORY_LIMIT)) {
        delete directory[key];
      }
    }
    await AsyncStorage.setItem(DIRECTORY_KEY, JSON.stringify(directory));
  } catch {
    // Best-effort.
  }
}

/** Resolves previously-seen stub venues by deck ID. Unknown IDs are dropped. */
export async function lookupStubs(ids: string[]): Promise<VenueWithId[]> {
  const stubIds = ids.filter(isStubVenueId);
  if (!stubIds.length) return [];
  try {
    const raw = await AsyncStorage.getItem(DIRECTORY_KEY);
    if (!raw) return [];
    const directory = JSON.parse(raw) as Record<string, VenueWithId>;
    return stubIds.map((id) => directory[id]).filter((v): v is VenueWithId => v != null);
  } catch {
    return [];
  }
}
