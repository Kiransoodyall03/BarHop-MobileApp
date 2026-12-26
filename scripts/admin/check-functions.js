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

class HttpsError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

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
  'firebase-functions/v2/https': { onCall: (opts, fn) => fn, onRequest: (opts, fn) => fn, HttpsError },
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
    const saved = {}; // the report's own document
    admin.firestore = () => ({ ...db, runTransaction: (fn) => fn({ get: (r) => r.get(), set: (r, v) => { data[r.path] = v; } }), collection: (name) => (name === 'reports'
      ? { where: () => ({ count: () => ({ get: async () => ({ data: () => ({ count: reports }) }) }) }) }
      : { doc: (id) => ({ get: async () => ({ exists: `${name}/${id}` in data, data: () => data[`${name}/${id}`] }), update: async (v) => Object.assign(data[`${name}/${id}`], v) }) }) });
    admin.auth = () => ({ getUserByEmail: async () => ({ uid: 'a' }) });
    const report = (memoryId) => (reports += 1, countReports({ data: { data: () => ({ memoryId }), ref: { update: async (v) => Object.assign(saved, v) } } }));
    const pushAgain = () => { data['adminState/reportPush'].at -= 11 * 60e3; };
    await report('m1');
    await report('m1');
    assert.deepStrictEqual(sent.slice(3).map((m) => [m.to, m.data.type]), [['A', 'report']]);
    assert.ok(!data['memories/m1'].hidden);
    await report('m1');
    assert.strictEqual(data['memories/m1'].hidden, true);
    assert.strictEqual(data['memories/m1'].hiddenBySuspend, false); // so restoring its owner keeps it hidden

    // The real message sits next to what the reporter typed; a burst of reports is one push.
    reports = 0;
    data['squads/s1/messages/x'] = { senderId: 'b', text: 'really hi' };
    await report('chat~s1~x');
    assert.deepStrictEqual(saved, { actualText: 'really hi', actualSenderId: 'b' });
    assert.strictEqual(sent.length, 4);
    pushAgain();
    reports = 0;
    await report('chat~s1~gone');
    assert.deepStrictEqual(saved, { actualText: null, actualSenderId: null });
    assert.strictEqual(sent.length, 5);
    pushAgain();
    reports = 2;
    await report('user~b'); // a person has no photo to hide
    reports = 0;
    await report('user~b');
    assert.strictEqual(sent.at(-1).title, 'New person report');
    assert.strictEqual(sent.length, 6);
    pushAgain();
    admin.auth = () => ({ getUserByEmail: async () => { throw new Error('no such user'); } });
    reports = 0;
    await report('chat~s~m'); // no admin account: nothing breaks
    assert.strictEqual(sent.length, 6);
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

// Users write their own itinerary stops: an id that is no single path segment once stopped every run.
async function checkItineraryStops() {
  const ids = ['stub:4b05', 'a/b', '', '.', '__x__', 'x'.repeat(129), null, 7, 'AbC_1-2'];
  const doc = { id: 'me', data: () => ({ updatedAt: { toMillis: () => 5 }, stops: [null, ...ids.map((venueId) => ({ venueId }))] }) };
  const query = { where: () => query, orderBy: () => query, limit: () => query, get: async () => ({ docs: [doc], size: 1 }) };
  stubs['firebase-admin'].firestore = { Timestamp: { fromMillis: (ms) => ms } };
  const events = await pop.readItineraryEvents({ collection: () => query }, 0, 9);
  assert.deepStrictEqual(events.map((e) => e.venueId), ['stub:4b05', 'AbC_1-2']);
}

// ── refreshDistrictVenues: out of credits keeps the old photos, and a dead run fails ──
async function checkDistrictRefresh() {
  const data = {
    'districts/d1': { name: 'D1', active: true, center: { latitude: 1, longitude: 2 }, radiusM: 100 },
    'districtVenues/d1': { venues: [{ placeId: 'p1', photoUrl: 'old.jpg' }] },
  };
  const admin = stubs['firebase-admin'];
  admin.firestore = Object.assign(() => memoryDb(data), {
    Timestamp: { now: () => ({ toMillis: () => 0 }), fromMillis: (ms) => ms },
    FieldValue: { increment: (n) => n, serverTimestamp: () => 0 },
  });
  Module._load = (request, ...rest) => stubs[request] ?? realLoad(request, ...rest);
  const { refreshDistrictVenues } = require(path.join(fns, 'refreshDistrictVenues.js'));
  Module._load = realLoad;
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => (String(url).includes('photos')
      ? { ok: false, status: 429, text: async () => 'no credits' }
      : { ok: true, status: 200, json: async () => ({ results: [place, { ...place, fsq_place_id: 'p2' }] }) });
    await refreshDistrictVenues();
    assert.deepStrictEqual(data['districtVenues/d1'].venues.map((v) => v.photoUrl), ['old.jpg', undefined]);
    globalThis.fetch = async () => ({ ok: false, status: 401, text: async () => 'bad key' });
    await assert.rejects(refreshDistrictVenues(), /districts failed/);
    assert.strictEqual(data['districtVenues/d1'].venues[0].photoUrl, 'old.jpg');
  } finally {
    globalThis.fetch = realFetch;
  }
}

const DOC_ID = '__name__';
const GONE = Symbol('delete');

/** An in-memory Firestore: just the calls adminAction, deleteAccount and the refresh make. */
function memoryDb(data) {
  let added = 100; // three digits, so the logs keep their order
  const write = (p, v) => {
    const next = { ...data[p] };
    for (const [k, value] of Object.entries(v)) {
      if (value === GONE) delete next[k];
      else next[k] = value;
    }
    data[p] = next;
  };
  const snap = (p) => ({ id: p.split('/').pop(), ref: ref(p), exists: p in data, data: () => data[p], get: (k) => data[p][k] });
  const ref = (p) => ({
    path: p, get: async () => snap(p),
    set: async (v, options) => { if (!options?.merge) delete data[p]; write(p, v); },
    update: async (v) => { if (!(p in data)) throw new Error(`no ${p}`); write(p, v); },
  });
  const inCollection = (name) => (p) => p.startsWith(`${name}/`) && p.split('/').length === name.split('/').length + 1;
  const query = (match, tests) => ({
    where: (k, op, v) => query(match, [...tests, (p) => {
      const value = k === DOC_ID ? p.split('/').pop() : data[p][k];
      return op === '==' ? value === v : op === 'array-contains' ? (value || []).includes(v) : op === '>=' ? value >= v : value < v;
    }]),
    limit: () => query(match, tests), select: () => query(match, tests),
    get: async () => {
      const docs = Object.keys(data).filter((p) => match(p) && tests.every((t) => t(p))).map(snap);
      return { docs, empty: !docs.length, forEach: (fn) => docs.forEach(fn) };
    },
  });
  return {
    doc: ref,
    collection: (name) => ({ ...query(inCollection(name), []), doc: (id) => ref(`${name}/${id}`), add: async (v) => write(`${name}/${added += 1}`, v) }),
    collectionGroup: (name) => query((p) => p.split('/').at(-2) === name, []),
    runTransaction: (fn) => fn({ get: (r) => r.get(), update: (r, v) => { write(r.path, v); }, set: (r, v) => { data[r.path] = v; } }),
    bulkWriter: () => ({ update: (r, v) => r.update(v), delete: async (r) => { delete data[r.path]; }, close: async () => {} }),
    recursiveDelete: async (r) => { for (const p of Object.keys(data)) if (p === r.path || p.startsWith(`${r.path}/`)) delete data[p]; },
  };
}

// ── adminAction: who may act, what each action changes, and what it logs ─────
async function checkAdminAction() {
  const card = { ownerId: 'own', name: 'Club', address: '1 Road', latitude: -26, longitude: 28, images: ['a.jpg'], placeId: 'p1', published: false, verified: false, subscriptionTier: 'trial' };
  const data = {
    'venues/v1': { ...card }, 'venues/draft': { ownerId: 'own', name: 'Draft', images: [], subscriptionTier: 'pro' },
    'venues/copy': { ...card, ownerId: 'fake', subscriptionTier: 'pro' },
    'users/own': { subscriptionTier: 'pro', businessRole: 'Owner' }, 'users/pal': {}, 'users/boss': {},
    'memories/pub': { ownerId: 'own', visibility: 'public', hidden: false },
    'memories/bad': { ownerId: 'own', visibility: 'public', hidden: true }, // hidden by reports, before any suspension
    'memories/fri': { ownerId: 'own', visibility: 'friends', hidden: false },
    'memories/pub/likes/pal': {}, 'visits/pal_x': {}, 'visits/palm_x': {}, 'squads/s': { members: ['z'], removedUids: ['pal'] },
  };
  const db = memoryDb(data);
  const login = {};
  const files = [];
  const users = { own: 'own@x.test', pal: 'pal@x.test', boss: 'kiransoodyall03@gmail.com' };
  const found = (uid) => {
    if (!users[uid]) throw Object.assign(new Error('none'), { code: 'auth/user-not-found' });
    return { uid, email: users[uid] };
  };
  const admin = {
    firestore: Object.assign(() => db, { FieldValue: { serverTimestamp: () => 'now' } }),
    auth: () => ({
      getUser: async (uid) => found(uid),
      getUserByEmail: async (email) => found(Object.keys(users).find((uid) => users[uid] === email)),
      updateUser: async (uid, v) => { login[uid] = { ...login[uid], ...v }; },
      revokeRefreshTokens: async (uid) => { login[uid].revoked = true; },
      deleteUser: async (uid) => { delete users[uid]; },
    }),
    storage: () => ({ bucket: () => ({ file: (p) => ({ delete: async () => { files.push(p); } }), deleteFiles: async () => {} }) }),
  };
  const adminFirestore = { FieldPath: { documentId: () => DOC_ID }, FieldValue: { delete: () => GONE, arrayRemove: () => [] } };
  Module._load = (request, ...rest) => (request === 'firebase-admin' ? admin : request === 'firebase-admin/firestore' ? adminFirestore : stubs[request] ?? realLoad(request, ...rest));
  for (const f of ['socialPushes.js', 'countReports.js', 'deleteAccount.js', 'adminAction.js']) delete require.cache[path.join(fns, f)];
  const { adminAction, onVenueWrite } = require(path.join(fns, 'adminAction.js'));
  Module._load = realLoad;

  const token = { email: users.boss, email_verified: true };
  const run = (input, auth = { uid: 'boss', token }) => adminAction({ auth, data: input });
  const logs = () => Object.entries(data).filter(([p]) => p.startsWith('adminLog/')).map(([, d]) => d);
  const refused = async (input, code) => {
    const before = logs().length;
    await assert.rejects(run(input), { code });
    assert.strictEqual(logs().length, before + 1); // a refusal is logged too
    assert.strictEqual(logs().at(-1).ok, false);
  };
  const reason = 'Real reason';

  // Nobody but the admin with a verified email, and nothing is logged for them.
  await assert.rejects(run({ action: 'approveVenue', id: 'v1' }, null), { code: 'unauthenticated' });
  for (const bad of [{ email: users.pal, email_verified: true }, { email: users.boss, email_verified: false }, { email: users.boss }]) {
    await assert.rejects(run({ action: 'approveVenue', id: 'v1' }, { uid: 'x', token: bad }), { code: 'permission-denied' });
  }
  assert.strictEqual(logs().length, 0);

  for (const input of [undefined, { action: 'toString', id: 'v1' }, { action: 'approveVenue' }, { action: 'approveVenue', id: 'a/b' },
    { action: 'approveVenue', id: '..' }, { action: 'suspendVenue', id: 'v1' }, { action: 'suspendUser', id: 'pal', reason: ' x ' }, { action: 'deleteUser', id: 'pal', reason: 'x'.repeat(501) },
    { action: 'deletePhoto', id: 'pub' }, { action: 'compVenue', id: 'v1', months: 3 }, ...[0, 13, 1.5, '3', undefined].map((months) => ({ action: 'compVenue', id: 'v1', months, reason }))]) {
    await refused(input, 'invalid-argument');
  }
  for (const action of ['suspendUser', 'restoreUser', 'deleteUser']) {
    await refused({ action, id: 'boss', reason }, 'failed-precondition'); // never the admin
    await refused({ action, id: users.boss, reason }, 'failed-precondition');
    await refused({ action, id: 'nobody', reason }, 'not-found');
  }
  await refused({ action: 'approveVenue', id: 'nope' }, 'not-found');

  // Approving: free stays a draft, incomplete is refused, paid goes live, a second claim on a place is refused.
  const v1 = () => data['venues/v1'];
  assert.deepStrictEqual(await run({ action: 'approveVenue', id: 'v1' }), { ok: true, published: false });
  assert.strictEqual(v1().verified, true);
  await refused({ action: 'approveVenue', id: 'v1' }, 'failed-precondition');
  await refused({ action: 'approveVenue', id: 'draft' }, 'failed-precondition');
  await refused({ action: 'approveVenue', id: 'copy' }, 'failed-precondition');
  data['venues/copy'].placeId = 'p2';
  const { runTransaction } = db;
  db.runTransaction = (fn) => { data['venues/copy'] = { ...data['venues/copy'], placeId: 'p1' }; return runTransaction(fn); }; // swapped after the check
  await refused({ action: 'approveVenue', id: 'copy' }, 'failed-precondition');
  Object.assign(db, { runTransaction });
  data['venues/copy'].placeId = 'p2';
  assert.deepStrictEqual(await run({ action: 'approveVenue', id: 'copy' }), { ok: true, published: true });
  const entry = logs().at(-1);
  assert.deepStrictEqual(entry, { action: 'approveVenue', targetId: 'copy', reason: null, months: null, adminEmail: users.boss, ok: true, error: null, at: 'now' });

  // A free plan.
  const comp = await run({ action: 'compVenue', id: 'v1', months: 3, reason });
  assert.ok(comp.published && comp.compUntil > Date.now() + 80 * 864e5 && comp.compUntil < Date.now() + 100 * 864e5);
  assert.deepStrictEqual([v1().subscriptionTier, v1().published, v1().compUntil], ['pro', true, comp.compUntil]);
  assert.strictEqual(data['users/own'].subscriptionTier, 'pro'); // the owner's own plan is not touched

  // Suspend and restore one venue; a second suspend does not forget that it was live.
  await run({ action: 'suspendVenue', id: 'v1', reason });
  await run({ action: 'suspendVenue', id: 'v1', reason });
  assert.deepStrictEqual([v1().suspended, v1().published], [true, false]);
  assert.deepStrictEqual(await run({ action: 'restoreVenue', id: 'v1' }), { ok: true, published: true });
  await refused({ action: 'restoreVenue', id: 'v1' }, 'failed-precondition');
  await run({ action: 'suspendVenue', id: 'v1', reason });
  v1().subscriptionTier = 'trial'; // the plan ends meanwhile
  assert.deepStrictEqual(await run({ action: 'restoreVenue', id: 'v1' }), { ok: true, published: false });
  assert.strictEqual(v1().hiddenUnpaid, true); // the next payment brings it back

  // Suspend a person: restore undoes that and nothing else.
  Object.assign(v1(), { subscriptionTier: 'pro', published: true });
  data['venues/other'] = { ...card, placeId: 'p3', verified: true, subscriptionTier: 'pro', published: true };
  await run({ action: 'suspendVenue', id: 'other', reason });
  await refused({ action: 'restoreUser', id: 'own' }, 'failed-precondition'); // not suspended yet
  await run({ action: 'suspendUser', id: users.own, reason }); // by email
  assert.deepStrictEqual([data['users/own'].suspended, login.own.disabled, login.own.revoked], [true, true, true]);
  assert.deepStrictEqual([v1().suspended, v1().published, data['venues/copy'].published], [true, false, true]);
  assert.deepStrictEqual(['pub', 'bad', 'fri'].map((id) => data[`memories/${id}`].hidden), [true, true, false]);
  await run({ action: 'restoreUser', id: 'own' });
  assert.deepStrictEqual([data['users/own'].suspended, login.own.disabled], [false, false]);
  assert.deepStrictEqual([v1().suspended, v1().published, data['venues/other'].suspended, data['venues/draft'].published], [false, true, true, false]);
  assert.deepStrictEqual(['pub', 'bad', 'fri'].map((id) => data[`memories/${id}`].hidden), [false, true, false]);

  // Delete one photo with its files, then a person.
  await run({ action: 'deletePhoto', id: 'pub', reason });
  assert.ok(!('memories/pub' in data) && !('memories/pub/likes/pal' in data) && 'memories/fri' in data);
  assert.strictEqual(files.length, 8);
  assert.ok(files.includes('memories/own/public/pub_back.jpg') && files.every((f) => f.includes('/pub_')));
  await refused({ action: 'deletePhoto', id: 'pub', reason }, 'not-found');
  await refused({ action: 'deleteUser', id: 'own', reason }, 'failed-precondition'); // a business
  assert.ok('users/own' in data);
  await run({ action: 'deleteUser', id: 'pal', reason });
  assert.ok(!('users/pal' in data) && !('visits/pal_x' in data) && 'visits/palm_x' in data && !users.pal);
  assert.deepStrictEqual(data['squads/s'].removedUids, []);

  // A crash is logged, and its details stay on the server.
  admin.auth = () => ({ getUser: async () => { throw new Error('secret detail'); } });
  await assert.rejects(run({ action: 'suspendUser', id: 'own', reason }), { code: 'internal', message: 'This did not finish. Try again.' });
  assert.strictEqual(logs().at(-1).error, 'secret detail');

  // A paying owner's new venue gets the plan; the admin hears once that a paid venue waits.
  let told = 0;
  admin.auth = () => ({ getUserByEmail: async () => { told += 1; throw new Error('no push needed here'); } });
  const wrote = (before, after) => onVenueWrite({ data: { before: { data: () => before }, after: after && { data: () => after, ref: db.doc('venues/new') } } });
  data['venues/new'] = { ...card };
  await wrote(undefined, { ...card });
  assert.deepStrictEqual([data['venues/new'].subscriptionTier, data['venues/new'].published, told], ['pro', false, 0]);
  await wrote(card, data['venues/new']);
  await wrote(data['venues/new'], { ...data['venues/new'], name: 'Edited' });
  assert.strictEqual(told, 1);
  data['venues/new'] = { ...card };
  await wrote(undefined, { ...card, ownerId: 'nobody' }); // no plan: stays on trial
  await wrote(card, undefined); // deleted
  assert.strictEqual(data['venues/new'].subscriptionTier, 'trial');
}

checkSocialPushes().then(checkPlanRoute).then(checkItineraryStops).then(checkDistrictRefresh).then(checkAdminAction).then(
  () => console.log('check-functions: all assertions passed'),
  (error) => {
    console.error(error);
    process.exit(1);
  }
);
