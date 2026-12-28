import { useEffect, useReducer, useState } from 'react';
import { fetchLinkedVenues } from '../services/venueService';
import type { VenueWithId } from '../types';

/** Venues by id: undefined while loading or offline, null when no longer on BarHop. */
export function useLinkedVenues(ids: string[], districtIds: string[] = []) {
  const [venues, setVenues] = useState<Record<string, VenueWithId | null>>({});
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useReducer((n: number) => n + 1, 0);
  const key = JSON.stringify([[...new Set(ids)].sort(), districtIds]);

  useEffect(() => {
    const [wanted, districts] = JSON.parse(key) as [string[], string[]];
    if (!wanted.length) return;
    let alive = true;
    setFailed(false);
    fetchLinkedVenues(wanted, districts).then(
      (found) => alive && setVenues(found),
      (error) => {
        console.warn('[useLinkedVenues] venues failed to load:', error);
        if (alive) setFailed(true);
      }
    );
    return () => {
      alive = false;
    };
  }, [key, attempt]);

  return { venues, failed, retry };
}
