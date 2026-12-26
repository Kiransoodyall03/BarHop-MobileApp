// deck-sim entry point. Build and run (plan Verification):
//   TZ=Africa/Johannesburg npx tsc -p scripts/deck-sim && node .deck-sim/scripts/deck-sim/run.js
// Prints PASS or FAIL per section and exits 1 on any failure. No dependencies.

import { runControllerSessions } from './controller';
import { buildWorld, poolFor, ROSEBANK } from './fixtures';
import { ADULT_CATEGORY } from '../../src/deck/vocab';
import { isSensitiveVenue } from '../../src/deck/features';
import { beginSection, check, FRIDAY_2130, guard, results, type Failure } from './harness';
import { runRecordTables } from './records-cases';
import { SCENARIOS } from './scenarios';
import { runNotificationCases } from './notifications-cases';
import { runBlockedWordCases } from './blocked-words-cases';
import { runVisitCases } from './visits-cases';
import { runMemoryPinCases } from './memory-pins-cases';
import { runWrappedPhotoCases } from './wrapped-photos-cases';
import { runReachCases } from './reach-cases';

const started = Date.now();
const sections: { name: string; failures: number; checks: number; ms: number }[] = [];

function section(name: string, fn: () => void): void {
  beginSection(name);
  const before = results();
  const checks0 = before.checks;
  const failures0 = before.failures.length;
  const t0 = Date.now();
  guard(name, fn);
  const after = results();
  sections.push({ name, checks: after.checks - checks0, failures: after.failures.length - failures0, ms: Date.now() - t0 });
}

const world = buildWorld(FRIDAY_2130);
section('fixtures', () => {
  check('fixtures: about 1,200 stubs', world.stubs.length === 1200);
  check('fixtures: 150 Creator venues', world.creators.length === 150);
  check('fixtures: 10 LGBTQ+ Creator venues', world.creators.filter((v) => v.lgbtqFriendly === true).length === 10);
  check('fixtures: 10 Creator venues without coordinates', world.creators.filter((v) => v.latitude === undefined).length === 10);
  check('fixtures: 25 Cape Town venues', world.capeTown.length === 25);
});

// Likes on these venues must never reach the document friends can read.
section('sensitive venues', () => {
  const plain = world.creators.find((v) => v.lgbtqFriendly !== true)!;
  check('LGBTQ+ venues are sensitive', world.creators.filter((v) => v.lgbtqFriendly).every(isSensitiveVenue));
  check('adult venues are sensitive', isSensitiveVenue({ ...plain, categories: [ADULT_CATEGORY] }));
  check('an ordinary venue is not', !isSensitiveVenue({ ...plain, categories: ['Pub'] }));
  check('an unreadable venue counts as sensitive', isSensitiveVenue(null as never));
});

const env = { world, pool: poolFor(world, [ROSEBANK]) };
for (const [name, fn] of SCENARIOS) section(`scenario ${name}`, () => fn(env));
section('records case tables', runRecordTables);
section('controller sessions', () => runControllerSessions(world));
section('visits', runVisitCases);
section('memory pins', runMemoryPinCases);
section('notifications', runNotificationCases);
section('blocked words', runBlockedWordCases);
section('wrapped photos', runWrappedPhotoCases);
section('reach and squad match', runReachCases);

const { checks, failures, notes } = results();
for (const s of sections) {
  console.log(`${s.failures === 0 ? 'PASS' : 'FAIL'}  ${s.name}  (${s.checks} checks${s.failures ? `, ${s.failures} failed` : ''}, ${s.ms} ms)`);
}
if (notes.length) {
  console.log('\nNotes:');
  for (const n of notes) console.log(`  ${n}`);
}
if (failures.length) {
  // One line per distinct check, with a count and the first few details.
  const groups = new Map<string, Failure[]>();
  for (const f of failures) {
    const key = `[${f.section}] ${f.name}`;
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  console.log(`\nFailures (${failures.length} in ${groups.size} distinct checks):`);
  for (const [key, list] of groups) {
    console.log(`  FAIL ${key}  x${list.length}`);
    for (const f of list.slice(0, 3)) if (f.detail) console.log(`       ${f.detail}`);
  }
}
console.log(`\n${failures.length === 0 ? 'PASS' : 'FAIL'}: ${checks} checks, ${failures.length} failed, ${Date.now() - started} ms`);
process.exitCode = failures.length === 0 ? 0 : 1;
