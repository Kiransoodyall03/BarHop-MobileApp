// check-functions.js — offline self-check for the staged Night Engine functions.
//
// Runs anywhere with plain Node: firebase-functions and firebase-admin are
// stubbed, nothing touches Firebase, no credentials needed.
//
//    node scripts/admin/check-functions.js
//
// Covers the pure parts of cloud-functions/publishVenuePopularity.js (night
// key, peak window, banding, min-swiper clamp) and refreshDistrictVenues.js
// (enrichment mapping, LGBTQ+ flag, gay bar/club aliases).

const assert = require('assert');
const Module = require('module');
const path = require('path');

// Minimal stand-ins for the two Firebase packages the functions require at load.
const stubs = {
  'firebase-functions/v2/scheduler': { onSchedule: (opts, fn) => fn },
  'firebase-functions/params': {
    defineSecret: () => ({ value: () => '' }),
    defineString: (n, o) => ({ value: () => o.default }),
    defineBoolean: (n, o) => ({ value: () => o.default }),
    defineInt: (n, o) => ({ value: () => o.default }),
  },
  'firebase-functions/v2': { logger: console },
  'firebase-admin': {},
};
const realLoad = Module._load;
Module._load = (request, ...rest) => stubs[request] ?? realLoad(request, ...rest);

const fns = path.join(__dirname, '..', '..', 'cloud-functions');
const pop = require(path.join(fns, 'publishVenuePopularity.js'))._pure;
const fsq = require(path.join(fns, 'refreshDistrictVenues.js'))._pure;
Module._load = realLoad;

// ── Night key: rolls over at 05:00 SAST (03:00 UTC) ─────────────────────────
assert.strictEqual(pop.nightKeyOf(Date.UTC(2026, 10, 27, 2, 59)), '2026-11-26'); // Fri 04:59 SAST
assert.strictEqual(pop.nightKeyOf(Date.UTC(2026, 10, 27, 3, 0)), '2026-11-27'); // Fri 05:00 SAST
assert.strictEqual(pop.nightStartMs('2026-11-27'), Date.UTC(2026, 10, 27, 3, 0));

// ── Peak window: Thu 17:00 → Sun 03:00 SAST ─────────────────────────────────
assert.strictEqual(pop.isPeak(Date.UTC(2026, 10, 26, 14, 59)), false); // Thu 16:59
assert.strictEqual(pop.isPeak(Date.UTC(2026, 10, 26, 15, 0)), true); // Thu 17:00
assert.strictEqual(pop.isPeak(Date.UTC(2026, 10, 29, 0, 59)), true); // Sun 02:59
assert.strictEqual(pop.isPeak(Date.UTC(2026, 10, 29, 1, 0)), false); // Sun 03:00
assert.strictEqual(pop.isPeak(Date.UTC(2026, 10, 30, 20, 0)), false); // Mon 22:00

// ── Min distinct swipers: default 5, never below 3 ──────────────────────────
assert.strictEqual(pop.clampMinSwipers(1), 3);
assert.strictEqual(pop.clampMinSwipers(8), 8);
assert.strictEqual(pop.clampMinSwipers('nope'), 5);

// ── Banding ──────────────────────────────────────────────────────────────────
{
  const tonight = { a: 10, b: 5, c: 4, d: 2 };
  const lastNight = { c: 6, e: 3 };
  const { scores, trending } = pop.bandScores(tonight, lastNight, 5);
  // d (2) and e (3) never reach 5 in one night; c qualifies on last night alone.
  assert.deepStrictEqual(Object.keys(scores).sort(), ['a', 'b', 'c']);
  assert.strictEqual(scores.a, 100);
  assert.ok(Object.values(scores).every((s) => s >= 5 && s <= 100 && s % 5 === 0));
  // c: 4 + 6 = 10 ties a, so both top out.
  assert.strictEqual(scores.c, 100);
  assert.ok(scores.b < scores.a);
  // Trending is tonight's qualifiers only, busiest first.
  assert.deepStrictEqual(trending, ['a', 'b']);
  assert.deepStrictEqual(pop.bandScores({}, {}, 5), { scores: {}, trending: [] });
}
assert.ok(pop.shardOf('abc') >= 0 && pop.shardOf('abc') < 16);

// ── Foursquare stub mapping ─────────────────────────────────────────────────
const place = {
  fsq_place_id: 'p1',
  name: 'Rainbow Room',
  latitude: -26.1,
  longitude: 28.0,
  categories: [{ name: 'Gay Bar' }],
  rating: 8.7,
  popularity: 0.93,
  price: 2,
  hours: {
    regular: [
      { day: 5, open: '1700', close: '+0200' },
      { day: 6, open: '1200', close: '1500' },
      { day: 6, open: '1800', close: '0400' },
    ],
  },
};
{
  const plain = fsq.toStubVenue(place, false);
  assert.deepStrictEqual(plain.categories, ['bar']); // gay bar → bar
  assert.strictEqual(plain.lgbtqFriendly, true); // flag set with enrichment off
  assert.ok(!('rating' in plain) && !('hours' in plain) && !('priceTier' in plain));

  const rich = fsq.toStubVenue(place, true);
  assert.strictEqual(rich.rating, 4.4); // 8.7 / 2, one decimal
  assert.strictEqual(rich.ratingSource, 'foursquare');
  assert.strictEqual(rich.fsqPopularity, 0.93);
  assert.strictEqual(rich.priceTier, 2);
  assert.deepStrictEqual(rich.hours.friday, { open: '17:00', close: '02:00', closed: false });
  assert.deepStrictEqual(rich.hours.saturday, { open: '12:00', close: '04:00', closed: false });
  assert.deepStrictEqual(rich.hours.monday, { open: '', close: '', closed: true });

  const club = fsq.toStubVenue({ ...place, categories: [{ name: 'Gay Club' }], rating: 11, price: 7, hours: {} }, true);
  assert.deepStrictEqual(club.categories, ['club']);
  assert.ok(!('rating' in club) && !('priceTier' in club) && !('hours' in club)); // bad values dropped
  assert.ok(Object.values(rich).every((v) => v !== undefined)); // Firestore never sees undefined

  const pub = fsq.toStubVenue({ ...place, categories: [{ name: 'Pub' }] }, false);
  assert.ok(!('lgbtqFriendly' in pub)); // omitted, never false
}

// ── Memory Map + Wrapped, slice A asserts (publishWrapped) ──

// ── Memory Map + Wrapped, slice B asserts (countReports, publishLeaderboard, Didit, getItineraryRoute) ──

console.log('check-functions: all assertions passed');
