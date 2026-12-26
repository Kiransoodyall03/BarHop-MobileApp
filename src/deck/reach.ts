// Reach centres, district set and banner from a fix, stored location, Pro
// areas or squad districts. PURE. Owner: C1 (DATA SERVICES).

import { haversineKm } from '../utils/geo';
import { REACH_KM } from './config';
import type { LatLng, Reach, ReachCentre, ReachInput } from './types';

/** Used only when no location was ever stored (Johannesburg CBD). */
export const DEFAULT_CENTRE: LatLng = { latitude: -26.2041, longitude: 28.0473 };

/** A fix is fresh under this age; a build waits up to FIX_WAIT_MS for one. */
export const FRESH_FIX_MS = 30 * 60 * 1000;
/** A fix under this age is still usable, with the stale-location banner. */
export const USABLE_FIX_MS = 24 * 60 * 60 * 1000;
export const FIX_WAIT_MS = 10 * 1000;

type District = ReachInput['districts'][number];

const districtCentre = (d: District): ReachCentre => ({
  latitude: d.center.latitude,
  longitude: d.center.longitude,
  kind: 'district',
  districtId: d.id,
});

const pointCentre = (p: LatLng, kind: ReachCentre['kind']): ReachCentre => ({
  latitude: p.latitude,
  longitude: p.longitude,
  kind,
  districtId: null,
});

/**
 * Plan 1d table as BRIEF 4.8 tabulates it (centres, ownFix and banner per case), plus the
 * user's own point beside the fallback district, so a published venue near them is reachable
 * where no district is seeded.
 * districtIds = every district whose centre lies within REACH_KM + its radius of any centre.
 */
export function computeReach(input: ReachInput): Reach {
  const { districts, fix, now } = input;

  const result = (centres: ReachCentre[], ownFix: boolean, banner: Reach['banner']): Reach => {
    // Nearest first, so the first-district-wins stub dedupe keeps nearer copies.
    const ranked = districts
      .map((d) => ({
        id: d.id,
        km: Math.min(...centres.map((c) => haversineKm(c, d.center))),
        limit: REACH_KM + d.radiusM / 1000,
      }))
      .filter((r) => r.km <= r.limit)
      .sort((a, b) => a.km - b.km);
    return { centres, districtIds: ranked.map((r) => r.id), ownFix, banner };
  };

  const known = (ids: readonly string[]) => districts.filter((d) => ids.includes(d.id));
  const squadDistricts = input.mode === 'squad' ? known(input.squadDistrictIds) : [];
  if (squadDistricts.length) return result(squadDistricts.map(districtCentre), false, null);
  const proDistricts = input.mode === 'solo' && input.isPro ? known(input.proAreaIds) : [];
  if (proDistricts.length) return result(proDistricts.map(districtCentre), false, null);

  const age = fix ? now - fix.at : Infinity;
  const usableFix = input.permission && fix && age < USABLE_FIX_MS ? fix : null;
  const home = input.storedLocation ?? DEFAULT_CENTRE;

  if (!districts.length) {
    return usableFix
      ? result([pointCentre(usableFix, 'fix')], true, null)
      : result([pointCentre(home, 'district')], false, null);
  }

  const nearest = (p: LatLng) =>
    districts
      .map((d) => ({ d, km: haversineKm(p, d.center) }))
      .reduce((best, r) => (r.km < best.km ? r : best));

  if (usableFix) {
    const near = nearest(usableFix);
    const fresh = age < FRESH_FIX_MS;
    if (near.km <= REACH_KM) {
      return result(
        [pointCentre(usableFix, 'fix')],
        true,
        fresh ? null : { kind: 'stale-location', districtName: null }
      );
    }
    return result([pointCentre(usableFix, 'fix'), districtCentre(near.d)], false, {
      kind: 'out-of-range',
      districtName: near.d.name,
      km: fresh ? near.km : null,
    });
  }

  const near = nearest(home);
  return result(
    [...(input.storedLocation ? [pointCentre(home, 'district')] : []), districtCentre(near.d)],
    false,
    input.permission
      ? { kind: 'out-of-range', districtName: near.d.name, km: null }
      : { kind: 'location-off', districtName: near.d.name, canPickAreas: input.isPro }
  );
}
