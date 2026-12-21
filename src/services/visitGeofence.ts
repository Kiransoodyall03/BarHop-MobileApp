// Background tasks for automatic visits (MEMORY_MAP_WRAPPED_PLAN.md, step 6).
// Imported on the first line of index.ts: TaskManager.defineTask must run in
// the bundle's global scope, before any component, so a headless background
// launch finds the tasks.
import { Platform } from 'react-native';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { auth } from '../firebase/config';
import { nextDwell, metersBetween, needsRecentre, shouldStopUpdates, VISIT_RADIUS_M, type Fix } from '../utils/visits';
import {
  VISIT_FENCE_TASK,
  VISIT_FIX_TASK,
  locked,
  readFences,
  readVisitState,
  recordVisit,
  registerFences,
  writeVisitState,
} from './visitService';

async function signedIn(): Promise<boolean> {
  await auth.authStateReady();
  if (auth.currentUser) return true;
  await Location.stopGeofencingAsync(VISIT_FENCE_TASK).catch(() => undefined);
  await Location.stopLocationUpdatesAsync(VISIT_FIX_TASK).catch(() => undefined);
  return false;
}

interface FenceEvent {
  eventType: Location.GeofencingEventType;
  region: Location.LocationRegion;
}

TaskManager.defineTask<FenceEvent>(VISIT_FENCE_TASK, async ({ data, error }) => {
  if (error || !data || !(await signedIn())) return; // an error waits for the next foreground re-registration
  const { eventType, region } = data;

  if (eventType === Location.GeofencingEventType.Enter && region.identifier?.startsWith('v:')) {
    if (await Location.hasStartedLocationUpdatesAsync(VISIT_FIX_TASK).catch(() => false)) return;
    // Updates weren't running, so any stored candidate is from a stay that ended
    // (permission revoked, force-stop): start this one fresh.
    await locked(async () => writeVisitState({ ...(await readVisitState()), lastNearAt: Date.now(), candidate: null, clearFix: false }));
    // distanceInterval 0: High's default 50 m filter would withhold every fix
    // from someone who stays put. No foregroundService, so no notification.
    await Location.startLocationUpdatesAsync(VISIT_FIX_TASK, {
      accuracy: Location.Accuracy.High,
      timeInterval: 300_000,
      distanceInterval: 0,
      // iPhone ignores timeInterval, and by default pauses updates for someone who
      // sits still, so the 15 minutes would never be seen. Batches of 5 minutes instead.
      ...(Platform.OS === 'ios' && { pausesUpdatesAutomatically: false, deferredUpdatesInterval: 300_000 }),
    });
    return;
  }

  if (eventType === Location.GeofencingEventType.Exit && region.identifier === 'ring') {
    const last = await Location.getLastKnownPositionAsync({ maxAge: 300_000 }).catch(() => null);
    const ring = (await readVisitState()).ring;
    if (!last || !ring) return;
    const fix = { latitude: last.coords.latitude, longitude: last.coords.longitude };
    // The new ring is centred on this fix, so it can't fire an initial Exit loop.
    if (needsRecentre(ring.centre, ring.radiusM, fix)) await registerFences(fix);
  }
});

TaskManager.defineTask<{ locations: Location.LocationObject[] }>(VISIT_FIX_TASK, async ({ data, error }) => {
  if (error || !data || !(await signedIn())) return;
  const venues = ((await readFences())?.venues ?? []).filter((v) => v.auto);

  const { due, stop } = await locked(async () => {
    let state = await readVisitState();
    const found: Parameters<typeof recordVisit>[0][] = [];
    let stopNow = false;
    for (const loc of data.locations) {
      const fix: Fix = {
        latitude: loc.coords.latitude, longitude: loc.coords.longitude,
        accuracy: loc.coords.accuracy, at: loc.timestamp,
      };
      const r = nextDwell(state, fix, venues);
      state = { ...state, candidate: r.state.candidate };
      if (venues.some((v) => metersBetween(fix, v) <= VISIT_RADIUS_M)) state.lastNearAt = fix.at;
      if (r.due) {
        const venue = venues.find((v) => v.venueKey === r.due!.venueKey);
        if (venue) found.push({ venue, source: 'dwell', arrivedAt: r.due.firstAt, verifiedAt: r.due.lastAt });
      }
      const s = shouldStopUpdates(fix, venues, state.lastNearAt, state.clearFix ?? false);
      state.clearFix = s.clear;
      if (s.stop) {
        stopNow = true;
        state = { ...state, candidate: null, clearFix: false };
        break;
      }
    }
    await writeVisitState(state);
    return { due: found, stop: stopNow };
  });

  // recordVisit takes the lock itself, so it runs after ours is released.
  for (const visit of due) await recordVisit(visit);
  if (stop) await Location.stopLocationUpdatesAsync(VISIT_FIX_TASK).catch(() => undefined);
});
