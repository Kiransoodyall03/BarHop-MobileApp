// Visits (MEMORY_MAP_WRAPPED_PLAN.md, steps 5-6, settled questions a-c).
// Contract 1 with slice B: visitsTonight, checkInOptions, checkIn,
// flushVisitQueue and isVisitVerified (src/utils/visits.ts). Change the
// signatures only by agreement between both slices.
import { Alert, Linking, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import { Timestamp, doc, getDoc, setDoc } from 'firebase/firestore';
import { auth, db } from '../firebase/config';
import { nightKeyOf } from '../deck/time';
import { featuresOf } from '../deck/features';
import { fetchReachVenues, loadReach } from './venueService';
import { MORNING_AFTER_OFF_KEY, cancelMorningAfter, scheduleCameraReady, scheduleMorningAfter } from './pushService';
import {
  FENCE_RADIUS_M,
  VISIT_MAX_AGE_MS,
  VISIT_RADIUS_M,
  metersBetween,
  ringRadiusFor,
  venuesWithin,
  type DwellCandidate,
  type Point,
  type VisitVenue,
} from '../utils/visits';

export type VisitSource = 'dwell' | 'checkin';

export interface VisitTonight {
  id: string; // `${uid}_${venueKey}_${nightKey}`
  venueKey: string;
  venueName: string;
  source: VisitSource;
  arrivedAt: number; // ms since epoch
  sensitive?: boolean; // LGBTQ+ or adult venue: never named in a notification or next to a crew
}

// ── Device storage ─────────────────────────────────────────────────────────

const FENCES_KEY = 'barhop.visitFences.v1';
const STATE_KEY = 'barhop.visitState.v1';
const QUEUE_KEY = 'barhop.visitQueue.v1';
const HIDDEN_KEY = 'barhop.recapHidden.v1';
const SQUAD_KEY = 'barhop.activeSquadId'; // written by SquadContext
const SQUAD_CONFIRMED_KEY = 'barhop.activeSquadConfirmedAt'; // SquadContext: when the app last saw that squad as valid
const SQUAD_FRESH_MS = 12 * 60 * 60 * 1000;
export const VISIT_STORAGE_KEYS = [FENCES_KEY, STATE_KEY, QUEUE_KEY, HIDDEN_KEY];

export const VISIT_FENCE_TASK = 'barhop-visit-fences';
export const VISIT_FIX_TASK = 'barhop-visit-fixes';
const MAX_FENCE_VENUES = 600;
const MAX_VENUE_FENCES = 19; // + 1 ring = 20, the iOS limit
const WRITE_TIMEOUT_MS = 8000;

interface FenceCache {
  at: number;
  centre: Point;
  venues: VisitVenue[];
}

export interface VisitState {
  ring: { centre: Point; radiusM: number } | null;
  candidate: DwellCandidate | null;
  lastNearAt: number;
  clearFix?: boolean; // the last accurate fix was clear of every fence
  recorded: VisitTonight[]; // last 7 days, so the FAB works offline
}

interface QueuedVisit {
  id: string;
  ownerId: string;
  venueKey: string;
  venueName: string;
  nightKey: string;
  arrivedAt: number;
  verifiedAt: number;
  source: VisitSource;
  squadId: string | null;
}

const EMPTY_STATE: VisitState = { ring: null, candidate: null, lastNearAt: 0, recorded: [] };

async function readJson<T>(key: string, fallback: T): Promise<T> {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
const writeJson = (key: string, value: unknown) => AsyncStorage.setItem(key, JSON.stringify(value));

// Every read-modify-write of the barhop.visit* keys runs through this chain,
// so the two background tasks, recordVisit and the flush never interleave.
let chain: Promise<unknown> = Promise.resolve();
export function locked<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.catch(() => undefined);
  return run;
}

export const readFences = () => readJson<FenceCache | null>(FENCES_KEY, null);
export const readVisitState = () => readJson<VisitState>(STATE_KEY, EMPTY_STATE);
export const writeVisitState = (state: VisitState) => writeJson(STATE_KEY, state);

export async function readHidden(): Promise<{ venues: string[]; nights: string[] }> {
  const h = await readJson<{ venues?: string[]; nights?: string[] }>(HIDDEN_KEY, {});
  return { venues: h.venues ?? [], nights: h.nights ?? [] };
}

// Mirrors users/{uid}.recapHidden onto the device, for the background tasks.
export function saveHiddenLocally(hidden: { venues?: string[]; nights?: string[] } | undefined): Promise<void> {
  return writeJson(HIDDEN_KEY, hidden ?? {});
}

// ── Recording ──────────────────────────────────────────────────────────────

function withTimeout<T>(p: Promise<T>): Promise<T> {
  return Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Error('timeout')), WRITE_TIMEOUT_MS))]);
}

export const visitIdFor = (uid: string, venueKey: string, nightKey: string) => `${uid}_${venueKey}_${nightKey}`;

/**
 * Queues a visit on the device first, then tries to write it, then schedules
 * the morning-after recap. A visit already recorded for that venue and night
 * is ignored (ids are deterministic).
 */
export async function recordVisit(input: {
  venue: Pick<VisitVenue, 'venueKey' | 'name'> & { sensitive?: boolean };
  source: VisitSource;
  arrivedAt: number;
  verifiedAt: number;
}): Promise<void> {
  await auth.authStateReady();
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const nightKey = nightKeyOf(input.arrivedAt);
  const id = visitIdFor(uid, input.venue.venueKey, nightKey);
  // shortcut: a squad night with the app never opened since that afternoon tags no squad; store squad nights server-side if that matters.
  const [[, storedSquad], [, confirmedAt]] = await AsyncStorage.multiGet([SQUAD_KEY, SQUAD_CONFIRMED_KEY]);
  const squadId = storedSquad && Date.now() - Number(confirmedAt ?? 0) <= SQUAD_FRESH_MS ? storedSquad : null;

  const added = await locked(async () => {
    const [state, queue] = await Promise.all([readVisitState(), readJson<QueuedVisit[]>(QUEUE_KEY, [])]);
    if (state.recorded.some((v) => v.id === id)) return false;
    queue.push({
      id, ownerId: uid, venueKey: input.venue.venueKey, venueName: input.venue.name, nightKey,
      arrivedAt: input.arrivedAt, verifiedAt: input.verifiedAt, source: input.source, squadId,
    });
    const cutoff = Date.now() - VISIT_MAX_AGE_MS;
    state.recorded = [
      ...state.recorded.filter((v) => v.arrivedAt > cutoff),
      { id, venueKey: input.venue.venueKey, venueName: input.venue.name, source: input.source, arrivedAt: input.arrivedAt, sensitive: input.venue.sensitive },
    ];
    await Promise.all([writeJson(QUEUE_KEY, queue), writeVisitState(state)]);
    return true;
  });
  if (!added) return;

  // Before the flush, which can wait on the network. Sensitive venues are never named.
  await scheduleCameraReady(input.arrivedAt, input.venue.sensitive ? null : input.venue.name);
  await flushVisitQueue();
  await rescheduleMorningAfter();
}

/**
 * Writes queued visits to Firestore. postMemory awaits it, because the
 * memories create rule needs the visit doc to exist. Never throws.
 */
export async function flushVisitQueue(): Promise<void> {
  await auth.authStateReady();
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const queue = await locked(() => readJson<QueuedVisit[]>(QUEUE_KEY, []));
  const cutoff = Date.now() - VISIT_MAX_AGE_MS;
  const done = new Set<string>();

  for (const v of queue) {
    if (v.ownerId !== uid) continue; // another account's entry waits for that account
    if (v.verifiedAt < cutoff) {
      console.warn('[visitService] dropping a visit older than the rules allow:', v.id);
      done.add(v.id);
      continue;
    }
    const ref = doc(db, 'visits', v.id);
    try {
      await withTimeout(setDoc(ref, {
        ownerId: v.ownerId,
        venueKey: v.venueKey,
        venueName: v.venueName,
        nightKey: v.nightKey,
        arrivedAt: Timestamp.fromMillis(v.arrivedAt),
        verifiedAt: Timestamp.fromMillis(v.verifiedAt),
        source: v.source,
        squadId: v.squadId,
      }));
      done.add(v.id);
    } catch (error) {
      // Visits are immutable, so a retry of a doc that already landed is denied.
      if ((error as { code?: string }).code === 'permission-denied') {
        const exists = await withTimeout(getDoc(ref)).then((s) => s.exists()).catch(() => false);
        if (exists) done.add(v.id);
      }
    }
  }
  if (done.size === 0) return;
  // Re-read before removing, so a visit appended during the network wait survives.
  await locked(async () => {
    const latest = await readJson<QueuedVisit[]>(QUEUE_KEY, []);
    await writeJson(QUEUE_KEY, latest.filter((v) => !done.has(v.id)));
  });
}

/** Tonight's visits from the device record, so it works offline. */
export async function visitsTonight(): Promise<VisitTonight[]> {
  const uid = auth.currentUser?.uid;
  if (!uid) return [];
  const tonight = nightKeyOf(Date.now());
  const { recorded } = await readVisitState();
  return recorded.filter((v) => v.id.startsWith(`${uid}_`) && nightKeyOf(v.arrivedAt) === tonight);
}

// ── Check in ───────────────────────────────────────────────────────────────

export class CheckInError extends Error {}

function openSettingsAlert(message: string): void {
  Alert.alert('Location needed', message, [
    { text: 'Not now', style: 'cancel' },
    { text: 'Open Settings', onPress: () => Linking.openSettings() },
  ]);
}

// Precise foreground permission; Android 12+ can grant only approximate.
export async function ensurePreciseLocation(): Promise<boolean> {
  const isPrecise = (p: Location.LocationPermissionResponse) =>
    p.granted && (Platform.OS !== 'android' || p.android?.accuracy === 'fine');
  let perm = await Location.getForegroundPermissionsAsync();
  if (isPrecise(perm)) return true;
  if (perm.canAskAgain) perm = await Location.requestForegroundPermissionsAsync();
  if (isPrecise(perm)) return true;
  openSettingsAlert('BarHop needs your precise location to check you in. Turn on precise location for BarHop in Settings.');
  return false;
}

/**
 * Every listed venue within 50 m of a fresh precise fix, nearest first,
 * hidden and sensitive ones included (Check in is always the user's choice).
 * Throws CheckInError with a user-facing message.
 */
export async function checkInOptions(): Promise<VisitVenue[]> {
  if (!(await ensurePreciseLocation())) throw new CheckInError('Location permission is off.');
  const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }).catch(() => {
    throw new CheckInError("Can't get a precise fix here. Turn on Wi-Fi and try again.");
  });
  if (pos.coords.accuracy == null || pos.coords.accuracy > VISIT_RADIUS_M) {
    throw new CheckInError("Can't get a precise fix here. Turn on Wi-Fi and try again.");
  }
  const fix = { latitude: pos.coords.latitude, longitude: pos.coords.longitude };
  let cache = await readFences();
  if (!cache || metersBetween(cache.centre, fix) > 2000) {
    await refreshFenceCandidates(fix).catch(() => {
      if (!cache) throw new CheckInError("Can't load nearby venues. Check your signal and try again.");
    });
    cache = await readFences();
  }
  const options = venuesWithin(fix, cache?.venues ?? [], VISIT_RADIUS_M);
  if (options.length === 0) throw new CheckInError("You're not within 50 m of a listed venue.");
  return options;
}

/** Records a check-in at a venue the user picked from checkInOptions(). */
export function checkIn(venue: VisitVenue): Promise<void> {
  const now = Date.now();
  return recordVisit({ venue, source: 'checkin', arrivedAt: now, verifiedAt: now });
}

// ── Fences ─────────────────────────────────────────────────────────────────

/**
 * Reloads the venues around a fix into the device cache (at most 600), marks
 * hidden and sensitive ones auto: false, then re-registers the fences.
 */
export async function refreshFenceCandidates(fix: Point): Promise<void> {
  const now = Date.now();
  const reach = await loadReach({
    mode: 'solo',
    now,
    fix: { ...fix, at: now },
    storedLocation: null,
    permission: true,
    isPro: false,
    proAreaIds: [],
    squadDistrictIds: [],
  });
  const fetched: VisitVenue[] = (await fetchReachVenues(reach))
    .filter((v) => typeof v.latitude === 'number' && typeof v.longitude === 'number')
    .map((v) => {
      const venueKey = v.placeId || v.id;
      const sensitive = featuresOf(v).sensitive;
      return {
        venueKey, name: v.name, latitude: v.latitude as number, longitude: v.longitude as number,
        sensitive, auto: !sensitive,
      };
    })
    .sort((a, b) => metersBetween(fix, a) - metersBetween(fix, b))
    .slice(0, MAX_FENCE_VENUES);
  // Venue loading falls back to [] on network errors: keep the old list rather than save an empty one as fresh.
  // Areas with no seeded district still have published Creator venues, so only nothing at all counts as failed.
  if (fetched.length === 0) throw new Error('venue list came back empty');
  // The hidden list is read inside the lock: a Hide made during the fetch must not be overwritten.
  await locked(async () => writeJson(FENCES_KEY, { at: now, centre: fix, venues: withHidden(fetched, await readHidden()) } satisfies FenceCache));
  await registerFences(fix);
}

const withHidden = (venues: VisitVenue[], hidden: { venues: string[] }): VisitVenue[] =>
  venues.map((v) => ({ ...v, auto: !v.sensitive && !hidden.venues.includes(v.venueKey) }));

/** Re-applies the hidden list to the cached venues (after a Hide), then re-registers. */
export async function applyHiddenToFences(): Promise<void> {
  const cache = await locked(async () => {
    const c = await readFences();
    if (c) await writeJson(FENCES_KEY, { ...c, venues: withHidden(c.venues, await readHidden()) });
    return c;
  });
  if (!cache) return;
  const state = await readVisitState();
  await registerFences(state.ring?.centre ?? cache.centre);
}

/**
 * Fences on the 19 nearest auto venues (Enter only) plus one ring (Exit only)
 * that reaches the farthest of them. A second call replaces the set. Returns
 * false when background permission is missing.
 */
export async function registerFences(centre: Point): Promise<boolean> {
  const cache = await readFences();
  const fenced = (cache?.venues ?? [])
    .filter((v) => v.auto)
    .sort((a, b) => metersBetween(centre, a) - metersBetween(centre, b))
    .slice(0, MAX_VENUE_FENCES);
  if (fenced.length === 0) return false;
  const radiusM = ringRadiusFor(centre, fenced);
  try {
    await Location.startGeofencingAsync(VISIT_FENCE_TASK, [
      ...fenced.map((v) => ({
        identifier: `v:${v.venueKey}`, latitude: v.latitude, longitude: v.longitude,
        radius: FENCE_RADIUS_M, notifyOnEnter: true, notifyOnExit: false,
      })),
      { identifier: 'ring', ...centre, radius: radiusM, notifyOnEnter: false, notifyOnExit: true },
    ]);
  } catch (error) {
    console.warn('[visitService] fences not registered:', error);
    return false;
  }
  await locked(async () => {
    const state = await readVisitState();
    await writeVisitState({ ...state, ring: { centre, radiusM } });
  });
  return true;
}

/** True when automatic nights can run: precise + background permission. */
export async function automaticNightsOn(): Promise<boolean> {
  try {
    const [fg, bg] = await Promise.all([Location.getForegroundPermissionsAsync(), Location.getBackgroundPermissionsAsync()]);
    return fg.granted && bg.granted && (Platform.OS !== 'android' || fg.android?.accuracy === 'fine');
  } catch {
    return false; // the fallback build has no background permission in its manifest
  }
}

/** False in the fallback build, whose manifest has no background location permission. */
export function automaticNightsAvailable(): Promise<boolean> {
  return Location.getBackgroundPermissionsAsync().then(() => true, () => false);
}

const isStale = (cache: FenceCache | null, fix: Point) =>
  !cache || Date.now() - cache.at > 24 * 60 * 60 * 1000 || metersBetween(cache.centre, fix) > 2000;

/**
 * The listed venues around the user, for the map's pins and the leaderboard's
 * names. Loads them when automatic nights are off, since onAppActive then doesn't.
 * `fallback` is used only when the phone has no recent position and no list yet.
 */
export async function listedVenues(fallback: Point | null): Promise<VisitVenue[]> {
  const cache = await readFences();
  const last = await Location.getLastKnownPositionAsync({ maxAge: 30 * 60 * 1000 }).catch(() => null);
  const fix = last ? { latitude: last.coords.latitude, longitude: last.coords.longitude } : cache ? null : fallback;
  if (fix && isStale(cache, fix)) {
    await refreshFenceCandidates({ latitude: fix.latitude, longitude: fix.longitude }).catch((e) =>
      console.warn('[visitService] venue refresh failed:', e));
  }
  return (await readFences())?.venues ?? [];
}

/** Launch and every foreground: flush, refresh the venue list when stale, re-register. */
export async function onAppActive(): Promise<void> {
  // Not awaited: offline, each queued write waits up to 8 s, and fences dropped by Play services shouldn't wait for that.
  flushVisitQueue().catch((e) => console.warn('[visitService] flush failed:', e));
  await rescheduleMorningAfter();
  if (!(await automaticNightsOn())) return;
  const last = await Location.getLastKnownPositionAsync({ maxAge: 30 * 60 * 1000 }).catch(() => null);
  const cache = await readFences();
  const fix = last ? { latitude: last.coords.latitude, longitude: last.coords.longitude } : cache?.centre;
  if (!fix) return;
  // No hasStartedGeofencingAsync guard: it stays true after Play services drops the fences.
  if (isStale(cache, fix)) {
    await refreshFenceCandidates(fix).catch((e) => {
      console.warn('[visitService] venue refresh failed:', e);
      return registerFences(fix); // re-arm the old list
    });
  }
  else await registerFences(fix);
}

// Scheduling from a background task is unverified, so every foreground schedules
// the latest night's recap again (the same identifier replaces a pending one).
// Cancels first, so a night or venue hidden since is never announced.
export async function rescheduleMorningAfter(): Promise<void> {
  await cancelMorningAfter();
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const hidden = await readHidden();
  const mine = (await readVisitState()).recorded.filter((v) => v.id.startsWith(`${uid}_`) && !hidden.venues.includes(v.venueKey));
  const latest = mine.reduce<VisitTonight | null>((a, v) => (!a || v.arrivedAt > a.arrivedAt ? v : a), null);
  if (!latest) return;
  const nightKey = nightKeyOf(latest.arrivedAt);
  if (hidden.nights.includes(nightKey)) return;
  // Sensitive venues are never named; a night with only those gets the generic text.
  const names = mine.filter((v) => nightKeyOf(v.arrivedAt) === nightKey && !v.sensitive).map((v) => v.venueName);
  await scheduleMorningAfter(nightKey, names);
}

/**
 * Sign-out: stop tracking and forget this account's visit data on the device.
 * The queue stays: its entries carry their ownerId, a flush only sends the
 * signed-in user's, and a visit that never reached the server isn't lost.
 */
export async function clearVisitDataOnDevice(deletedUid?: string): Promise<void> {
  const TaskManager = await import('expo-task-manager');
  await TaskManager.unregisterAllTasksAsync().catch(() => undefined);
  await locked(async () => {
    await AsyncStorage.multiRemove([...VISIT_STORAGE_KEYS.filter((k) => k !== QUEUE_KEY), MORNING_AFTER_OFF_KEY]);
    // A deleted account's unsent visits can never be sent; other accounts' stay queued.
    if (deletedUid) {
      const queue = await readJson<QueuedVisit[]>(QUEUE_KEY, []);
      await writeJson(QUEUE_KEY, queue.filter((v) => v.ownerId !== deletedUid));
    }
  });
}
