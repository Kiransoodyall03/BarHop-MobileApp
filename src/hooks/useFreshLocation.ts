// Fresh device location while the swipe tab is focused (plan 1d).
// Owner: I (INTEGRATOR). Does nothing unless getForegroundPermissionsAsync().granted.
// Order: last known (<= 10 min) → current (balanced, mayShowUserSettingsDialog:false,
// 10 s Promise.race) → watchPositionAsync (250 m) while active. Writes
// profile.location only after 200 m of movement.

import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking } from 'react-native';
import * as Location from 'expo-location';
import { useAuth } from '../context/AuthContext';
import { updateProfile } from '../services/profileService';
import { FIX_WAIT_MS, FRESH_FIX_MS } from '../deck/reach';
import { haversineKm } from '../utils/geo';
import type { LatLng, LocationFix } from '../deck/types';

export interface FreshLocationState {
  fix: LocationFix | null;
  permission: 'granted' | 'denied' | 'undetermined';
  /** No fresh fix yet and still inside the 10 s wait: a build should hold. */
  waiting: boolean;
  /** "Use my location": asks for foreground permission (or opens Settings when the OS won't ask again). */
  requestPermission: () => void;
}

const LAST_KNOWN_MAX_AGE_MS = 10 * 60 * 1000;
const WATCH_STEP_M = 250;
const PROFILE_WRITE_KM = 0.2;

// Survives tab remounts, so coming back to the tab never waits again for a fix it already has.
let lastFix: LocationFix | null = null;

const isFresh = (fix: LocationFix | null) => !!fix && Date.now() - fix.at < FRESH_FIX_MS;

export function useFreshLocation(active: boolean): FreshLocationState {
  const { user, profile } = useAuth();
  const [fix, setFix] = useState<LocationFix | null>(lastFix);
  const [permission, setPermission] = useState<FreshLocationState['permission']>('undetermined');
  // Held until the permission check settles, so the first build never runs on a guess.
  const [waiting, setWaiting] = useState(true);
  const [recheck, setRecheck] = useState(0);

  // Where profile.location last was (or was last written by us), for the 200 m rule.
  const storedRef = useRef<LatLng | null>(null);
  storedRef.current ??= profile?.location ?? null;
  const uidRef = useRef<string | null>(null);
  uidRef.current = user?.uid ?? null;

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    let watch: Location.LocationSubscription | null = null;
    let granted = false;

    const accept = (position: Location.LocationObject) => {
      if (cancelled) return;
      const next: LocationFix = {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        at: position.timestamp,
      };
      lastFix = next;
      setFix(next);
      const uid = uidRef.current;
      const stored = storedRef.current;
      if (uid && (!stored || haversineKm(stored, next) >= PROFILE_WRITE_KM)) {
        storedRef.current = next;
        updateProfile(uid, {
          location: { latitude: next.latitude, longitude: next.longitude, updatedAt: new Date(next.at) },
        }).catch((error) => console.warn('[useFreshLocation] profile write failed:', error));
      }
    };

    const startWatch = async () => {
      if (cancelled || watch || AppState.currentState !== 'active') return;
      try {
        const sub = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.Balanced,
            distanceInterval: WATCH_STEP_M,
            mayShowUserSettingsDialog: false,
          },
          accept
        );
        if (cancelled || watch) sub.remove();
        else watch = sub;
      } catch (error) {
        console.warn('[useFreshLocation] watch failed:', error);
      }
    };

    const appSub = AppState.addEventListener('change', (next) => {
      // Back from Settings with permission newly granted: check again.
      if (next === 'active' && !granted) setRecheck((n) => n + 1);
      else if (next === 'active') void startWatch();
      else {
        watch?.remove();
        watch = null;
      }
    });

    (async () => {
      const perm = await Location.getForegroundPermissionsAsync().catch(() => null);
      if (cancelled) return;
      if (!perm?.granted) {
        setPermission(perm?.status === Location.PermissionStatus.DENIED ? 'denied' : 'undetermined');
        setWaiting(false);
        return;
      }
      granted = true;
      setPermission('granted');
      if (!isFresh(lastFix)) {
        setWaiting(true);
        const last = await Location.getLastKnownPositionAsync({ maxAge: LAST_KNOWN_MAX_AGE_MS }).catch(
          () => null
        );
        if (last) accept(last);
        else {
          let timer: ReturnType<typeof setTimeout> | undefined;
          const current = await Promise.race([
            Location.getCurrentPositionAsync({
              accuracy: Location.Accuracy.Balanced,
              mayShowUserSettingsDialog: false,
            }),
            new Promise<null>((resolve) => {
              timer = setTimeout(() => resolve(null), FIX_WAIT_MS);
            }),
          ]).catch(() => null);
          clearTimeout(timer);
          if (current) accept(current);
        }
      }
      if (cancelled) return;
      setWaiting(false);
      void startWatch();
    })();

    return () => {
      cancelled = true;
      watch?.remove();
      appSub.remove();
    };
  }, [active, recheck]);

  const requestPermission = useCallback(() => {
    Location.requestForegroundPermissionsAsync()
      .then((result) => {
        if (result.granted) setRecheck((n) => n + 1);
        else if (!result.canAskAgain) void Linking.openSettings();
      })
      .catch((error) => console.warn('[useFreshLocation] permission request failed:', error));
  }, []);

  return { fix, permission, waiting, requestPermission };
}
