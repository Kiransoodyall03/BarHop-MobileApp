// reportVenuesWithoutCoords.js — list published venues that have no coordinates.
//
// READ-ONLY. The Night Engine deck keeps only venues it can place: a Creator
// venue without latitude/longitude borrows them from the Foursquare stub with
// the same placeId, and is otherwise EXCLUDED from solo and squad decks until
// the webapp back-fills it. Run this before the app release and hand the
// "excluded" list to the webapp side (its functions/scripts/backfillVenueCoords.js).
//
// ── Where to run it ─────────────────────────────────────────────────────────
// Firebase Admin SDK: run it from the Creator WEBAPP repo (which has
// `firebase-admin` installed); this mobile repo has no admin package. Point
// GOOGLE_APPLICATION_CREDENTIALS at a service-account key (Windows path with
// forward slashes, e.g. C:/Users/... — NOT Git Bash /c/...):
//
//    export GOOGLE_APPLICATION_CREDENTIALS="C:/path/to/service-account.json"
//    node reportVenuesWithoutCoords.js

const admin = require('firebase-admin');
admin.initializeApp();
const db = admin.firestore();

const hasCoords = (v) =>
  typeof v?.latitude === 'number' &&
  typeof v?.longitude === 'number' &&
  Number.isFinite(v.latitude) &&
  Number.isFinite(v.longitude);

async function main() {
  const [venues, snapshots] = await Promise.all([
    db.collection('venues').where('published', '==', true).get(),
    db.collection('districtVenues').get(),
  ]);

  // placeId → district of a stub that can lend its coordinates.
  const stubDistrict = new Map();
  for (const snap of snapshots.docs) {
    for (const stub of snap.data().venues ?? []) {
      if (stub?.placeId && hasCoords(stub)) stubDistrict.set(stub.placeId, snap.id);
    }
  }

  const missing = venues.docs.filter((d) => !hasCoords(d.data()));
  const borrowing = missing.filter((d) => stubDistrict.has(d.data().placeId));
  const excluded = missing.filter((d) => !stubDistrict.has(d.data().placeId));

  console.log(`${venues.size} published venue(s); ${missing.length} without coordinates.\n`);
  console.log(`EXCLUDED from decks until back-filled (${excluded.length}):`);
  console.log('id,name,placeId,ownerId');
  for (const d of excluded) {
    const v = d.data();
    console.log([d.id, JSON.stringify(v.name ?? ''), v.placeId ?? '', v.ownerId ?? ''].join(','));
  }
  console.log(`\nShown, borrowing coordinates from their stub (${borrowing.length}):`);
  for (const d of borrowing) {
    const v = d.data();
    console.log(`  ${d.id}  "${v.name ?? ''}"  placeId=${v.placeId}  stub in ${stubDistrict.get(v.placeId)}`);
  }
}

main().catch((err) => {
  console.error('reportVenuesWithoutCoords failed:', err);
  process.exit(1);
});
