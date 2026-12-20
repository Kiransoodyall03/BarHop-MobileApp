// Visit-rule checks (MEMORY_MAP_WRAPPED_PLAN.md, Tests: deck-sim visits section).
import {
  DWELL_MS,
  fabState,
  isVisitVerified,
  needsRecentre,
  nextDwell,
  ringRadiusFor,
  shouldStopUpdates,
  type DwellState,
  type Fix,
  type VisitVenue,
} from '../../src/utils/visits';
import { check } from './harness';

const BASE = { latitude: -26.1825, longitude: 28.0012 }; // 7th Street, Melville
const M_PER_DEG_LAT = 111195;
const at = (northM: number, eastM = 0) => ({
  latitude: BASE.latitude + northM / M_PER_DEG_LAT,
  longitude: BASE.longitude + eastM / (M_PER_DEG_LAT * Math.cos((BASE.latitude * Math.PI) / 180)),
});
const venue = (key: string, northM: number, auto = true): VisitVenue => ({
  venueKey: key, name: key, ...at(northM), auto, sensitive: !auto,
});
const fix = (northM: number, min: number, accuracy = 10): Fix => ({ ...at(northM), accuracy, at: min * 60_000 });

function feed(venues: VisitVenue[], fixes: Fix[]) {
  let state: DwellState = { candidate: null };
  const due: string[] = [];
  for (const f of fixes) {
    const r = nextDwell(state, f, venues.filter((v) => v.auto));
    state = r.state;
    if (r.due && !due.includes(r.due.venueKey)) due.push(r.due.venueKey);
  }
  return { state, due };
}

export function runVisitCases(): void {
  check('visits: 14:59 min is not verified', !isVisitVerified(0, DWELL_MS - 1000, 10));
  check('visits: 51 m is not verified', !isVisitVerified(0, DWELL_MS, 51));
  check('visits: 15:00 min at 50 m is verified', isVisitVerified(0, DWELL_MS, 50));

  const min = 60_000;
  const fab = (visits: Parameters<typeof fabState>[0], now: number) => JSON.stringify(fabState(visits, now));
  check('fab: no visit tonight offers Check in', fab([], 0) === '{"kind":"checkin"}');
  check('fab: a new check-in counts down 15 min', fab([{ source: 'checkin', arrivedAt: 0 }], 0) === '{"kind":"countdown","minutes":15}');
  check('fab: 14:30 in shows 1 min', fab([{ source: 'checkin', arrivedAt: 0 }], 14.5 * min) === '{"kind":"countdown","minutes":1}');
  check('fab: 15:00 opens the camera', fab([{ source: 'checkin', arrivedAt: 0 }], 15 * min) === '{"kind":"camera"}');
  check('fab: a dwell visit opens the camera at once', fab([{ source: 'dwell', arrivedAt: 10 * min }], 11 * min) === '{"kind":"camera"}');
  check('fab: the newest check-in decides', fab([{ source: 'checkin', arrivedAt: 0 }, { source: 'checkin', arrivedAt: 20 * min }], 25 * min) === '{"kind":"countdown","minutes":10}');

  const strip = [venue('A', 0), venue('B', 20), venue('C', 40)];
  const jitter = feed(strip, [fix(0, 0), fix(18, 5), fix(25, 10), fix(5, 15)]);
  check('visits: jitter between bars 10-30 m apart keeps the candidate', jitter.due.join() === 'A', jitter.due.join());

  check('visits: two fixes 15 min apart make the visit due', feed(strip, [fix(0, 0), fix(0, 15)]).due.join() === 'A');
  check('visits: a fix 60 m away resets the dwell', feed([venue('A', 0)], [fix(0, 0), fix(60, 7), fix(0, 15)]).due.length === 0);
  check('visits: a fix with 80 m accuracy is ignored', feed([venue('A', 0)], [fix(0, 0, 80), fix(0, 15)]).due.length === 0);

  // A stay that ended unseen (tracking stopped) must not join up with one a week later.
  check('visits: a candidate a week old does not make a visit 1 min later', feed(strip, [fix(0, 0), fix(0, 7 * 1440), fix(0, 7 * 1440 + 1)]).due.length === 0);
  let s: DwellState = { candidate: null };
  for (const f of [fix(0, 0), fix(0, 200), fix(0, 215)]) {
    const r = nextDwell(s, f, strip);
    s = r.state;
    if (r.due) check('visits: after a 3 h gap the dwell starts at the new arrival', r.due.firstAt === 200 * 60_000, String(r.due.firstAt));
  }
  check('visits: after a 3 h gap the new dwell still completes', s.candidate?.firstAt === 200 * 60_000);

  const sensitive = [venue('LGBTQ', 0, false), venue('Pub', 120)];
  check(
    'visits: a dwell 20 m from an auto:false venue and 120 m from an auto one records nothing',
    feed(sensitive, [fix(20, 0), fix(20, 20)]).due.length === 0,
  );

  // A car park 170 m out: the first clear fix must not stop updates, or the user walks in unseen.
  const first = shouldStopUpdates(fix(400, 10), strip, 0, false);
  check('visits: one clear fix keeps updates', !first.stop && first.clear);
  check('visits: two clear fixes in a row stop updates', shouldStopUpdates(fix(400, 15), strip, 0, first.clear).stop);
  check('visits: a fix inside a fence resets the clear count', !shouldStopUpdates(fix(100, 15), strip, 0, true).clear);
  check('visits: an inaccurate fix keeps the clear count', shouldStopUpdates(fix(400, 15, 80), strip, 0, true).clear);
  check('visits: 2 h with nothing near stops updates', shouldStopUpdates(fix(100, 121), strip, 0, false).stop);
  check('visits: a 400 m fix leaves a 300 m ring', needsRecentre(BASE, 300, at(400)));
  check('visits: ring is at least 300 m', ringRadiusFor(BASE, [at(50)]) === 300);
}
