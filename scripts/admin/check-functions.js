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
{
  Module._load = (request, ...rest) => stubs[request] ?? realLoad(request, ...rest);
  const wr = require(path.join(fns, 'publishWrapped.js'))._pure;
  Module._load = realLoad;
  const at = (nightKey, hhmm) => {
    // hh:mm SAST on the evening of nightKey; hours < 05 fall on the next calendar day.
    const [h, m] = hhmm.split(':').map(Number);
    return Date.parse(`${nightKey}T00:00:00Z`) - 2 * 3600e3 + ((h < 5 ? h + 24 : h) * 60 + m) * 60e3;
  };
  const v = (ownerId, venueKey, nightKey, hhmm, extra = {}) =>
    ({ ownerId, venueKey, venueName: venueKey.toUpperCase(), nightKey, arrivedAt: at(nightKey, hhmm), squadId: null, ...extra });
  const friendship = (acceptedAt) => ({
    status: 'accepted', acceptedAt,
    profiles: { me: { displayName: 'Me' }, fr: { displayName: 'Friend', photoURL: 'p' }, st: { displayName: 'Stranger' } },
  });

  const visits = [
    v('me', 'bar1', '2026-11-06', '22:00'),
    v('me', 'bar1', '2026-11-13', '23:30'),
    v('me', 'bar2', '2026-11-20', '01:30'),
    v('me', 'secret', '2026-11-21', '22:00'), // hidden venue
    v('fr', 'bar1', '2026-11-06', '22:30'),
    v('fr', 'bar1', '2026-11-13', '23:00'),
    v('late', 'bar1', '2026-11-06', '22:15'), // the only overlap predates that friendship
    v('old', 'bar1', '2026-11-13', '22:40'), // accepted from 1.3.0 (no acceptedAt) after this night
    v('late', 'bar3', '2026-11-28', '22:00'),
    v('fr', 'secret', '2026-11-21', '22:30'),
    v('fr', 'bar2', '2026-11-27', '22:00'),
    v('me', 'bar1', '2026-11-25', '22:00', { nightKey: '2026-11-24' }), // nightKey doesn't match arrivedAt: dropped
  ];
  const memories = [
    { id: 'mine', ownerId: 'me', venueKey: 'bar1', nightKey: '2026-11-06', visibility: 'public', likeCount: 3 },
    { id: 'mine-private', ownerId: 'me', venueKey: 'bar1', nightKey: '2026-11-13', visibility: 'private', likeCount: 50 },
    { id: 'friends-photo', ownerId: 'fr', venueKey: 'bar1', nightKey: '2026-11-06', visibility: 'public', likeCount: 99 },
  ];
  const built = wr.buildWrapped({
    period: '2026-11', annual: false, visits, memories,
    hiddenByUid: { me: { venues: ['secret'] } },
    friendships: {
      fr_me: friendship(Date.parse('2026-11-01T00:00:00Z')),
      late_me: friendship(Date.parse('2026-12-01T00:00:00Z')),
      me_old: { status: 'accepted', updatedAt: Date.parse('2026-11-25T00:00:00Z'), profiles: { old: { displayName: 'Old client' } } },
    },
  });
  const me = built.me;
  assert.strictEqual(me.nights, 3); // hidden venue and the mismatched visit are left out
  assert.deepStrictEqual(me.topVenues[0], { venueKey: 'bar1', name: 'BAR1', nights: 2, nightKeys: ['2026-11-06', '2026-11-13'] });
  assert.deepStrictEqual(me.topPhoto, { memoryId: 'mine' }); // own and public, never a friend's or a private one
  assert.deepStrictEqual(me.crew.map((c) => c.uid), ['fr']); // 'late' became a friend after the shared night; 'old' too, by updatedAt
  assert.strictEqual(me.deep.latestArrival, '01:30'); // 01:30 counts as later than 23:30
  // My hidden 'secret' night stays in the friend's own stats, but never makes me their crew for it.
  assert.strictEqual(built.fr.nights, 4);
  assert.deepStrictEqual(built.fr.crew.map((c) => c.uid), ['me']);
  assert.ok(!('persona' in me));

  // Persona order and Night Owl on the night clock.
  assert.strictEqual(wr.personaOf({ nights: 4, topVenueNights: 2, distinctVenues: 2, visitCount: 4, lateArrivals: 0, squadNights: 0 }), 'The Regular');
  assert.strictEqual(wr.personaOf({ nights: 6, topVenueNights: 1, distinctVenues: 6, visitCount: 6, lateArrivals: 6, squadNights: 0 }), 'The Explorer');
  const owl = wr.buildWrapped({
    period: '2027', annual: true,
    visits: [v('ow', 'a', '2027-03-05', '00:30'), v('ow', 'b', '2027-03-12', '01:30'), v('ow', 'a', '2027-03-19', '21:00')],
    memories: [], hiddenByUid: {}, friendships: {},
  }).ow;
  assert.strictEqual(owl.persona, 'The Night Owl');
  assert.strictEqual(owl.percentiles, null); // fewer than 30 active users

  // Percentiles: 30 users with 1..30 nights; ties share a value.
  const values = Array.from({ length: 30 }, (_, i) => i + 1);
  assert.strictEqual(wr.percentileRank(values, 30), 29 / 30);
  const tied = [...values.slice(0, 28), 29, 29]; // two users tied on 29 nights
  assert.strictEqual(wr.percentileRank(tied, 29), 28 / 30);

  // A hidden NIGHT leaves my stats, my crew, and the crew of a friend whose only overlap it was.
  const hid = wr.buildWrapped({
    period: '2026-11', annual: false,
    visits: [
      v('me', 'bar1', '2026-11-06', '22:00'), v('me', 'bar1', '2026-11-13', '22:00'), v('me', 'bar2', '2026-11-20', '22:00'),
      v('pal', 'bar2', '2026-11-20', '22:30'), v('pal', 'bar3', '2026-11-27', '22:00'), // only overlap: the night I hide
    ],
    memories: [], hiddenByUid: { me: { nights: ['2026-11-20'] } },
    friendships: { me_pal: { status: 'accepted', acceptedAt: 0, profiles: { me: { displayName: 'Me' }, pal: { displayName: 'Pal' } } } },
  });
  assert.strictEqual(hid.me.nights, 2);
  assert.deepStrictEqual(hid.me.nightKeys, ['2026-11-06', '2026-11-13']);
  assert.deepStrictEqual(hid.me.topVenues.map((x) => x.venueKey), ['bar1']);
  assert.deepStrictEqual(hid.me.crew, []);
  assert.deepStrictEqual(hid.pal.crew, []);
  assert.deepStrictEqual(me.topVenues[0].nightKeys, ['2026-11-06', '2026-11-13']); // lets the phone drop a night hidden later
  assert.deepStrictEqual(me.crew[0].nightKeys, ['2026-11-06', '2026-11-13']);
  assert.strictEqual(wr.percentileRank(values.slice(0, 29), 29), null);

  // Venue info: a claimed venue's own name and image beat its stub's; no photo -> null;
  // an unknown venue keeps the name from its visits.
  const info = wr.venueInfoMap(
    [{ venues: [{ placeId: 'bar1', name: 'Stub One', photoUrl: 'stub1' }, { placeId: 'bar2', name: 'Bar Two', photoUrl: 'stub2' }, { placeId: 'bar3', name: 'Bar Three' }] }],
    [{ id: 'doc9', placeId: 'bar1', name: 'Renamed One', images: ['', 'own1'] }, { id: 'lonely', name: 'Lonely', images: ['own-lonely'] }],
  );
  const withInfo = wr.withVenueInfo({ me: { topVenues: [{ venueKey: 'bar1', name: 'Old' }, { venueKey: 'bar2', name: 'Old' }, { venueKey: 'bar3', name: 'Old' }, { venueKey: 'lonely', name: 'Old' }, { venueKey: 'gone', name: 'Kept' }] } }, info);
  assert.deepStrictEqual(withInfo.me.topVenues.map((x) => x.photo), ['own1', 'stub2', null, 'own-lonely', null]);
  assert.deepStrictEqual(withInfo.me.topVenues.map((x) => x.name), ['Renamed One', 'Bar Two', 'Bar Three', 'Lonely', 'Kept']);

  // Minimum 2 nights for a Wrapped.
  assert.deepStrictEqual(wr.buildWrapped({ period: '2026-11', annual: false, visits: [v('one', 'a', '2026-11-06', '22:00')], memories: [], hiddenByUid: {}, friendships: {} }), {});

  // Which periods each run builds (10:00 SAST = 08:00 UTC).
  assert.deepStrictEqual(wr.periodsFor(Date.UTC(2027, 0, 1, 8)), [{ period: '2026-12', push: true, teaser: false }]);
  assert.deepStrictEqual(wr.periodsFor(Date.UTC(2027, 10, 9, 8)), [{ period: '2027-10', push: false, teaser: false }]);
  assert.deepStrictEqual(wr.periodsFor(Date.UTC(2027, 10, 8, 8)), []); // the 8th builds nothing now
  assert.deepStrictEqual(wr.periodsFor(Date.UTC(2026, 11, 9, 8)), [{ period: '2026-11', push: false, teaser: false }]); // no 2026 annual
  assert.deepStrictEqual(wr.periodsFor(Date.UTC(2027, 11, 1, 8)), [{ period: '2027-11', push: true, teaser: true }]);
  assert.deepStrictEqual(wr.periodsFor(Date.UTC(2027, 11, 9, 8)).map((r) => r.period), ['2027-11', '2027']);
  assert.deepStrictEqual(wr.periodsFor(Date.UTC(2027, 11, 10, 8)), []);
  assert.deepStrictEqual(wr.nightRange('2027'), ['2027-01-01', '2027-12-08']);
}

// ── Memory Map + Wrapped, slice B asserts (countReports, publishLeaderboard, Didit, getItineraryRoute) ──

console.log('check-functions: all assertions passed');
