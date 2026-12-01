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

/** One signed-in client per user, each with its own app instance. */
async function signedInClient(name) {
  const app = initializeApp({ projectId: PROJECT_ID, apiKey: 'demo-key' }, name);
  const auth = getAuth(app);
  connectAuthEmulator(auth, `http://${AUTH}`, { disableWarnings: true });
  const db = getFirestore(app);
  const [host, port] = FIRESTORE.split(':');
  connectFirestoreEmulator(db, host, Number(port));
  const cred = await createUserWithEmailAndPassword(
    auth,
    `${name}-${Date.now()}@example.test`,
    `pw-${Math.random().toString(36).slice(2)}`
  );
  return { db, uid: cred.user.uid };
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
  await emulatorRequest('PUT', `/emulator/v1/projects/${PROJECT_ID}:securityRules`, {
    rules: { files: [{ name: 'firestore.rules', content: fs.readFileSync(RULES_FILE, 'utf8') }] },
  });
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
  await expect('venueName over 120 chars', false, () =>
    addDoc(msgs(joiner.db), msg(joiner.uid, { venueId: 'v1', venueName: 'x'.repeat(121) }))
  );
  await expect('member writes own memberPushTokens key', true, () =>
    updateDoc(doc(joiner.db, 'squads', squadRef.id), { [`memberPushTokens.${joiner.uid}`]: 'ExponentPushToken[t]' })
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
  }

  // ── Memory Map + Wrapped, slice B checks (memories, likes, links, reports, friendships) ──
  {
    // Interim memories block: owner-only reads, no client writes.
    await emulatorRequest('PATCH', `/v1/projects/${PROJECT_ID}/databases/(default)/documents/memories/m1`, {
      fields: { ownerId: { stringValue: host.uid }, visibility: { stringValue: 'public' }, nightKey: { stringValue: '2026-11-06' } },
    });
    await expect('owner gets their own photo', true, () => getDoc(doc(host.db, 'memories', 'm1')));
    await expect('owner lists their photos for a period', true, () =>
      getDocs(query(collection(host.db, 'memories'), where('ownerId', '==', host.uid), where('nightKey', '>=', '2026-11-01'), where('nightKey', '<=', '2026-11-31'))));
    await expect('another user gets your photo', false, () => getDoc(doc(stranger.db, 'memories', 'm1')));
    await expect('another user lists your photos', false, () =>
      getDocs(query(collection(stranger.db, 'memories'), where('ownerId', '==', host.uid))));
    await expect('a client writes a photo doc', false, () => setDoc(doc(host.db, 'memories', 'm2'), { ownerId: host.uid }));
  }

  console.log(`\n${failures ? `${failures} FAILED` : 'All rule checks passed'}`);
  process.exit(failures ? 1 : 0);
}

main().catch((err) => {
  console.error('check-rules failed to run:', err);
  process.exit(1);
});
