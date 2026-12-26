// check-delete-account.js: seeds a user with data everywhere, calls deleteMyAccount,
// and checks what is left. LOCAL emulators only (functions 5011, firestore 8085,
// auth 9105, storage 9205; project demo-barhop), started from a copy of the webapp's functions:
//    node scripts/admin/check-delete-account.js <path to the webapp's functions folder>
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8085';
process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9105';
process.env.FIREBASE_STORAGE_EMULATOR_HOST = '127.0.0.1:9205';
const admin = require(process.argv[2] + '/node_modules/firebase-admin');
const assert = require('assert');
admin.initializeApp({ projectId: 'demo-barhop', storageBucket: 'demo-barhop.appspot.com' });
const db = admin.firestore();
const KEY = 'fake-api-key';
const call = async (idToken) => {
  const r = await fetch('http://127.0.0.1:5011/demo-barhop/us-central1/deleteMyAccount', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` }, body: '{"data":null}' });
  return r.json();
};
const token = async (email) => {
  const r = await fetch(`http://127.0.0.1:9105/identitytoolkit.googleapis.com/v1/accounts:signUp?key=${KEY}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: Date.now() + email, password: 'pw123456', returnSecureToken: true }) });
  return r.json();
};
(async () => {
  const me = await token('me@test.dev'), pal = await token('pal@test.dev'), owner = await token('owner@test.dev'), biz = await token('biz@test.dev');
  const U = me.localId, P = pal.localId;
  const set = (p, d) => db.doc(p).set(d);
  await Promise.all([
    set(`users/${U}`, { name: 'Me' }), set(`users/${U}/swipedVenues/v1`, { x: 1 }), set(`users/${U}/tasteProfile/current`, { x: 1 }),
    set(`users/${P}`, { name: 'Pal' }),
    set(`userLikes/${U}`, { venueIds: ['v1'] }), set(`itineraries/${U}`, { stops: [] }), set(`verifiedUsers/${U}`, { at: 1 }),
    set(`friendCodes/ABC123`, { uid: U }), set(`friendCodes/PAL999`, { uid: P }),
    set(`friendships/${[U, P].sort().join('_')}`, { users: [U, P], status: 'accepted' }),
    set(`nightLinks/x_2026-12-01`, { users: [U, P] }), set(`nightInvites/tok`, { ownerId: U }),
    set(`visits/${U}_bar1_2026-12-01`, { ownerId: U }), set(`visits/${P}_bar1_2026-12-01`, { ownerId: P }),
    set(`wrapped/${U}_2026-11`, { a: 1 }), set(`wrapped/${P}_2026-11`, { a: 1 }),
    set(`memories/m1`, { ownerId: U }), set(`memories/m1/likes/${P}`, { a: 1 }), set(`memories/m2`, { ownerId: P }), set(`memories/m2/likes/${U}`, { a: 1 }),
    set(`squads/s1`, { hostId: P, members: [P, U], isActive: true, memberNames: { [P]: 'Pal', [U]: 'Me' }, memberLocations: { [U]: 1, [P]: 2 }, memberPushTokens: { [U]: 't' }, memberPhotos: {} }),
    set(`squads/s1/messages/a`, { senderId: U, senderName: 'Me', text: 'hi' }), set(`squads/s1/messages/b`, { senderId: P, senderName: 'Pal', text: 'yo' }),
    set(`squads/s2`, { hostId: U, members: [U, P], isActive: true, memberNames: { [P]: 'Pal', [U]: 'Me' }, memberPhotos: { [U]: 'p' }, memberPushTokens: { [U]: 't' }, memberLocations: { [U]: 1 } }), set(`squadPins/PIN1`, { hostId: U, squadId: 's2' }),
    set(`venues/ven1`, { ownerId: owner.localId }),
    set(`users/${biz.localId}`, { businessRole: 'Owner' }), // registered business, no venue yet
    set('squads/s3', { hostId: P, members: [P], isActive: true, removedUids: [U] }), // a squad they were removed from
    set('squads/s3/messages/c', { senderId: U, senderName: 'Me', text: 'bye' }),
  ]);
  const bucket = admin.storage().bucket();
  await Promise.all([bucket.file(`memories/${U}/public/m1_back.jpg`).save('x'), bucket.file(`avatars/${U}.jpg`).save('x'), bucket.file(`avatars/${P}.jpg`).save('x')]);

  const blocked = await call(owner.idToken);
  assert.strictEqual(blocked.error?.status, 'FAILED_PRECONDITION', JSON.stringify(blocked));
  assert.strictEqual((await call(biz.idToken)).error?.status, 'FAILED_PRECONDITION');
  assert.ok((await db.doc(`users/${biz.localId}`).get()).exists);
  assert.deepStrictEqual((await call('')).error?.status, 'UNAUTHENTICATED');

  const res = await call(me.idToken);
  assert.deepStrictEqual(res.result, { deleted: true }, JSON.stringify(res));

  const exists = async (p) => (await db.doc(p).get()).exists;
  for (const p of [`users/${U}`, `users/${U}/swipedVenues/v1`, `users/${U}/tasteProfile/current`, `userLikes/${U}`, `itineraries/${U}`, `verifiedUsers/${U}`,
    'friendCodes/ABC123', `friendships/${[U, P].sort().join('_')}`, 'nightLinks/x_2026-12-01', 'nightInvites/tok', `visits/${U}_bar1_2026-12-01`,
    `wrapped/${U}_2026-11`, 'memories/m1', `memories/m1/likes/${P}`, 'squadPins/PIN1']) assert.ok(!(await exists(p)), `still there: ${p}`);
  for (const p of [`users/${P}`, 'friendCodes/PAL999', `visits/${P}_bar1_2026-12-01`, `wrapped/${P}_2026-11`, 'memories/m2', 'squads/s1/messages/b']) assert.ok(await exists(p), `wrongly deleted: ${p}`);
  const s1 = (await db.doc('squads/s1').get()).data();
  assert.deepStrictEqual(s1.members, [P]); assert.ok(!(U in s1.memberNames) && !(U in s1.memberLocations) && !(U in s1.memberPushTokens) && P in s1.memberLocations);
  assert.strictEqual((await db.doc('squads/s1/messages/a').get()).data().senderName, 'Deleted user');
  const s2 = (await db.doc('squads/s2').get()).data();
  assert.ok(!JSON.stringify({ ...s2, hostId: null }).includes(U), 'host data left in their squad');
  assert.strictEqual((await db.doc('squads/s3/messages/c').get()).data().senderName, 'Deleted user');
  assert.deepStrictEqual((await db.doc('squads/s3').get()).data().removedUids, []);
  assert.strictEqual(s2.isActive, false); assert.ok(!('memberLocations' in s2));
  assert.ok(!(await bucket.file(`memories/${U}/public/m1_back.jpg`).exists())[0] && !(await bucket.file(`avatars/${U}.jpg`).exists())[0] && (await bucket.file(`avatars/${P}.jpg`).exists())[0]);
  await assert.rejects(admin.auth().getUser(U));
  assert.deepStrictEqual((await call(me.idToken)).result, { deleted: true }); // a repeat call is harmless
  console.log('deleteMyAccount emulator test: all assertions passed');
})().catch((e) => { console.error(e); process.exit(1); });
