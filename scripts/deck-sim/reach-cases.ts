// Reach checks: a published venue near the user is reachable with no seeded district nearby.
// Plus the squad match rule.
import { REACH_KM } from '../../src/deck/config';
import { computeReach } from '../../src/deck/reach';
import type { LatLng, ReachInput } from '../../src/deck/types';
import { isVenueMatched, type Squad } from '../../src/types';
import { haversineKm } from '../../src/utils/geo';
import { JHB_DISTRICTS, offsetKm, ROSEBANK } from './fixtures';
import { check } from './harness';

const POLOKWANE: LatLng = { latitude: -23.9045, longitude: 29.4689 };
const NOW = 1_800_000_000_000;

const reachFor = (over: Partial<ReachInput>) =>
  computeReach({
    mode: 'solo', now: NOW, fix: null, storedLocation: null, permission: true, isPro: false,
    proAreaIds: [], squadDistrictIds: [], districts: JHB_DISTRICTS, ...over,
  });
const reaches = (r: ReturnType<typeof computeReach>, p: LatLng) => r.centres.some((c) => haversineKm(c, p) <= REACH_KM);

export function runReachCases(): void {
  const bar = offsetKm(POLOKWANE, 1, 90);

  const away = reachFor({ fix: { ...POLOKWANE, at: NOW } });
  check('reach: a venue next to an out-of-area user is reachable', reaches(away, bar));
  check('reach: out of area still loads the nearest district', away.districtIds.length > 0 && away.centres.some((c) => c.kind === 'district'));
  check('reach: out of area keeps its banner and ownFix false', away.banner?.kind === 'out-of-range' && !away.ownFix);

  const stored = reachFor({ storedLocation: POLOKWANE, permission: false });
  check('reach: location off reaches venues near the stored location', reaches(stored, bar) && stored.banner?.kind === 'location-off');
  check('reach: nothing stored gives the nearest district only', reachFor({ permission: false }).centres.length === 1);

  const inArea = reachFor({ fix: { ...ROSEBANK, at: NOW } });
  check('reach: in area is the own fix alone', inArea.ownFix && inArea.centres.length === 1 && !reaches(inArea, bar));

  const squad = (members: string[], likes: string[]) => ({ members, likes: { v: likes } }) as unknown as Squad;
  check('match: every member liked it', isVenueMatched(squad(['a', 'b'], ['b', 'a']), 'v'));
  check('match: the like of someone who left does not count', !isVenueMatched(squad(['a', 'b'], ['c', 'a']), 'v'));
  check('match: a lone host matches nothing', !isVenueMatched(squad(['a'], ['a']), 'v'));
}
