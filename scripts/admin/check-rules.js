// check-rules.js — real-query checks of the Night Engine Firestore rules.
//
// Uses this repo's installed Firebase JS SDK (the same client the app ships)
// against the LOCAL Firestore + Auth emulators, because the Rules Playground
// can't test filtered list queries (activeSquadsQuery) or batched creates
// (squad + squadPins with getAfter). Nothing here touches a real project:
// the project id is a `demo-` id, which the emulators never forward.
//
//    # terminal 1 (any folder; needs firebase-tools and Java):
//    firebase emulators:start --only firestore,auth --project demo-barhop
//    # terminal 2, from the mobile repo root:
//    node scripts/admin/check-rules.js            # loads firestore.rules (the one live ruleset)
//
// The script uploads the chosen rules file to the emulator itself, clears the
// emulator's data, signs up three throwaway emulator users and runs the flows.
// Exit code 1 if any expectation fails.

const fs = require('fs');
const path = require('path');
const { initializeApp } = require('firebase/app');
const { getAuth, connectAuthEmulator, createUserWithEmailAndPassword } = require('firebase/auth');
const {
  getFirestore,
  connectFirestoreEmulator,
  doc,
  collection,
  getDoc,
  getDocs,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  query,
  where,
  arrayUnion,
  arrayRemove,
  deleteField,
  serverTimestamp,
} = require('firebase/firestore');

const PROJECT_ID = 'demo-barhop';
const FIRESTORE = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
const AUTH = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
const RULES_FILE = path.join(__dirname, '..', '..', 'firestore.rules');

let failures = 0;

async function expect(label, shouldAllow, run) {
  let allowed = true;
  let detail = '';
  try {
    await run();
  } catch (err) {
    allowed = false;
    detail = err.code || err.message;
    if (err.code && err.code !== 'permission-denied') detail = `unexpected ${err.code}: ${err.message}`;
  }
  const ok = allowed === shouldAllow;
  if (!ok) failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${shouldAllow ? 'allow' : 'deny '}  ${label}${ok ? '' : `  (${detail || 'allowed'})`}`);
}

async function emulatorRequest(method, urlPath, body) {
  const res = await fetch(`http://${FIRESTORE}${urlPath}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${method} ${urlPath}: ${res.status} ${await res.text()}`);
}

/** The emulator keeps accounts between runs, and the admin's email is fixed. */
async function emulatorAuthReset() {
  await fetch(`http://${AUTH}/emulator/v1/projects/${PROJECT_ID}/accounts`, { method: 'DELETE', headers: { Authorization: 'Bearer owner' } });
}

/** One signed-in client per user, each with its own app instance. */
async function signedInClient(name, email = `${name}-${Date.now()}@example.test`) {
  const app = initializeApp({ projectId: PROJECT_ID, apiKey: 'demo-key' }, name);
  const auth = getAuth(app);
  connectAuthEmulator(auth, `http://${AUTH}`, { disableWarnings: true });
  const db = getFirestore(app);
  const [host, port] = FIRESTORE.split(':');
  connectFirestoreEmulator(db, host, Number(port));
  const cred = await createUserWithEmailAndPassword(
    auth,
    email,
    `pw-${Math.random().toString(36).slice(2)}`
  );
  return { db, uid: cred.user.uid, user: cred.user };
}

/** Marks an emulator account's email as verified and refreshes its token. */
async function verifyEmail({ uid, user }) {
  const res = await fetch(`http://${AUTH}/identitytoolkit.googleapis.com/v1/projects/${PROJECT_ID}/accounts:update`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
    body: JSON.stringify({ localId: uid, emailVerified: true }),
  });
  if (!res.ok) throw new Error(`verifyEmail: ${res.status} ${await res.text()}`);
  await user.getIdToken(true);
}

const squadDoc = (uid, pin) => ({
  pin,
  hostId: uid,
  members: [uid],
  memberNames: { [uid]: 'Host' },
  isActive: true,
  likes: {},
  tier: 'free',
  deckDistrictIds: ['d1'],
  createdAt: serverTimestamp(),
});

async function main() {
  console.log(`Rules: ${path.basename(RULES_FILE)}\n`);
  const source = fs.readFileSync(RULES_FILE, 'utf8');
  const loadRules = (content) => emulatorRequest('PUT', `/emulator/v1/projects/${PROJECT_ID}:securityRules`, {
    rules: { files: [{ name: 'firestore.rules', content }] },
  });
  await loadRules(source);
  await emulatorRequest('DELETE', `/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`);

  const host = await signedInClient('host');
  const joiner = await signedInClient('joiner');
  const stranger = await signedInClient('stranger');

  // ── New-build create: squad + PIN doc in one batch (getAfter) ─────────────
  const squadRef = doc(collection(host.db, 'squads'));
  const pin = 'ABC234';
  await expect('host batches squad + squadPins create', true, async () => {
    const batch = writeBatch(host.db);
    batch.set(squadRef, squadDoc(host.uid, pin));
    batch.set(doc(host.db, 'squadPins', pin), { squadId: squadRef.id, hostId: host.uid, createdAt: serverTimestamp() });
    await batch.commit();
  });
  await expect('PIN clash: second create of the same pin doc', false, () =>
    setDoc(doc(stranger.db, 'squadPins', pin), { squadId: squadRef.id, hostId: stranger.uid })
  );
  await expect('pin doc for a squad you do not host', false, () =>
    setDoc(doc(stranger.db, 'squadPins', 'ZZZ999'), { squadId: squadRef.id, hostId: stranger.uid })
  );
  await expect('pin doc with an extra key', false, () =>
    setDoc(doc(host.db, 'squadPins', 'YYY888'), { squadId: squadRef.id, hostId: host.uid, x: 1 })
  );
  await expect('list squadPins', false, () => getDocs(collection(stranger.db, 'squadPins')));

  // ── Legacy (1.2.0) create ─────────────────────────────────────────────────
  await expect('legacy addDoc create, members == [me]', true, () =>
    addDoc(collection(stranger.db, 'squads'), squadDoc(stranger.uid, 'LEG234'))
  );
  await expect('create with someone else in members', false, () =>
    addDoc(collection(stranger.db, 'squads'), { ...squadDoc(stranger.uid, 'LEG235'), members: [stranger.uid, joiner.uid] })
  );

  // ── Join by PIN doc, then member writes ───────────────────────────────────
  await expect('joiner gets squadPins/{pin}', true, () => getDoc(doc(joiner.db, 'squadPins', pin)));
  await expect('joiner self-joins with updateDoc', true, () =>
    updateDoc(doc(joiner.db, 'squads', squadRef.id), {
      members: arrayUnion(joiner.uid),
      [`memberNames.${joiner.uid}`]: 'Joiner',
      deckDistrictIds: arrayUnion('d2'),
    })
  );
  await expect('member writes own memberLocations key', true, () =>
    updateDoc(doc(joiner.db, 'squads', squadRef.id), { [`memberLocations.${joiner.uid}`]: { latitude: 1, longitude: 2 } })
  );
  await expect("member writes another member's memberLocations key", false, () =>
    updateDoc(doc(joiner.db, 'squads', squadRef.id), { [`memberLocations.${host.uid}`]: { latitude: 1, longitude: 2 } })
  );
  await expect('non-host changes the pin', false, () =>
    updateDoc(doc(joiner.db, 'squads', squadRef.id), { pin: 'QQQ777' })
  );
  await expect('member right-swipe (likes arrayUnion)', true, () =>
    updateDoc(doc(joiner.db, 'squads', squadRef.id), { 'likes.v1': arrayUnion(joiner.uid) })
  );

  // ── Reads ─────────────────────────────────────────────────────────────────
  await expect('member runs activeSquadsQuery (array-contains + isActive)', true, () =>
    getDocs(query(collection(joiner.db, 'squads'), where('members', 'array-contains', joiner.uid), where('isActive', '==', true)))
  );
  await expect('non-member reads the squad doc', false, () => getDoc(doc(stranger.db, 'squads', squadRef.id)));
  await expect('legacy PIN query (pin == / isActive ==)', false, () =>
    getDocs(query(collection(stranger.db, 'squads'), where('pin', '==', pin), where('isActive', '==', true)))
  );
  await expect('non-member writes likes (not a join)', false, () =>
    updateDoc(doc(stranger.db, 'squads', squadRef.id), { 'likes.v2': arrayUnion(stranger.uid) })
  );
  await expect('non-member joins and also edits filters', false, () =>
    updateDoc(doc(stranger.db, 'squads', squadRef.id), { members: arrayUnion(stranger.uid), filters: {} })
  );

  // ── Squad chat ────────────────────────────────────────────────────────────
  // Host is made Pro through the owner REST path (consumerTier is server-written only).
  await emulatorRequest(
    'PATCH',
    `/v1/projects/${PROJECT_ID}/databases/(default)/documents/users/${host.uid}?updateMask.fieldPaths=consumerTier`,
    { fields: { consumerTier: { stringValue: 'pro' } } }
  );
  const msgs = (db) => collection(db, 'squads', squadRef.id, 'messages');
  const msg = (uid, extra = {}) => ({ senderId: uid, senderName: 'X', text: 'hi', createdAt: serverTimestamp(), ...extra });
  const gif = { kind: 'gif', text: '', gifUrl: 'https://media1.giphy.com/media/abc/200.gif', gifW: 200, gifH: 150 };
  await expect('member sends a text message', true, () => addDoc(msgs(joiner.db), msg(joiner.uid)));
  await expect('member reads messages', true, () => getDocs(msgs(joiner.db)));
  await expect('non-member reads messages', false, () => getDocs(msgs(stranger.db)));
  await expect('non-member sends a message', false, () => addDoc(msgs(stranger.db), msg(stranger.uid)));
  await expect('member spoofs senderId', false, () => addDoc(msgs(joiner.db), msg(host.uid)));
  await expect('free member sends a starter sticker', true, () =>
    addDoc(msgs(joiner.db), msg(joiner.uid, { kind: 'sticker', text: '', sticker: 'starter/cheers' }))
  );
  await expect('free member sends a Pro sticker', false, () =>
    addDoc(msgs(joiner.db), msg(joiner.uid, { kind: 'sticker', text: '', sticker: 'sa-slang/lekker' }))
  );
  await expect('free member sends a GIF', false, () => addDoc(msgs(joiner.db), msg(joiner.uid, gif)));
  await expect('free member sends a bubble style', false, () => addDoc(msgs(joiner.db), msg(joiner.uid, { bubble: 'gold' })));
  await expect('Pro member sends a GIF', true, () => addDoc(msgs(host.db), msg(host.uid, gif)));
  await expect('Pro member sends a non-GIPHY gifUrl', false, () =>
    addDoc(msgs(host.db), msg(host.uid, { ...gif, gifUrl: 'https://media.giphy.com.evil.test/x.gif' }))
  );
  await expect('free member shares a venue', true, () =>
    addDoc(msgs(joiner.db), msg(joiner.uid, { text: '', venueId: 'stub:abc', venueName: 'Bar' }))
  );
  await expect('venueName over 120 chars', false, () =>
    addDoc(msgs(joiner.db), msg(joiner.uid, { venueId: 'v1', venueName: 'x'.repeat(121) }))
  );
  await expect('member writes own memberPushTokens key', true, () =>
    updateDoc(doc(joiner.db, 'squads', squadRef.id), { [`memberPushTokens.${joiner.uid}`]: 'ExponentPushToken[t]' })
  );
  await expect('member removes own memberPushTokens key (sign-out)', true, () =>
    updateDoc(doc(joiner.db, 'squads', squadRef.id), { [`memberPushTokens.${joiner.uid}`]: deleteField() })
  );
  await expect("member writes another member's memberPushTokens key", false, () =>
    updateDoc(doc(joiner.db, 'squads', squadRef.id), { [`memberPushTokens.${host.uid}`]: 'ExponentPushToken[t]' })
  );

  // ── Host removes one member, then ends the squad ──────────────────────────
  await expect('host removes one member with their keys', true, () =>
    updateDoc(doc(host.db, 'squads', squadRef.id), {
      members: arrayRemove(joiner.uid),
      [`memberNames.${joiner.uid}`]: deleteField(),
      [`memberLocations.${joiner.uid}`]: deleteField(),
    })
  );
  await expect('host ends squad, dropping memberLocations whole', true, () =>
    updateDoc(doc(host.db, 'squads', squadRef.id), { isActive: false, memberLocations: deleteField() })
  );
  await expect('join an ended squad', false, () =>
    updateDoc(doc(stranger.db, 'squads', squadRef.id), {
      members: arrayUnion(stranger.uid),
      [`memberNames.${stranger.uid}`]: 'Late',
    })
  );
  await expect('stranger deletes the pin doc', false, () => deleteDoc(doc(stranger.db, 'squadPins', pin)));
  await expect('host deletes the pin doc', true, () => deleteDoc(doc(host.db, 'squadPins', pin)));

  // ── Owner-only Night Engine docs ──────────────────────────────────────────
  const taste = (db, uid) => doc(db, 'users', uid, 'tasteProfile', 'current');
  await expect('owner writes tasteProfile', true, () =>
    setDoc(taste(host.db, host.uid), { profile: null, learning: true, updatedAt: serverTimestamp() })
  );
  await expect('owner reads tasteProfile', true, () => getDoc(taste(host.db, host.uid)));
  await expect("other user reads someone's tasteProfile", false, () => getDoc(taste(stranger.db, host.uid)));
  await expect("other user writes someone's tasteProfile", false, () =>
    setDoc(taste(stranger.db, host.uid), { learning: false })
  );

  const seen = (db, uid) => doc(db, 'users', uid, 'squadSeen', squadRef.id);
  await expect('owner writes squadSeen', true, () =>
    setDoc(seen(host.db, host.uid), { venueIds: ['v1'], updatedAt: serverTimestamp() })
  );
  await expect("other user reads someone's squadSeen", false, () => getDoc(seen(stranger.db, host.uid)));
  await expect('squadSeen over 3 000 ids', false, () =>
    setDoc(seen(host.db, host.uid), { venueIds: Array.from({ length: 3001 }, (_, i) => `v${i}`) })
  );

  // ── Server-written docs ───────────────────────────────────────────────────
  await expect('signed-in user reads deckConfig/current', true, () => getDoc(doc(stranger.db, 'deckConfig', 'current')));
  await expect('client writes deckConfig', false, () => setDoc(doc(stranger.db, 'deckConfig', 'current'), { enabled: false }));
  await expect('signed-in user reads venuePopularity/current', true, () =>
    getDoc(doc(stranger.db, 'venuePopularity', 'current'))
  );
  await expect('client writes venuePopularity', false, () =>
    setDoc(doc(stranger.db, 'venuePopularity', 'current'), { scores: {} })
  );
  await expect('client reads popularityState', false, () => getDoc(doc(stranger.db, 'popularityState', 'meta')));

  // ── venues.publishedAt lock ───────────────────────────────────────────────
  await expect('venue create carrying publishedAt', false, () =>
    setDoc(doc(host.db, 'venues', 'x1'), { ownerId: host.uid, published: false, publishedAt: serverTimestamp() })
  );

  const { Timestamp: Ts } = require('firebase/firestore');
  const S = (stringValue) => ({ stringValue });
  const B = (booleanValue) => ({ booleanValue });
  /** Writes as the server; with `fields` named in the mask, other fields stay. */
  const asServer = (docPath, fields) => emulatorRequest('PATCH',
    `/v1/projects/${PROJECT_ID}/databases/(default)/documents/${docPath}?${Object.keys(fields).map((k) => `updateMask.fieldPaths=${k}`).join('&')}`, { fields });

  // ── Venue approval, suspension and publishing ─────────────────────────────
  {
    const v = (client = host) => doc(client.db, 'venues', 'club');
    const card = { ownerId: host.uid, name: 'Club', placeId: 'fsq1', published: false, verified: false, subscriptionTier: 'trial' };
    const edit = (data) => updateDoc(v(), data);
    const create = (extra) => setDoc(doc(host.db, 'venues', 'x2'), { ...card, ...extra });
    await expect('create a venue already verified', false, () => create({ verified: true }));
    await expect('create a venue on a paid tier', false, () => create({ subscriptionTier: 'pro' }));
    await expect('create a venue already published', false, () => create({ published: true }));
    await expect('create a venue with a free period', false, () => create({ compUntil: 9e15 }));
    await expect('create a venue with a suspended field', false, () => create({ suspended: false }));
    await expect('create an unverified draft', true, () => setDoc(v(), card));
    await expect('owner verifies their own venue', false, () => edit({ verified: true }));
    await expect('owner renames an unapproved venue', true, () => edit({ name: 'Club 2', placeId: 'fsq2' }));
    await asServer('venues/club', { subscriptionTier: S('pro') });
    await expect('publish a paid venue that is not approved', false, () => edit({ published: true }));
    await asServer('venues/club', { verified: B(true) });
    await expect('publish a paid, approved venue', true, () => edit({ published: true }));
    await expect('rename an approved venue', false, () => edit({ name: 'Famous Club' }));
    await expect('move an approved venue to another place id', false, () => edit({ placeId: 'fsq9' }));
    await expect('a normal edit that sends the same name and place id', true, () => edit({ name: 'Club 2', placeId: 'fsq2', description: 'New' }));
    await expect('owner unpublishes', true, () => edit({ published: false }));
    await expect('owner gives themselves a free period', false, () => edit({ compUntil: 9e15 }));
    await expect('owner changes the tier', false, () => edit({ subscriptionTier: 'enterprise' }));
    await expect('a stranger edits the venue', false, () => updateDoc(v(stranger), { name: 'x' }));
    await asServer('venues/club', { suspended: B(true), published: B(false) });
    await expect('publish a suspended venue', false, () => edit({ published: true }));
    await expect('owner lifts the suspension', false, () => edit({ suspended: false }));
    await expect('owner rewrites the note that a restore reads', false, () => edit({ suspension: { withUser: true, wasPublished: true } }));
    await expect('owner lifts it and publishes in one write', false, () => edit({ suspended: false, published: true }));
    await expect('owner deletes a suspended venue', false, () => deleteDoc(v()));
    await expect('owner fixes the card while suspended', true, () => edit({ description: 'Fixed' }));
    await asServer('venues/club', { suspended: B(false), subscriptionTier: S('trial') });
    await expect('publish an approved venue without a plan', false, () => edit({ published: true }));

    // Analytics: one bad date used to blank the owner's dashboard.
    const day = (id, client = stranger) => doc(client.db, 'venues', 'club', 'analytics', id);
    const today = Ts.fromMillis(Date.now());
    await expect('first swipe of the day', true, () => setDoc(day('2026-12-26'), { date: today, swipedRight: 1, swipedLeft: 0 }));
    await expect('next swipe', true, () => updateDoc(day('2026-12-26'), { date: today, swipedLeft: 1 }));
    await expect('a swipe that turns the date into text', false, () => updateDoc(day('2026-12-26'), { date: 'x', swipedLeft: 2 }));
    await expect('an analytics doc with a made-up id', false, () => setDoc(day('junk'), { date: today, swipedRight: 1, swipedLeft: 0 }));
    await expect('owner deletes their venue', true, () => deleteDoc(v()));
  }

  // ── Users: verification and suspension are the server's ───────────────────
  {
    const me = (client, data) => setDoc(doc(client.db, 'users', client.uid), data, { merge: true });
    await expect('sign up as UNVERIFIED', true, () => me(joiner, { displayName: 'J', verificationStatus: 'UNVERIFIED' }));
    await expect('verify your own account', false, () => me(joiner, { verificationStatus: 'VERIFIED' }));
    await expect('create your account already verified', false, () => me(stranger, { verificationStatus: 'VERIFIED' }));
    await asServer(`users/${joiner.uid}`, { verificationStatus: S('VERIFIED'), suspended: B(true) });
    await expect('a verified, suspended user edits their name', true, () => me(joiner, { displayName: 'J2' }));
    await expect('lift your own suspension', false, () => me(joiner, { suspended: false }));
    await expect('delete your user doc to drop the suspension', false, () => deleteDoc(doc(joiner.db, 'users', joiner.uid)));
    await asServer(`users/${joiner.uid}`, { suspended: B(false) });
  }

  // ── Removed members stay out, and voucher Pro holds 7 ─────────────────────
  {
    const seedSquad = (id, members, extra = {}) => asServer(`squads/${id}`, {
      hostId: S(host.uid), isActive: B(true), members: { arrayValue: { values: members.map(S) } }, ...extra,
    });
    const at = (client, id) => doc(client.db, 'squads', id);
    const join = (client, id) => updateDoc(at(client, id), { members: arrayUnion(client.uid), [`memberNames.${client.uid}`]: 'N' });
    await seedSquad('kick', [host.uid, joiner.uid, 'third']);
    await expect('a member puts someone on the removed list', false, () => updateDoc(at(joiner, 'kick'), { removedUids: arrayUnion(stranger.uid) }));
    await expect('host lists someone else than the one removed', false, () =>
      updateDoc(at(host, 'kick'), { members: arrayRemove(joiner.uid), removedUids: arrayUnion(stranger.uid) }));
    await expect('host removes a member and lists them', true, () =>
      updateDoc(at(host, 'kick'), { members: arrayRemove(joiner.uid), removedUids: arrayUnion(joiner.uid) }));
    await expect('the removed member joins again', false, () => join(joiner, 'kick'));
    await expect('the removed member clears the list and joins', false, () =>
      updateDoc(at(joiner, 'kick'), { members: arrayUnion(joiner.uid), removedUids: [] }));
    await expect('someone else still joins', true, () => join(stranger, 'kick'));
    await expect('a member clears the removed list', false, () => updateDoc(at(stranger, 'kick'), { removedUids: [] }));
    await expect('a member still swipes', true, () => updateDoc(at(stranger, 'kick'), { 'likes.v1': arrayUnion(stranger.uid) }));

    // The host's Pro has lapsed, leaving more members than a free squad holds.
    await asServer(`users/${host.uid}`, { consumerTier: S('free') });
    await seedSquad('lapsed', [host.uid, joiner.uid, 'm3', 'm4', 'm5', 'm6']);
    await expect('nobody joins a squad over its limit', false, () => join(stranger, 'lapsed'));
    await expect('host removes someone from a squad over its limit', true, () =>
      updateDoc(at(host, 'lapsed'), { members: arrayRemove('m6'), removedUids: arrayUnion('m6') }));
    await expect('a member leaves a squad over its limit', true, () => updateDoc(at(joiner, 'lapsed'), { members: arrayRemove(joiner.uid) }));
    await expect('host ends a squad over its limit', true, () => updateDoc(at(host, 'lapsed'), { isActive: false }));

    await seedSquad('vip', [host.uid, 'm2', 'm3']);
    await expect('a 4th member of a free squad', false, () => join(joiner, 'vip'));
    await asServer(`users/${host.uid}`, { proGrantExpiresAt: { timestampValue: new Date(Date.now() - 60e3).toISOString() } });
    await expect('a 4th member after the voucher ended', false, () => join(joiner, 'vip'));
    await asServer(`users/${host.uid}`, { proGrantExpiresAt: { timestampValue: new Date(Date.now() + 86400e3).toISOString() } });
    await expect('a 4th member while the host has voucher Pro', true, () => join(joiner, 'vip'));
    await asServer(`users/${host.uid}`, { consumerTier: S('pro') });
  }

  // ── Memory Map + Wrapped, slice A checks (visits, wrapped) ──
  {
    const { Timestamp } = require('firebase/firestore');
    const now = Date.now();
    const visit = (uid, extra = {}) => ({
      ownerId: uid, venueKey: 'fsq123', venueName: 'Hallmark', nightKey: '2026-11-27',
      arrivedAt: Timestamp.fromMillis(now - 20 * 60e3), verifiedAt: Timestamp.fromMillis(now), source: 'dwell', squadId: null, ...extra,
    });
    const vref = (db, uid, key = 'fsq123') => doc(db, 'visits', `${uid}_${key}_2026-11-27`);
    await expect('owner gets their own visit before it exists', true, () => getDoc(vref(host.db, host.uid)));
    await expect('a valid dwell visit', true, () => setDoc(vref(host.db, host.uid), visit(host.uid)));
    await expect('a check-in visit with arrivedAt == verifiedAt', true, () =>
      setDoc(vref(host.db, host.uid, 'fsq456'), visit(host.uid, { venueKey: 'fsq456', source: 'checkin', arrivedAt: Timestamp.fromMillis(now) })));
    await expect('owner lists their visits for a night', true, () =>
      getDocs(query(collection(host.db, 'visits'), where('ownerId', '==', host.uid), where('nightKey', '==', '2026-11-27'))));
    await expect('another user gets your visit', false, () => getDoc(vref(stranger.db, host.uid)));
    await expect('another user lists your visits', false, () =>
      getDocs(query(collection(stranger.db, 'visits'), where('ownerId', '==', host.uid))));
    await expect('a visit for another uid', false, () => setDoc(vref(stranger.db, host.uid, 'fsq789'), visit(host.uid, { venueKey: 'fsq789' })));
    await expect('a visit whose id does not match', false, () => setDoc(vref(host.db, host.uid, 'other'), visit(host.uid)));
    await expect('a dwell under 15 min', false, () =>
      setDoc(vref(host.db, host.uid, 'fsq999'), visit(host.uid, { venueKey: 'fsq999', arrivedAt: Timestamp.fromMillis(now - 10 * 60e3) })));
    await expect('a visit backdated more than 7 days', false, () =>
      setDoc(vref(host.db, host.uid, 'fsq998'), visit(host.uid, { venueKey: 'fsq998', arrivedAt: Timestamp.fromMillis(now - 9 * 86400e3), verifiedAt: Timestamp.fromMillis(now - 8 * 86400e3) })));
    await expect('a check-in backdated 9 days with a fresh verifiedAt', false, () =>
      setDoc(vref(host.db, host.uid, 'fsq996'), visit(host.uid, { venueKey: 'fsq996', source: 'checkin', arrivedAt: Timestamp.fromMillis(now - 9 * 86400e3) })));
    await expect('a dwell backdated 9 days with a fresh verifiedAt', false, () =>
      setDoc(vref(host.db, host.uid, 'fsq995'), visit(host.uid, { venueKey: 'fsq995', arrivedAt: Timestamp.fromMillis(now - 9 * 86400e3) })));
    await expect('a check-in whose arrivedAt is earlier than verifiedAt', false, () =>
      setDoc(vref(host.db, host.uid, 'fsq994'), visit(host.uid, { venueKey: 'fsq994', source: 'checkin', arrivedAt: Timestamp.fromMillis(now - 60 * 60e3) })));
    await expect('a dwell stretched past 12 h', false, () =>
      setDoc(vref(host.db, host.uid, 'fsq993'), visit(host.uid, { venueKey: 'fsq993', arrivedAt: Timestamp.fromMillis(now - 13 * 3600e3) })));
    await expect('a visit carrying coordinates', false, () =>
      setDoc(vref(host.db, host.uid, 'fsq997'), visit(host.uid, { venueKey: 'fsq997', lat: -26.1 })));
    await expect('rewriting a visit', false, () => setDoc(vref(host.db, host.uid), visit(host.uid, { venueName: 'Edited' })));

    await emulatorRequest('PATCH', `/v1/projects/${PROJECT_ID}/databases/(default)/documents/wrapped/${host.uid}_2027-11`, {
      fields: { ownerId: { stringValue: host.uid }, period: { stringValue: '2027-11' }, nights: { integerValue: '3' } },
    });
    await expect('owner gets their Wrapped', true, () => getDoc(doc(host.db, 'wrapped', `${host.uid}_2027-11`)));
    await expect('another user gets your Wrapped', false, () => getDoc(doc(stranger.db, 'wrapped', `${host.uid}_2027-11`)));
    await expect('a client writes a Wrapped', false, () => setDoc(doc(host.db, 'wrapped', `${host.uid}_2027-12`), { ownerId: host.uid }));
    await expect('a client lists wrapped', false, () => getDocs(query(collection(host.db, 'wrapped'), where('ownerId', '==', host.uid))));
    // friendships.acceptedAt: set once on accept, then frozen (Wrapped crew counts from it).
    const pair = doc(host.db, 'friendships', [host.uid, stranger.uid].sort().join('_'));
    const pairFor = (db) => doc(db, 'friendships', [host.uid, stranger.uid].sort().join('_'));
    await expect('a request carrying acceptedAt', false, () =>
      setDoc(pair, { users: [host.uid, stranger.uid], status: 'pending', requestedBy: host.uid, profiles: {}, acceptedAt: serverTimestamp() }));
    await expect('a friend request', true, () =>
      setDoc(pair, { users: [host.uid, stranger.uid], status: 'pending', requestedBy: host.uid, profiles: {} }));
    await expect('accepting with acceptedAt = now', true, () =>
      updateDoc(pairFor(stranger.db), { status: 'accepted', acceptedAt: serverTimestamp() }));
    await expect('rewriting acceptedAt', false, () =>
      updateDoc(pairFor(host.db), { acceptedAt: Timestamp.fromMillis(0) }));
    await expect('a profile update leaves acceptedAt alone', true, () =>
      updateDoc(pairFor(host.db), { [`profiles.${host.uid}`]: { displayName: 'H', photoURL: null } }));

    await expect('owner saves recapHidden and notify', true, () =>
      setDoc(doc(host.db, 'users', host.uid), { recapHidden: { venues: arrayUnion('fsq123') }, notify: { monthly: false } }, { merge: true }));
    // Paystack renewals find their owner by this code, so a client must never set it.
    await expect('owner sets paystackCustomerCode', false, () =>
      setDoc(doc(host.db, 'users', host.uid), { paystackCustomerCode: 'CUS_someone_else' }, { merge: true }));
  }

  // ── Memory Map + Wrapped, slice B checks (memories, likes, links, reports, friendships) ──
  {
    const { Timestamp, increment, orderBy, limit } = require('firebase/firestore');
    const friend = joiner; // made a friend and a squad member below
    const night = '2026-11-27'; // the night of the visits seeded in the slice A block
    const BUCKET = 'https://firebasestorage.googleapis.com/v0/b/barhop-creator-webapp-ee9a8.firebasestorage.app/o/';
    const urls = (uid, id, visibility) => ({
      backUrl: `${BUCKET}memories%2F${uid}%2F${visibility}%2F${id}_back.jpg?alt=media&token=t`,
      frontUrl: `${BUCKET}memories%2F${uid}%2F${visibility}%2F${id}_front.jpg?alt=media&token=t`,
    });
    const memory = (id, visibility, extra = {}) => ({
      ownerId: host.uid, ownerName: 'Host', ownerPhoto: null, venueKey: 'fsq123', venueName: 'Hallmark', ...urls(host.uid, id, visibility),
      visibility, nightKey: night, likeCount: 0, hidden: false, createdAt: serverTimestamp(), people: 'solo', ...extra,
    });
    const mem = (client, id) => doc(client.db, 'memories', id);
    const post = (id, visibility, extra) => setDoc(mem(host, id), memory(id, visibility, extra));
    const seed = (docPath, fields, mask = '') =>
      emulatorRequest('PATCH', `/v1/projects/${PROJECT_ID}/databases/(default)/documents/${docPath}${mask}`, { fields });
    const photos = (client, ...q) => getDocs(query(collection(client.db, 'memories'), ...q));
    const pairRef = (client, other) => doc(client.db, 'friendships', [client.uid, other.uid].sort().join('_'));

    // host + friend: accepted friends, and a live squad together. stranger stays outside both.
    await seed(pairRef(host, friend).path, {
      users: { arrayValue: { values: [{ stringValue: host.uid }, { stringValue: friend.uid }] } },
      status: { stringValue: 'accepted' }, requestedBy: { stringValue: host.uid },
    });
    await seed('squads/night-squad', {
      hostId: { stringValue: host.uid }, isActive: { booleanValue: true },
      members: { arrayValue: { values: [{ stringValue: host.uid }, { stringValue: friend.uid }] } },
    });
    // The slice A block made host and stranger friends; these checks need a real stranger.
    await deleteDoc(pairRef(host, stranger));

    // Posting
    await expect('post a public photo after a 20 min old visit', true, () => post('pub', 'public'));
    await expect('post a friends photo', true, () => post('fri', 'friends'));
    await expect('post a squad photo', true, () => post('squ', 'squad', { squadId: 'night-squad' }));
    await expect('post a private photo', true, () => post('pri', 'private', { ownerPhoto: `${BUCKET}avatars%2F${host.uid}.jpg?alt=media&token=t&v=1` }));
    await expect('post at a venue with no visit', false, () => post('x1', 'public', { venueKey: 'never' }));
    await expect('post on a check-in younger than 15 min', false, () => post('x2', 'public', { venueKey: 'fsq456' }));
    await expect('post with an outside ownerPhoto', false, () => post('x3', 'public', { ownerPhoto: 'https://evil.test/a.jpg' }));
    await expect("post with another user's avatar", false, () => post('x3', 'public', { ownerPhoto: `${BUCKET}avatars%2F${stranger.uid}.jpg?alt=media` }));
    await expect('post with an outside photo URL', false, () => post('x4', 'public', { backUrl: 'https://evil.test/a.jpg' }));
    await expect('post a private photo whose file sits in public/', false, () => post('x5', 'private', urls(host.uid, 'x5', 'public')));
    await expect('post with likes already on it', false, () => post('x6', 'public', { likeCount: 5 }));
    await expect('post with an unknown people value', false, () => post('x7', 'public', { people: 'everyone' }));
    await expect('post a photo as someone else', false, () => setDoc(mem(stranger, 'x8'), memory('x8', 'public')));
    // A real, old enough visit, so only the squad check can refuse this one.
    await seed(`visits/${stranger.uid}_fsq123_${night}`, { ownerId: { stringValue: stranger.uid }, arrivedAt: { timestampValue: new Date(Date.now() - 20 * 60e3).toISOString() } });
    const strangerPost = (id, visibility, extra) =>
      setDoc(mem(stranger, id), memory(id, visibility, { ownerId: stranger.uid, ...urls(stranger.uid, id, visibility), ...extra }));
    await expect('a non-member posts a squad photo', false, () => strangerPost('x9', 'squad', { squadId: 'night-squad' }));
    await expect('the same person posts a public photo', true, () => strangerPost('str', 'public'));

    // Reading
    const PUBLIC = [where('visibility', '==', 'public'), where('hidden', '==', false)];
    const NEWEST = [orderBy('createdAt', 'desc'), limit(50)];
    await expect('stranger gets a public photo', true, () => getDoc(mem(stranger, 'pub')));
    await expect('public query', true, () => photos(stranger, ...PUBLIC, ...NEWEST));
    await expect('public query for one venue', true, () => photos(stranger, ...PUBLIC, where('venueKey', '==', 'fsq123'), ...NEWEST));
    await expect('public query without hidden == false', false, () => photos(stranger, where('visibility', '==', 'public')));
    await expect('friend gets a friends photo', true, () => getDoc(mem(friend, 'fri')));
    await expect('per-friend query', true, () => photos(friend, where('ownerId', '==', host.uid), where('visibility', '==', 'friends'), ...NEWEST));
    await expect('per-friend query for one night', true, () =>
      photos(friend, where('ownerId', '==', host.uid), where('visibility', '==', 'friends'), where('nightKey', '==', night)));
    await expect('friends query using in', false, () => photos(friend, where('ownerId', 'in', [host.uid, stranger.uid]), where('visibility', '==', 'friends')));
    await expect('stranger gets a friends photo', false, () => getDoc(mem(stranger, 'fri')));
    await expect('stranger runs the friends query on you', false, () => photos(stranger, where('ownerId', '==', host.uid), where('visibility', '==', 'friends')));
    const SQUAD = [where('squadId', '==', 'night-squad'), where('visibility', '==', 'squad')];
    await expect('squad member gets a squad photo', true, () => getDoc(mem(friend, 'squ')));
    await expect('squad query', true, () => photos(friend, ...SQUAD, ...NEWEST));
    await expect('non-member gets a squad photo', false, () => getDoc(mem(stranger, 'squ')));
    await expect('non-member runs the squad query', false, () => photos(stranger, ...SQUAD));
    await expect('a friend gets a private photo', false, () => getDoc(mem(friend, 'pri')));
    await expect('owner gets a private photo', true, () => getDoc(mem(host, 'pri')));
    await expect('own photos, newest first', true, () => photos(host, where('ownerId', '==', host.uid), ...NEWEST));
    await expect('own photos for a period', true, () =>
      photos(host, where('ownerId', '==', host.uid), where('nightKey', '>=', '2026-11-01'), where('nightKey', '<=', '2026-11-31')));
    await expect('another user lists all your photos', false, () => photos(friend, where('ownerId', '==', host.uid)));

    // Likes
    const likeDoc = (client, id, uid = client.uid) => doc(client.db, 'memories', id, 'likes', uid);
    const like = (client, id, step = 1) => {
      const batch = writeBatch(client.db);
      if (step > 0) batch.set(likeDoc(client, id), { createdAt: serverTimestamp() });
      else batch.delete(likeDoc(client, id));
      batch.update(mem(client, id), { likeCount: increment(step) });
      return batch.commit();
    };
    await expect('own like doc before it exists', true, () => getDoc(likeDoc(stranger, 'pub')));
    await expect('a like without the +1', false, () => setDoc(likeDoc(stranger, 'pub'), { createdAt: serverTimestamp() }));
    await expect('a +2', false, () => {
      const batch = writeBatch(stranger.db);
      batch.set(likeDoc(stranger, 'pub'), { createdAt: serverTimestamp() });
      batch.update(mem(stranger, 'pub'), { likeCount: increment(2) });
      return batch.commit();
    });
    await expect('like a public photo', true, () => like(stranger, 'pub'));
    await expect('a second +1 while the like exists', false, () => updateDoc(mem(stranger, 'pub'), { likeCount: increment(1) }));
    await expect('like twice', false, () => like(stranger, 'pub'));
    await expect('read who liked it', false, () => getDoc(likeDoc(host, 'pub', stranger.uid)));
    await expect('-1 while keeping the like', false, () => updateDoc(mem(stranger, 'pub'), { likeCount: increment(-1) }));
    await expect('delete the like without the -1', false, () => deleteDoc(likeDoc(stranger, 'pub')));
    await expect('unlike', true, () => like(stranger, 'pub', -1));
    await expect('like your own photo', false, () => like(host, 'pub'));
    await expect('like a friends photo', false, () => like(friend, 'fri'));

    // Owner edits
    await expect('owner moves a photo to private', true, () => updateDoc(mem(host, 'pub'), { visibility: 'private', ...urls(host.uid, 'pub', 'private') }));
    await expect('stranger gets it after that', false, () => getDoc(mem(stranger, 'pub')));
    await expect('owner changes visibility but keeps the old file URLs', false, () => updateDoc(mem(host, 'pub'), { visibility: 'public' }));
    await expect('owner moves it to the squad', true, () =>
      updateDoc(mem(host, 'pub'), { visibility: 'squad', squadId: 'night-squad', ...urls(host.uid, 'pub', 'squad') }));
    await expect('owner moves it back to public', true, () =>
      updateDoc(mem(host, 'pub'), { visibility: 'public', squadId: deleteField(), ...urls(host.uid, 'pub', 'public') }));
    await expect('owner sets hidden', false, () => updateDoc(mem(host, 'pub'), { hidden: true }));
    await expect('owner edits the venue', false, () => updateDoc(mem(host, 'pub'), { venueName: 'Elsewhere' }));
    await expect("stranger edits someone's visibility", false, () => updateDoc(mem(stranger, 'pub'), { visibility: 'private' }));
    await expect("stranger deletes someone's photo", false, () => deleteDoc(mem(stranger, 'pub')));

    // Reports and a server hide
    const report = (client, id, data) => setDoc(doc(client.db, 'reports', id), { memoryId: 'pub', reason: 'Nudity', createdAt: serverTimestamp(), ...data });
    await expect('report a photo', true, () => report(stranger, `pub_${stranger.uid}`));
    await expect('report the same photo again', false, () => report(stranger, `pub_${stranger.uid}`));
    await expect("a report under someone else's uid", false, () => report(stranger, `pub_${friend.uid}`));
    await expect('a report whose memoryId does not match its id', false, () => report(friend, `pub_${friend.uid}`, { memoryId: 'fri' }));
    const chatReport = (client, chatId) => report(client, `${chatId}_${client.uid}`, { memoryId: chatId, reason: 'x'.repeat(200) });
    await seed('squads/night-squad/messages/msg1', { senderId: { stringValue: host.uid }, text: { stringValue: 'hi' } });
    await expect('a member reports a chat message', true, () => chatReport(friend, 'chat~night-squad~msg1'));
    await expect('a stranger reports a chat message', false, () => chatReport(stranger, 'chat~night-squad~msg1'));
    await expect('report a message that does not exist', false, () => chatReport(friend, 'chat~night-squad~nope'));
    await expect('report a message in a made-up squad', false, () => chatReport(friend, 'chat~nope~msg1'));
    const personReport = (client, uid) => report(client, `user~${uid}_${client.uid}`, { memoryId: `user~${uid}`, reason: 'Person' });
    await expect('report a person', true, () => personReport(stranger, host.uid));
    await expect('report a person who does not exist', false, () => personReport(stranger, 'nobody'));
    await expect('report a photo that does not exist', false, () => report(stranger, `nope_${stranger.uid}`, { memoryId: 'nope' }));
    await expect('read a report', false, () => getDoc(doc(stranger.db, 'reports', `pub_${stranger.uid}`)));
    await expect('list reports', false, () => getDocs(collection(stranger.db, 'reports')));
    await expect('clear a report', false, () => deleteDoc(doc(stranger.db, 'reports', `pub_${stranger.uid}`)));
    await expect("hide someone else's photo", false, () => updateDoc(mem(stranger, 'pub'), { hidden: true }));
    await expect('delete a chat message', false, () => deleteDoc(doc(host.db, 'squads', 'squad1', 'messages', 'msg1')));

    // The admin console: review a report, hide or keep, then clear it.
    await emulatorAuthReset();
    const reviewer = await signedInClient('reviewer', 'kiransoodyall03@gmail.com');
    await expect('the admin email before it is verified', false, () => getDocs(collection(reviewer.db, 'reports')));
    await verifyEmail(reviewer);
    await expect('admin reads the action log', true, () => getDocs(query(collection(reviewer.db, 'adminLog'), orderBy('at', 'desc'), limit(100))));
    await expect('admin writes the action log', false, () => addDoc(collection(reviewer.db, 'adminLog'), { action: 'x' }));
    await expect('a user reads the action log', false, () => getDocs(collection(stranger.db, 'adminLog')));
    await expect('admin lists reports', true, () => getDocs(collection(reviewer.db, 'reports')));
    await expect('admin opens a photo by id', true, () => getDoc(mem(reviewer, 'fri')));
    await expect('admin lists friends-only photos', false, () => getDocs(query(collection(reviewer.db, 'memories'), where('visibility', '==', 'friends'))));
    await expect("admin edits anything else on a photo", false, () => updateDoc(mem(reviewer, 'pub'), { hidden: true, venueName: 'x' }));
    await expect('admin hides a photo and clears its report', true, async () => {
      const batch = writeBatch(reviewer.db);
      batch.update(mem(reviewer, 'pub'), { hidden: true });
      batch.delete(doc(reviewer.db, 'reports', `pub_${stranger.uid}`));
      await batch.commit();
    });
    await expect('admin removes a chat message', true, () => deleteDoc(doc(reviewer.db, 'squads', 'squad1', 'messages', 'msg1')));
    await expect('stranger gets a hidden public photo', false, () => getDoc(mem(stranger, 'pub')));
    await expect('like a hidden photo', false, () => like(stranger, 'pub'));
    await expect('owner still gets their hidden photo', true, () => getDoc(mem(host, 'pub')));

    // Night links: one QR links one person, for one night.
    const token = '0f9d3a52-1111-4222-8333-444455556666';
    const inMinutes = (m) => Timestamp.fromMillis(Date.now() + m * 60e3);
    const invite = (client, id, data = {}) => setDoc(doc(client.db, 'nightInvites', id), { ownerId: client.uid, nightKey: night, expiresAt: inMinutes(8), ...data });
    const linkRef = (client, other, key = night) => doc(client.db, 'nightLinks', `${[client.uid, other.uid].sort().join('_')}_${key}`);
    const link = (client, other, tok, { keepInvite = false, key = night } = {}) => {
      const batch = writeBatch(client.db);
      batch.set(linkRef(client, other, key), { users: [client.uid, other.uid].sort(), nightKey: key, token: tok, createdAt: serverTimestamp() });
      if (!keepInvite) batch.delete(doc(client.db, 'nightInvites', tok));
      return batch.commit();
    };
    const LINKED = (v) => [where('ownerId', '==', host.uid), where('nightKey', '==', night), where('visibility', '==', v)];
    await expect('an invite that lasts an hour', false, () => invite(host, token, { expiresAt: inMinutes(60) }));
    await expect('an invite for someone else', false, () => invite(host, token, { ownerId: friend.uid }));
    await expect('a night invite', true, () => invite(host, token));
    await expect('the scanner gets the invite', true, () => getDoc(doc(stranger.db, 'nightInvites', token)));
    await expect('list invites', false, () => getDocs(collection(stranger.db, 'nightInvites')));
    await expect('delete an invite without linking', false, () => deleteDoc(doc(stranger.db, 'nightInvites', token)));
    await expect('link without an invite', false, () => link(stranger, host, 'no-such-token-no-such-token-no-such'));
    await expect('link but keep the invite alive', false, () => link(stranger, host, token, { keepInvite: true }));
    await expect('link for another night', false, () => link(stranger, host, token, { key: '2026-11-28' }));
    await expect('link to yourself', false, () => link(host, host, token));
    await expect('linked query before linking', false, () => photos(stranger, ...LINKED('friends')));
    await expect('your own link before it exists', true, () => getDoc(linkRef(stranger, host)));
    await expect('scan: link and delete the invite in one batch', true, () => link(stranger, host, token));
    await expect('a third person links with the same token', false, () => link(friend, host, token));
    await expect('list your links', true, () => getDocs(query(collection(stranger.db, 'nightLinks'), where('users', 'array-contains', stranger.uid))));
    await expect('another user gets your link', false, () => getDoc(doc(friend.db, linkRef(stranger, host).path)));
    for (const v of ['public', 'friends', 'squad']) await expect(`linked query: ${v}`, true, () => photos(stranger, ...LINKED(v)));
    await expect('linked query: private', false, () => photos(stranger, ...LINKED('private')));
    await expect('linked user gets a private photo', false, () => getDoc(mem(stranger, 'pri')));
    await expect('rewrite a link', false, () => updateDoc(linkRef(stranger, host), { nightKey: '2026-11-28' }));
    await expect('the other person unlinks', true, () => deleteDoc(linkRef(host, stranger)));
    await expect('linked query after unlinking', false, () => photos(stranger, ...LINKED('friends')));
    await seed(`nightInvites/${token}`, {
      ownerId: { stringValue: host.uid }, nightKey: { stringValue: night }, expiresAt: { timestampValue: new Date(Date.now() - 60e3).toISOString() },
    });
    await expect('link with an expired invite', false, () => link(stranger, host, token));
    await expect('owner deletes their invite', true, () => deleteDoc(doc(host.db, 'nightInvites', token)));

    // Server-only docs
    await expect('get a verifiedUsers doc', true, () => getDoc(doc(stranger.db, 'verifiedUsers', host.uid)));
    await expect('verify yourself', false, () => setDoc(doc(stranger.db, 'verifiedUsers', stranger.uid), { verifiedAt: serverTimestamp() }));
    await expect('read the leaderboard', true, () => getDoc(doc(stranger.db, 'leaderboard', 'venues')));
    await expect('write the leaderboard', false, () => setDoc(doc(stranger.db, 'leaderboard', 'venues'), { rows: [] }));

    // Friend codes and requests
    await seed('friendCodes/HOST23', { uid: { stringValue: host.uid } });
    await expect('get a friend code', true, () => getDoc(doc(stranger.db, 'friendCodes', 'HOST23')));
    await expect('list friend codes', false, () => getDocs(collection(stranger.db, 'friendCodes')));
    const request = (client, other, extra = {}) =>
      setDoc(pairRef(client, other), { users: [client.uid, other.uid], status: 'pending', requestedBy: client.uid, profiles: {}, ...extra });
    await expect("a request stored under someone else's pair id", false, () =>
      setDoc(pairRef(stranger, host), { users: [stranger.uid, friend.uid], status: 'pending', requestedBy: stranger.uid, profiles: {} }));
    await expect('part 1: a 1.3.0 request without viaCode', true, () => request(stranger, host));
    await deleteDoc(pairRef(stranger, host));
    await setDoc(doc(host.db, 'users', host.uid), { blockedUids: [stranger.uid] }, { merge: true });
    await expect('part 1: request to someone who blocked you', false, () => request(stranger, host));
    await setDoc(doc(host.db, 'users', host.uid), { blockedUids: [] }, { merge: true });

    // The same file with the part 2 line switched on.
    const part2 = source.replace('// PART2 ', '');
    if (part2 === source) throw new Error('PART2 marker not found: if part 2 is live, drop the part 1 check above');
    await loadRules(part2);
    await expect('part 2: request with no code, not verified', false, () => request(stranger, host));
    await expect("part 2: request with someone else's code", false, () => request(stranger, friend, { viaCode: 'HOST23' }));
    await expect('part 2: request by code', true, () => request(stranger, host, { viaCode: 'HOST23' }));
    await deleteDoc(pairRef(stranger, host));
    await seed(`verifiedUsers/${stranger.uid}`, { verifiedAt: { timestampValue: new Date().toISOString() } });
    await expect('part 2: request by uid, only one verified', false, () => request(stranger, host));
    await seed(`verifiedUsers/${host.uid}`, { verifiedAt: { timestampValue: new Date().toISOString() } });
    await expect('part 2: request by uid, both verified', true, () => request(stranger, host));
    await deleteDoc(pairRef(stranger, host));
    await expect('owner blocks someone', true, () => setDoc(doc(host.db, 'users', host.uid), { blockedUids: arrayUnion(stranger.uid) }, { merge: true }));
    await expect('part 2: request to someone who blocked you', false, () => request(stranger, host));
    await expect('part 2: request by code to someone who blocked you', false, () => request(stranger, host, { viaCode: 'HOST23' }));
    await expect('owner deletes their photo', true, () => deleteDoc(mem(host, 'fri')));
  }

  console.log(`\n${failures ? `${failures} FAILED` : 'All rule checks passed'}`);
  process.exit(failures ? 1 : 0);
}

main().catch((err) => {
  console.error('check-rules failed to run:', err);
  process.exit(1);
});
