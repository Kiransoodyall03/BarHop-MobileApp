// backfillSquadPins.js — create the squadPins/{pin} doc for every active squad.
//
// Night Engine rules deploy A adds squadPins/{pin} = {squadId, hostId, createdAt}
// so a join is one get() instead of a PIN query over every squad. Squads made
// by the 1.2.0 build (and by any new-build host whose pin write failed) have no
// pin doc. Run this after rules deploy A, and AGAIN right before rules deploy
// B: deploy B denies the legacy PIN query, so a squad without a pin doc can no
// longer be joined.
//
// A PIN already claimed by ANOTHER active squad is a clash (old builds never
// checked uniqueness): that squad gets a fresh PIN, written to the squad doc
// and its new pin doc in one transaction, and is listed so the host can be told.
// A pin doc left behind by an ended or deleted squad is reclaimed instead.
//
// ── Where to run it ─────────────────────────────────────────────────────────
// Firebase Admin SDK: run it from the Creator WEBAPP repo (which has
// `firebase-admin` installed); this mobile repo has no admin package. Point
// GOOGLE_APPLICATION_CREDENTIALS at a service-account key (Windows path with
// forward slashes, e.g. C:/Users/... — NOT Git Bash /c/...):
//
//    export GOOGLE_APPLICATION_CREDENTIALS="C:/path/to/service-account.json"
//    node backfillSquadPins.js              # DRY RUN — reports, writes nothing
//    node backfillSquadPins.js --confirm    # create pin docs, re-PIN clashes

const crypto = require('crypto');
const admin = require('firebase-admin');
admin.initializeApp();
const db = admin.firestore();

const CONFIRM = process.argv.slice(2).includes('--confirm');

// Must match PIN_CHARSET / PIN_LENGTH in src/services/squadService.ts.
const PIN_CHARSET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const PIN_LENGTH = 6;
const MAX_PIN_TRIES = 10;

function generatePin() {
  let pin = '';
  for (let i = 0; i < PIN_LENGTH; i++) pin += PIN_CHARSET[crypto.randomInt(PIN_CHARSET.length)];
  return pin;
}

const pinRef = (pin) => db.collection('squadPins').doc(pin);
const pinDoc = (squadId, hostId) => ({
  squadId,
  hostId,
  createdAt: admin.firestore.FieldValue.serverTimestamp(),
});

/** True when the pin doc points at a squad that is gone or no longer active. */
async function isStale(pinSnap) {
  const squad = await db.collection('squads').doc(pinSnap.data().squadId).get();
  return !squad.exists || squad.data().isActive !== true;
}

/** Gives the squad a fresh, unclaimed PIN. Returns it, or null after MAX_PIN_TRIES. */
async function rePin(squadRef, hostId) {
  for (let i = 0; i < MAX_PIN_TRIES; i++) {
    const pin = generatePin();
    const claimed = await db.runTransaction(async (tx) => {
      if ((await tx.get(pinRef(pin))).exists) return false;
      tx.update(squadRef, { pin });
      tx.create(pinRef(pin), pinDoc(squadRef.id, hostId));
      return true;
    });
    if (claimed) return pin;
  }
  return null;
}

async function main() {
  const squads = await db.collection('squads').where('isActive', '==', true).get();
  console.log(`Found ${squads.size} active squad(s).`);

  const tally = { ok: 0, created: 0, reclaimed: 0, rePinned: 0, skipped: 0 };
  const rePinned = [];
  // PINs claimed earlier in THIS run, so a dry run reports clashes between two
  // squads that both lack a pin doc.
  const claimedThisRun = new Map();

  for (const doc of squads.docs) {
    const { pin, hostId } = doc.data();
    if (typeof pin !== 'string' || !pin || typeof hostId !== 'string' || !hostId) {
      console.warn(`  ! ${doc.id}: no pin or hostId — skipped`);
      tally.skipped += 1;
      continue;
    }

    const existing = await pinRef(pin).get();
    if (existing.exists && existing.data().squadId === doc.id) {
      tally.ok += 1;
      continue;
    }

    const stale = existing.exists && (await isStale(existing));
    if ((!existing.exists || stale) && !claimedThisRun.has(pin)) {
      claimedThisRun.set(pin, doc.id);
      console.log(`  + ${doc.id}: ${stale ? 'reclaim stale' : 'create'} squadPins/${pin}`);
      if (CONFIRM) await pinRef(pin).set(pinDoc(doc.id, hostId));
      tally[stale ? 'reclaimed' : 'created'] += 1;
      continue;
    }

    // Another ACTIVE squad already owns this PIN.
    const owner = claimedThisRun.get(pin) ?? existing.data().squadId;
    console.log(`  ~ ${doc.id}: PIN ${pin} clashes with squad ${owner} — re-PIN`);
    if (CONFIRM) {
      const fresh = await rePin(doc.ref, hostId);
      if (!fresh) {
        console.error(`  ! ${doc.id}: no free PIN after ${MAX_PIN_TRIES} tries — rerun`);
        tally.skipped += 1;
        continue;
      }
      rePinned.push({ squadId: doc.id, hostId, from: pin, to: fresh });
    }
    tally.rePinned += 1;
  }

  console.log('\nSummary:', tally);
  if (rePinned.length) {
    console.log('\nRe-PINned squads (the host sees the new PIN in the lobby; tell them if needed):');
    rePinned.forEach((r) => console.log(`  ${r.squadId}  host=${r.hostId}  ${r.from} → ${r.to}`));
  }
  if (!CONFIRM) console.log('\nDRY RUN — nothing written. Re-run with --confirm to write.');
}

main().catch((err) => {
  console.error('backfillSquadPins failed:', err);
  process.exit(1);
});
