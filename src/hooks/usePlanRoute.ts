import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase/config';
import { decodePolyline, estimateTravel, type LatLng } from '../utils/geo';

export interface PlanRoute {
  /** Along the streets, from the first stop to the last. */
  points: LatLng[];
  /** Travel time to each next stop, in stop order. */
  legSeconds: number[];
  /** Every hop is walkable, so this is a walking route. */
  walk: boolean;
}

const MAX_STOPS = 12; // getPlanRoute's own limit
// Kept while the app is open and never saved: Google's terms don't allow storing travel times.
const cache = new Map<string, Promise<PlanRoute>>();

function load(key: string, stops: LatLng[]): Promise<PlanRoute> {
  const known = cache.get(key);
  if (known) return known;
  const walk = stops.slice(1).every((stop, i) => estimateTravel(stops[i], stop).mode === 'walk');
  const route = httpsCallable<{ stops: LatLng[]; walk: boolean }, { line: string; legSeconds: number[] }>(functions, 'getPlanRoute', {
    timeout: 12_000,
  })({ stops, walk }).then(({ data }) => ({ points: decodePolyline(data.line), legSeconds: data.legSeconds, walk }));
  cache.set(key, route);
  route.catch(() => cache.delete(key)); // tried again the next time the map opens
  return route;
}

/**
 * The street route between a plan's stops. Null until it arrives, when it
 * fails, and on iPhone: Google's terms don't allow its routes on Apple Maps.
 */
export function usePlanRoute(stops: LatLng[], active: boolean): PlanRoute | null {
  const [loaded, setLoaded] = useState<{ key: string; route: PlanRoute } | null>(null);
  const wanted = Platform.OS === 'android' && stops.length >= 2 && stops.length <= MAX_STOPS;
  const key = wanted ? JSON.stringify(stops.map((s) => [s.latitude, s.longitude])) : '';

  useEffect(() => {
    if (!active || !key) return;
    let live = true;
    const points = (JSON.parse(key) as [number, number][]).map(([latitude, longitude]) => ({ latitude, longitude }));
    load(key, points).then(
      (route) => live && setLoaded({ key, route }),
      (error) => console.warn('[usePlanRoute] using straight lines:', error)
    );
    return () => {
      live = false;
    };
  }, [active, key]);

  return loaded && loaded.key === key ? loaded.route : null; // never the route of an older plan
}
