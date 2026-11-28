// backfillSwipeExpiresAt.js — give existing left-swipe records their TTL.
//
// Night Engine retention: a LEFT-swipe record with passCount < 3 expires 18
// months after its latest verdict (users/*/swipedVenues/*.expiresAt, a TTL
// field). The app sets it on every new write; this script back-fills records
// written before that release. v1 records have no updatedAt, so for them this
// is swipedAt + 18 months. Right-swipe and 3-pass records never get one, so
// "liked venues never return" and "passed 3 times never returns" hold. Records
// that already carry expiresAt are left alone.
//
// ⚠️  A record swiped more than 18 months ago gets an expiresAt in the past,
// and Firestore's TTL deletes it within about a day. That IS the disclosed
// retention policy; the dry run counts them so you know before you run it.
//
// Run AFTER rules deploy A and the indexes are READY: the scan orders by
// swipedAt across the collection group, which needs the new COLLECTION_GROUP
// index (firestore.indexes.json). Records without a swipedAt are skipped.
//
// ── Where to run it ─────────────────────────────────────────────────────────
// Firebase Admin SDK: run it from the Creator WEBAPP repo (which has
// `firebase-admin` installed); this mobile repo has no admin package. Point
// GOOGLE_APPLICATION_CREDENTIALS at a service-account key (Windows path with
// forward slashes, e.g. C:/Users/... — NOT Git Bash /c/...):
//
//    export GOOGLE_APPLICATION_CREDENTIALS="C:/path/to/service-account.json"
//    node backfillSwipeExpiresAt.js              # DRY RUN — counts, writes nothing
//    node backfillSwipeExpiresAt.js --confirm    # write expiresAt

const admin = require('firebase-admin');
admin.initializeApp();
const db = admin.firestore();

const CONFIRM = process.argv.slice(2).includes('--confirm');
const PAGE_SIZE = 500;
const RETENTION_MONTHS = 18;

// Same arithmetic as the app (addUtcMonths in the BRIEF), so both agree to the ms.
function addUtcMonths(ms, months) {
  const d = new Date(ms);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.getTime();
}

const toMs = (v) => (v && typeof v.toMillis === 'function' ? v.toMillis() : null);

async function main() {
  const now = Date.now();
  const writer = CONFIRM ? db.bulkWriter() : null;
  const tally = { scanned: 0, written: 0, alreadyExpired: 0, hasTtl: 0, notEligible: 0 };

  let last = null;
  for (;;) {
    let page = db.collectionGroup('swipedVenues').orderBy('swipedAt').limit(PAGE_SIZE);
    if (last) page = page.startAfter(last);
    const snap = await page.get();

    for (const doc of snap.docs) {
      tally.scanned += 1;
      const data = doc.data();
      if (data.expiresAt) {
        tally.hasTtl += 1;
        continue;
      }
      const passCount = typeof data.passCount === 'number' ? data.passCount : 1;
      const from = toMs(data.updatedAt) ?? toMs(data.swipedAt);
      if (data.direction !== 'left' || passCount >= 3 || from === null) {
        tally.notEligible += 1;
        continue;
      }
      const expiresAt = addUtcMonths(from, RETENTION_MONTHS);
      if (expiresAt <= now) tally.alreadyExpired += 1;
      tally.written += 1;
      if (writer) {
        writer
          .update(doc.ref, { expiresAt: admin.firestore.Timestamp.fromMillis(expiresAt) })
          .catch((err) => console.warn(`  ! ${doc.ref.path}: ${err.message}`));
      }
    }

    if (tally.scanned % 5000 < PAGE_SIZE) console.log(`  …scanned ${tally.scanned}`);
    if (snap.size < PAGE_SIZE) break;
    last = snap.docs[snap.docs.length - 1];
  }

  if (writer) await writer.close();
  console.log('\nSummary:', tally);
  console.log(
    `${tally.alreadyExpired} of the ${tally.written} ${CONFIRM ? 'written' : 'eligible'} ` +
      'record(s) are past 18 months and will be removed by TTL within about a day.'
  );
  if (!CONFIRM) console.log('\nDRY RUN — nothing written. Re-run with --confirm to write.');
}

main().catch((err) => {
  console.error('backfillSwipeExpiresAt failed:', err);
  process.exit(1);
});
