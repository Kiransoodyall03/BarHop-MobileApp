/* eslint-disable max-len, valid-jsdoc, require-jsdoc -- ported from BarHop-MobileApp/cloud-functions, which documents with plain comments */

// forceWrapped.js — build one Wrapped period on demand.
//
// publishWrapped runs on the 1st and 9th only. Use this to check a month after
// a deploy, rebuild after fixing data, or build a test annual before 2027 (the
// 2027 guard lives in the schedule, not in runWrapped). It calls runWrapped()
// from the function module rather than copying any logic, so nothing here can
// drift from production.
//
// ── Where to run it ─────────────────────────────────────────────────────────
// From the Creator WEBAPP repo's functions/scripts/ (it has firebase-admin and
// firebase-functions; this mobile repo has neither). Copy this file there next
// to forceDistrictRefresh.js, with publishWrapped.js in functions/.
//    export GOOGLE_APPLICATION_CREDENTIALS="C:/Users/humai/keys/admin.json"
//    node forceWrapped.js 2026-11                   # DRY RUN: builds, prints, writes nothing
//    node forceWrapped.js 2026-11 --confirm         # writes wrapped/{uid}_2026-11, no pushes
//    node forceWrapped.js 2026-11 --confirm --push  # also sends the monthly push (careful: real users)
//
// ── Cost ────────────────────────────────────────────────────────────────────
// Reads every visit and memory in the period, plus one users doc per active
// user and the friendships of people who overlapped: a few thousand reads for a
// month at today's scale. A rerun overwrites with set(), so it is safe to repeat.

const admin = require("firebase-admin");
admin.initializeApp();
const db = admin.firestore();

const {runWrapped} = require("../publishWrapped");

const args = process.argv.slice(2);
const period = args.find((a) => !a.startsWith("--"));
const CONFIRM = args.includes("--confirm");
const PUSH = args.includes("--push");

(async () => {
  if (!period || !/^\d{4}(-(0[1-9]|1[0-2]))?$/.test(period)) {
    throw new Error("Usage: node forceWrapped.js <YYYY-MM | YYYY> [--confirm] [--push]");
  }
  if (PUSH && !CONFIRM) throw new Error("--push needs --confirm.");

  const docs = await runWrapped(db, period, {push: PUSH, write: CONFIRM});
  const built = Object.entries(docs);
  console.log(`period:        ${period}`);
  console.log(`users built:   ${built.length}`);
  for (const [uid, d] of built.slice(0, 10)) {
    console.log(`  ${uid}: ${d.nights} nights, top ${d.topVenues[0]?.name ?? "-"}, crew ${d.crew.length}, top photo ${d.topPhoto ? "yes" : "no"}${d.persona ? `, ${d.persona}` : ""}`);
  }
  if (built.length > 10) console.log(`  …and ${built.length - 10} more`);
  console.log(CONFIRM ? `\nWritten${PUSH ? " and pushed" : " (no pushes)"}.` : "\nDRY RUN: nothing written. Re-run with --confirm.");
})()
    .then(() => process.exit(0))
    .catch((error) => {
      console.error("forceWrapped failed:", error);
      process.exit(1);
    });
