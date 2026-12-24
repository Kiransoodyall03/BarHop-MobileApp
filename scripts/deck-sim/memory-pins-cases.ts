// Memory map checks: which venues are lit, and which are only pointed out.
import { unlitVenues, venuePins } from '../../src/utils/memoryPins';
import { decodePolyline } from '../../src/utils/geo';
import { check } from './harness';

const venue = (venueKey: string, latitude: number, auto = true) => ({ venueKey, latitude, longitude: 28, auto });
const photo = (id: string, venueKey: string, nightKey: string, seconds: number | null) => ({
  id, venueKey, nightKey, createdAt: seconds === null ? null : { seconds, nanoseconds: 0 },
});

export function runMemoryPinCases(): void {
  const venues = [venue('old', -26), venue('lit', -26.01), venue('far', -26.5), venue('near', -26.02), venue('secret', -26, false)];
  const dup = photo('b', 'lit', 'T', 20);
  const pins = venuePins(
    [photo('a', 'lit', 'T', 10), dup, dup, photo('c', 'lit', 'T', null), photo('d', 'old', 'Y', 5), photo('e', 'gone', 'T', 5)],
    venues, 'T',
  );
  check('pins: lit venue first, unlisted venue left out', pins.map((p) => p.venue.venueKey).join() === 'lit,old');
  check('pins: a photo from two lists counts once', pins[0].tonight === 3);
  check('pins: newest first, one still saving is newest', pins[0].photos.map((m) => m.id).join() === 'c,b,a');
  check("pins: last night's photo does not light a venue", pins[1].tonight === 0);
  const unlit = (max: number) => unlitVenues(venues, pins, { latitude: -26, longitude: 28 }, max).map((v) => v.venueKey).join();
  check('pins: unlit venues nearest first, never a hidden or sensitive one', unlit(9) === 'near,far');
  check('pins: unlit venues are capped', unlit(1) === 'near');
  // The example from Google's own polyline docs.
  const line = decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@').map((p) => [p.latitude, p.longitude].join()).join(' ');
  check('route: decodes a Google polyline', line === '38.5,-120.2 40.7,-120.95 43.252,-126.453', line);
}
