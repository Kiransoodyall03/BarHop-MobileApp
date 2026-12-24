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
  'firebase-functions/v2/https': { onCall: (opts, fn) => fn, onRequest: (opts, fn) => fn, HttpsError: Error },
  'firebase-functions/v2/firestore': { onDocumentCreated: (path, fn) => fn, onDocumentUpdated: (path, fn) => fn, onDocumentWritten: (path, fn) => fn },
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
{
  Module._load = (request, ...rest) => stubs[request] ?? realLoad(request, ...rest);
  const board = require(path.join(fns, 'publishLeaderboard.js'))._pure;
  const didit = require(path.join(fns, 'didit.js'))._pure;
  const { countReports } = require(path.join(fns, 'countReports.js'));
  Module._load = realLoad;

  // The week starts on Monday's night, so Sunday night still belongs to the week before.
  assert.strictEqual(board.weekKeyOf('2026-12-14'), '2026-12-14'); // a Monday
  assert.strictEqual(board.weekKeyOf('2026-12-20'), '2026-12-14'); // that Sunday
  assert.strictEqual(board.weekKeyOf('2027-01-01'), '2026-12-28'); // across the year

  const m = (ownerId, venueKey, visibility, likeCount, extra = {}) =>
    ({ ownerId, ownerName: ownerId.toUpperCase(), ownerPhoto: null, venueKey, visibility, likeCount, hidden: false, ...extra });
  const rows = board.rowsFrom([
    m('a', 'bar1', 'public', 5, { ownerName: 'New name', ownerPhoto: 'p' }),
    m('b', 'bar2', 'private', 20),
    m('c', 'bar3', 'public', 30, { hidden: true }),
    m('a', 'bar2', 'public', 1, { ownerName: 'Old name' }),
    m('d', 'bar2', 'public', 7),
    m('e', 'bar4', 'public', 0),
  ]);
  assert.deepStrictEqual(rows.venues, [{ key: 'bar2', likes: 8 }, { key: 'bar1', likes: 5 }]);
  assert.deepStrictEqual(rows.users, [{ key: 'd', name: 'D', likes: 7 }, { key: 'a', name: 'New name', photo: 'p', likes: 6 }]);

  // Didit: only Approved verifies; only a final result deletes the session.
  for (const s of ['Declined', 'In Review', 'In Progress', 'Not Started', 'Abandoned', 'Expired', 'Kyc Expired', 'approved', undefined]) {
    assert.strictEqual(didit.outcomeOf(s).verify, false, String(s));
  }
  assert.deepStrictEqual(didit.outcomeOf('Approved'), { verify: true, finished: true });
  assert.strictEqual(didit.outcomeOf('Declined').finished, true);
  assert.strictEqual(didit.outcomeOf('In Review').finished, false);

  const body = Buffer.from('{"status":"Approved"}');
  const sig = require('crypto').createHmac('sha256', 'k').update(body).digest('hex');
  const now = 1_800_000_000_000;
  assert.strictEqual(didit.validSignature(body, sig, '1800000000', 'k', now), true);
  assert.strictEqual(didit.validSignature(Buffer.from('{"status":"Declined"}'), sig, '1800000000', 'k', now), false);
  assert.strictEqual(didit.validSignature(body, sig, '1799999000', 'k', now), false); // replayed
  assert.strictEqual(didit.validSignature(body, sig, undefined, 'k', now), false);
  assert.strictEqual(didit.validSignature(body, undefined, '1800000000', 'k', now), false);
  assert.strictEqual(didit.validSignature(body, require('crypto').createHmac('sha256', '').update(body).digest('hex'), '1800000000', '', now), false); // unset secret
  assert.strictEqual(typeof countReports, 'function');
}

// ── socialPushes: who gets told what ──
async function checkSocialPushes() {
  const admin = {};
  Module._load = (request, ...rest) => (request === 'firebase-admin' ? admin : stubs[request] ?? realLoad(request, ...rest));
  for (const f of ['socialPushes.js', 'countReports.js']) delete require.cache[path.join(fns, f)]; // loaded above with an empty admin
  const { triggers, _pure: sp } = require(path.join(fns, 'socialPushes.js'));
  const { countReports } = require(path.join(fns, 'countReports.js'));
  Module._load = realLoad;

  const pending = { users: ['a', 'b'], status: 'pending', requestedBy: 'b', profiles: { b: { displayName: ' Bo\nBo ' } } };
  const accepted = { ...pending, status: 'accepted', profiles: { ...pending.profiles, a: { displayName: 'Ann' } } };
  assert.strictEqual(sp.friendshipPush(undefined, pending).to, 'a');
  assert.ok(sp.friendshipPush(undefined, pending).message.body.startsWith('Bo Bo wants'));
  assert.strictEqual(sp.friendshipPush(pending, accepted).to, 'b');
  assert.ok(sp.friendshipPush(pending, accepted).message.title.startsWith('Ann accepted'));
  assert.strictEqual(sp.friendshipPush(pending, pending), null); // a profile refresh
  assert.strictEqual(sp.friendshipPush(accepted, accepted), null);
  assert.strictEqual(sp.friendshipPush(pending, undefined), null); // declined

  const squad = (members, likes = {}) => ({ members, likes, memberNames: { c: 'Cy' } });
  const joined = sp.squadPushes(squad(['a', 'b']), squad(['a', 'b', 'c']));
  assert.deepStrictEqual(joined.map((p) => [p.to, p.actor, p.message.data.type]), [[['a', 'b'], 'c', 'squad-joined']]);
  const matched = sp.squadPushes(squad(['a', 'b'], { v: ['a'], w: ['a'] }), squad(['a', 'b'], { v: ['a', 'b'], w: ['a', 'b'] }));
  assert.deepStrictEqual(matched.map((p) => [p.actor, p.message.data.type]), [['b', 'squad-match']]); // one push for both
  assert.deepStrictEqual(sp.squadPushes(squad(['a', 'b'], { v: ['a'] }), squad(['a'], { v: ['a'] })), []); // alone is no match
  assert.deepStrictEqual(sp.squadPushes(squad(['a', 'b', 'c'], { v: ['a', 'b'] }), squad(['a', 'b'], { v: ['a', 'b'] })), []); // c left
  assert.deepStrictEqual(sp.squadPushes(squad(['a', 'b'], { v: ['a', 'b'] }), squad(['a', 'b'], { v: ['a', 'b'] })), []); // a location tick

  assert.deepStrictEqual([undefined, 0, 1, 4, 5, 12, 5000].map(sp.milestoneOf), [0, 0, 1, 1, 5, 10, 1000]);
  assert.deepStrictEqual(sp.tokensFor([
    { expoPushToken: 't1' }, { expoPushToken: 't1' }, { expoPushToken: null }, undefined,
    { expoPushToken: 't2', notify: { squad: false } }, { expoPushToken: 't3', notify: { photos: false } }, { expoPushToken: 't4', blockedUids: ['x'] },
  ], 'photos', 'x'), ['t1', 't2']);

  // The triggers themselves, on an in-memory database.
  const data = {
    'users/a': { expoPushToken: 'A' }, 'users/b': { expoPushToken: 'B' }, 'users/c': { expoPushToken: 'C', notify: { photos: false } },
    'memories/m1': { ownerId: 'a', ownerName: 'Ann', nightKey: 'n', visibility: 'friends', venueName: 'Secret Bar' },
    'friendships/a_b': { users: ['a', 'b'], status: 'accepted' }, 'friendships/a_c': { users: ['a', 'c'], status: 'accepted' },
    'friendships/a_d': { users: ['a', 'd'], status: 'pending' },
    'squads/s1': { members: ['a', 'b', 'c', 'd'] }, 'users/d': { expoPushToken: 'D', blockedUids: ['a'] },
  };
  const ref = (p) => ({ path: p, get: async () => ({ id: p.split('/')[1], data: () => data[p] }) });
  const where = (name, tests) => ({
    where: (k, op, v) => where(name, [...tests, (d) => (op === '==' ? d[k] === v : d[k].includes(v))]),
    get: async () => ({ docs: Object.entries(data).filter(([p, d]) => p.startsWith(`${name}/`) && tests.every((t) => t(d))).map(([p, d]) => ({ id: p.split('/')[1], data: () => d })) }),
  });
  admin.firestore = () => ({
    doc: ref, collection: (name) => where(name, []), getAll: (...refs) => Promise.all(refs.map((r) => r.get())),
    runTransaction: (fn) => fn({ get: (r) => r.get(), update: (r, v) => Object.assign(data[r.path], v) }),
  });
  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => (sent.push(...JSON.parse(init.body)), { ok: true, status: 200, json: async () => ({ data: [] }) });
  try {
    const post = (id) => triggers.pushMemory({ params: { id }, data: { data: () => data[`memories/${id}`] } });
    await post('m1');
    assert.deepStrictEqual(sent.map((m) => m.to), ['B']); // c opted out, d hasn't accepted, a posted it
    assert.ok(!JSON.stringify(sent).includes('Secret Bar'));
    data['memories/m2'] = { ...data['memories/m1'] };
    await post('m2'); // second photo of the night
    data['memories/m3'] = { ...data['memories/m1'], nightKey: 'n2', visibility: 'private' };
    await post('m3');
    assert.strictEqual(sent.length, 1);

    const like = () => triggers.pushLike({ params: { memoryId: 'm1', uid: 'b' } });
    data['memories/m1'].likeCount = 1;
    await like();
    await like(); // liked again after an unlike
    assert.deepStrictEqual(sent.slice(1).map((m) => [m.to, m.data.memoryId]), [['A', 'm1']]);

    // Squad chat: everyone but the sender and whoever blocked them.
    const chat = (m) => triggers.pushChat({ params: { squadId: 's1', id: 'x' }, data: { data: () => ({ senderId: 'a', senderName: 'Ann', text: '', ...m }) } });
    await chat({ text: ' hi ' });
    assert.deepStrictEqual(sent.slice(2).map((m) => [m.to, m.title, m.body, m.data]), ['B', 'C'].map((t) => [t, 'Ann', 'hi', { type: 'squad-chat', squadId: 's1' }]));
    assert.deepStrictEqual([{ kind: 'sticker' }, { kind: 'gif' }, { venueName: 'Bar' }, { venueName: 'Bar', text: 'here?' }].map((m) => sp.chatPush(m, 's').body),
      ['sent a sticker', 'sent a GIF', '📍 Bar', '📍 Bar — here?']);

    // The sender's old app already told b, whose token it could read; c is on the new app.
    sent.length = 2;
    data['squads/s1'].memberPushTokens = { a: 'A', b: 'B' };
    await chat({ text: 'hi' });
    data['squads/s1'].memberPushTokens = { b: 'B' }; // the sender updated
    await chat({ text: 'hi' });
    assert.deepStrictEqual(sent.slice(2).map((m) => m.to), ['C', 'B', 'C']);

    // Friend matches: only a new like, only accepted friends who like the same place, never the place's name.
    sent.length = 2;
    const swipe = (before, after) => triggers.pushMatch({ params: { uid: 'a' }, data: { before: { data: () => before }, after: { data: () => after } } });
    Object.assign(data, { 'userLikes/b': { venueIds: ['v1'] }, 'userLikes/c': { venueIds: ['v2'] }, 'userLikes/d': { venueIds: ['v1'] } });
    data['friendships/a_b'].profiles = { a: { displayName: 'Ann' } };
    await swipe(undefined, { venueIds: ['v1'] });
    assert.deepStrictEqual(sent.slice(2).map((m) => [m.to, m.body, m.data.type]), [['B', 'You and Ann like the same place. Tap to see it.', 'friend-match']]);
    await swipe({ venueIds: ['v1'] }, { venueIds: ['v1'], nameInChips: true }); // no new like
    await swipe({ venueIds: ['v1', 'v2'] }, { venueIds: ['v2'] }); // a rewind
    await swipe({ venueIds: ['v1'] }, undefined); // sharing switched off
    data['friendships/a_b'].profiles = { a: { expoPushToken: 'A' }, b: { expoPushToken: 'B' } };
    await swipe({ venueIds: [] }, { venueIds: ['v1'] }); // the old app told b itself
    assert.strictEqual(sent.length, 3);
    sent.length = 2; // the checks below count from here

    data['memories/m1'].likeCount = 5;
    await like();
    assert.strictEqual(sent.length, 3);

    // The admin hears about the first report only; the third hides the photo.
    let reports = 0;
    const db = admin.firestore();
    admin.firestore = () => ({ ...db, collection: (name) => (name === 'reports'
      ? { where: () => ({ count: () => ({ get: async () => ({ data: () => ({ count: reports }) }) }) }) }
      : { doc: (id) => ({ get: async () => ({ exists: `${name}/${id}` in data, data: () => data[`${name}/${id}`] }), update: async (v) => Object.assign(data[`${name}/${id}`], v) }) }) });
    admin.auth = () => ({ getUserByEmail: async () => ({ uid: 'a' }) });
    const report = (memoryId) => (reports += 1, countReports({ data: { data: () => ({ memoryId }) } }));
    await report('m1');
    await report('m1');
    assert.deepStrictEqual(sent.slice(3).map((m) => [m.to, m.data.type]), [['A', 'report']]);
    assert.ok(!data['memories/m1'].hidden);
    await report('m1');
    assert.strictEqual(data['memories/m1'].hidden, true);
    admin.auth = () => ({ getUserByEmail: async () => { throw new Error('no such user'); } });
    reports = 0;
    await report('chat~s~m'); // no admin account: nothing breaks
    assert.strictEqual(sent.length, 4);
  } finally {
    globalThis.fetch = realFetch;
  }
}

// ── getPlanRoute: who may ask, how often, and what goes to Google ────────────
async function checkPlanRoute() {
  const saved = {};
  const store = () => ({
    doc: (p) => p,
    runTransaction: (fn) => fn({ get: async (p) => ({ data: () => saved[p] }), set: (p, v) => { saved[p] = v; } }),
  });
  stubs['firebase-admin'].firestore = store;
  Module._load = (request, ...rest) => stubs[request] ?? realLoad(request, ...rest);
  const { getPlanRoute } = require(path.join(fns, 'getPlanRoute.js'));
  Module._load = realLoad;

  const sent = [];
  let reply = { routes: [{ polyline: { encodedPolyline: 'abc' }, legs: [{ duration: '165s' }, { duration: '60s' }] }] };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    sent.push(JSON.parse(init.body));
    return { ok: true, json: async () => reply };
  };
  const stop = (latitude) => ({ latitude, longitude: 28 });
  const ask = (data, uid = 'a') => getPlanRoute({ auth: uid ? { uid } : undefined, data });
  try {
    await assert.rejects(ask({ stops: [stop(1), stop(2)] }, null)); // signed out
    for (const stops of [undefined, [stop(1)], Array(13).fill(stop(1)), [stop(1), stop(91)], [stop(1), { latitude: '2', longitude: 28 }]]) {
      await assert.rejects(ask({ stops }));
    }
    assert.strictEqual(sent.length, 0); // none of those cost a call

    assert.deepStrictEqual(await ask({ stops: [stop(1), stop(2), stop(3)] }), { line: 'abc', legSeconds: [165, 60] });
    assert.strictEqual(sent[0].intermediates.length, 1);
    assert.strictEqual(sent[0].routingPreference, 'TRAFFIC_UNAWARE');
    await ask({ stops: [stop(1), stop(2)], walk: true });
    assert.strictEqual(sent[1].travelMode, 'WALK');
    assert.ok(!('routingPreference' in sent[1])); // Google refuses it on a walk

    reply = {};
    await assert.rejects(ask({ stops: [stop(1), stop(2)] })); // no route found
    saved['users/a/limits/routes'].count = 60;
    await assert.rejects(ask({ stops: [stop(1), stop(2)] })); // used up today
    assert.strictEqual(sent.length, 3);
    saved['users/a/limits/routes'].day = '2000-01-01';
    reply = { routes: [{ polyline: { encodedPolyline: 'abc' } }] };
    await ask({ stops: [stop(1), stop(2)] }); // a new day starts again
    assert.strictEqual(saved['users/a/limits/routes'].count, 1);
  } finally {
    globalThis.fetch = realFetch;
  }
}

checkSocialPushes().then(checkPlanRoute).then(
  () => console.log('check-functions: all assertions passed'),
  (error) => {
    console.error(error);
    process.exit(1);
  }
);
