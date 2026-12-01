// cleanWrappedTestData.js — removes Wrapped test data seeded onto one account.
//
// Device tests of Wrapped need visits and photos that real use hasn't made yet,
// so test data is seeded with testSeed: true on every doc and test-* storage
// files. This deletes exactly that for one uid: visits and memories with
// testSeed == true, their storage files, and the given Wrapped periods (built
// from the test visits). Real docs, without testSeed, are never touched.
//
// Run it before the next publishWrapped run on the 9th rebuilds the month from
// the test visits, or rerun publishWrapped/forceWrapped after it.
//
// ── Where to run it ─────────────────────────────────────────────────────────
// Firebase Admin SDK, so from the Creator WEBAPP repo (firebase-admin installed)
// or with NODE_PATH pointing at its functions/node_modules:
//    export GOOGLE_APPLICATION_CREDENTIALS="C:/Users/humai/keys/barhop-admin.json"
//    node cleanWrappedTestData.js <uid> 2026-11                # DRY RUN: lists what would go
//    node cleanWrappedTestData.js <uid> 2026-11 --confirm      # deletes it

const admin = require("firebase-admin");
admin.initializeApp({storageBucket: "barhop-creator-webapp-ee9a8.firebasestorage.app"});
const db = admin.firestore();

const args = process.argv.slice(2);
const uid = args[0];
const periods = args.slice(1).filter((a) => !a.startsWith("--"));
const CONFIRM = args.includes("--confirm");

(async () => {
  if (!uid || periods.some((p) => !/^\d{4}(-(0[1-9]|1[0-2]))?$/.test(p))) {
    throw new Error("Usage: node cleanWrappedTestData.js <uid> [YYYY-MM | YYYY ...] [--confirm]");
  }
  const seeded = async (col) => (await db.collection(col).where("ownerId", "==", uid).where("testSeed", "==", true).get()).docs;
  const [visits, memories] = await Promise.all([seeded("visits"), seeded("memories")]);
  const wrapped = (await Promise.all(periods.map((p) => db.doc(`wrapped/${uid}_${p}`).get()))).filter((s) => s.exists);
  const files = memories.map((m) => `memories/${uid}/${m.data().visibility}/${m.id}_front.jpg`);

  console.log(`visits:   ${visits.length}`);
  console.log(`memories: ${memories.length} (+ ${files.length} storage files)`);
  console.log(`wrapped:  ${wrapped.map((s) => s.id).join(", ") || "none"}`);
  if (!CONFIRM) return console.log("\nDRY RUN: nothing deleted. Re-run with --confirm.");

  const bucket = admin.storage().bucket();
  for (const f of files) await bucket.file(f).delete({ignoreNotFound: true});
  const writer = db.bulkWriter();
  for (const d of [...visits, ...memories, ...wrapped]) writer.delete(d.ref);
  await writer.close();
  console.log("\nDeleted.");
})()
    .then(() => process.exit(0))
    .catch((error) => {
      console.error("cleanWrappedTestData failed:", error.message);
      process.exit(1);
    });
