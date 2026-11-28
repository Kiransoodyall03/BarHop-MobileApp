// The 200 seeded controller sessions (plan Verification). Each run models
// SwipeDeck's own index over session.items(), injects context changes between a
// card landing and onSwiped (and again before the hook's setTimeout(0) flush),
// and checks BRIEF 4.1 / 4.4 / 4.6 / 4.10 / 4.11 after every flush: locked
// prefix identity, no duplicates, no judged venue unless an eligible return, ad
// rules and stable ad ids, exhaustion and revival, squad set equality, error
// containment through SessionInit.engine, the dwell clock, and rewind.

import type { DeckItem, SwipeDirection, VenueWithId } from '../../src/types';
import { DEFAULT_DECK_CONFIG } from '../../src/deck/config';
import { applyWriteToHistory } from '../../src/deck/records';
import { createDeckSession } from '../../src/deck/session';
import { applySignal, applySwipe, deleteTaste, emptyTaste, undoSwipe } from '../../src/deck/taste';
import { nightKeyOf } from '../../src/deck/time';
import type {
  CardSignals,
  DeckSession,
  FriendLiker,
  HistoryEntry,
  RankContextInput,
  ReturnReason,
  SquadRankInfo,
  SwipeHistory,
  TasteDelta,
  TasteDoc,
  VibeMode,
} from '../../src/deck/types';
import {
  buildHistoryRecords,
  coordsOf,
  ctxInput,
  EMPTY_HISTORY,
  fixCentre,
  historyOf,
  JHB_DISTRICTS,
  offsetKm,
  poolFor,
  throwingEngine,
  type World,
} from './fixtures';
import { check, DAY_MS, deepEqual, findUndefined, FRIDAY_2130, guard, makeRng, note, stableStringify, type Rng } from './harness';
import { checkChips, checkDeckShape, checkFallbackOrder, checkReturnCap, lookup, venuesOf } from './oracles';
import { makeSwiper, type Swiper } from './swipers';

const RUNS = 200;
const DWELL_CAP_MS = 60_000;
const VIBES: (VibeMode | null)[] = [null, 'chill', 'dinner', 'bigNight', 'date', 'boys', 'girls', 'sunrise'];

type Kind = 'solo' | 'squad';

interface LastSwipe {
  index: number;
  venueId: string;
  direction: SwipeDirection;
  prior: HistoryEntry | null;
}

interface Member {
  uid: string;
  label: string;
  swiper: Swiper;
  session: DeckSession;
  ctx: RankContextInput;
  /** SwipeDeck's own index (the card on top in the UI). */
  ui: number;
  /** Item index from which the deck is in the 0c fallback order; null = engine order. */
  fallbackFrom: number | null;
  /** Squad: ids judged when this session was created (squadSeen, or my likes when unreadable). */
  judged0: Set<string>;
  /** Id of the item whose dwell clock started at `clockAt`. */
  clockId: string | null;
  /** When that clock started (squad members share run.now, so their clocks run in parallel). */
  clockAt: number;
  last: LastSwipe | null;
  /** This session's taste deltas per venue (swipe + link), for tasteStore.undo. */
  deltas: Map<string, TasteDelta[]>;
  rebuilds: number;
}

interface Run {
  label: string;
  kind: Kind;
  rng: Rng;
  world: World;
  now: number;
  history: SwipeHistory;
  pool: VenueWithId[];
  catalog: VenueWithId[];
  ads: { enabled: boolean; gap: number };
  taste: TasteDoc;
  returnsTonight: string[];
  nightKey: string;
  squad: SquadRankInfo | null;
  members: Member[];
  /** The hook's module flag: after the first engine throw, new sessions start in fallback. */
  fallbackFlag: boolean;
  errors: number;
  engine: ReturnType<typeof throwingEngine> | null;
  /** The throwing engine delegates this many calls, then throws. */
  throwAfter: number;
  growCentres: { latitude: number; longitude: number }[];
}

const stats = { exhausted: 0, revived: 0, rewinds: 0, rebuilds: 0, stale: 0, adSwipes: 0, returnsSwiped: 0, landingNextChanged: 0, landingFlushes: 0, fallbackRuns: 0 };

export function runControllerSessions(world: World): void {
  for (let i = 0; i < RUNS; i += 1) {
    const kind: Kind = i % 5 === 4 ? 'squad' : 'solo';
    guard(`controller run ${i} (${kind})`, () => runOne(world, i, kind));
  }
  note(
    `controller: ${RUNS} runs; ${stats.exhausted} exhaustions, ${stats.revived} revivals, ${stats.rewinds} rewinds, ` +
      `${stats.rebuilds} rebuilds, ${stats.stale} stale swipes, ${stats.adSwipes} ad swipes, ${stats.returnsSwiped} returns swiped, ` +
      `${stats.fallbackRuns} runs in fallback; the top or visible next card changed in ${stats.landingNextChanged} of ` +
      `${stats.landingFlushes} flushes made between a landing and onSwiped`
  );
  check('controller: some decks ran out', stats.exhausted >= 5, String(stats.exhausted));
  check('controller: exhausted decks revived when the pool grew', stats.revived >= 5, String(stats.revived));
  check('controller: rewinds exercised', stats.rewinds >= 20, String(stats.rewinds));
  check('controller: ad swipes exercised', stats.adSwipes >= 20, String(stats.adSwipes));
  check('controller: second chances swiped', stats.returnsSwiped >= 5, String(stats.returnsSwiped));
}

// ── One run ─────────────────────────────────────────────────────────────────

function runOne(world: World, i: number, kind: Kind): void {
  const rng = makeRng(0x5eed0000 + i);
  const label = `run ${i} ${kind}`;
  const day = rng.int(0, 6);
  const now = FRIDAY_2130 + day * DAY_MS + rng.int(-270, 240) * 60_000; // 17:00 to 01:30 SAST
  const small = kind === 'solo' && i % 7 === 5;
  const throwing = kind === 'solo' && i % 10 === 3;
  const disabled = kind === 'solo' && i % 25 === 11;
  const startFallback = kind === 'solo' && i % 25 === 17;
  const learningOff = kind === 'solo' && i % 9 === 2;

  const home = rng.pick(JHB_DISTRICTS);
  const centre = offsetKm(home.center, rng() * 2, rng() * 360);
  const squadDistricts = rng.shuffle(JHB_DISTRICTS).slice(0, 2);
  const centres =
    kind === 'squad'
      ? squadDistricts.map((d) => ({ ...d.center, kind: 'district' as const, districtId: d.id }))
      : [fixCentre(centre)];
  const all = rng.shuffle(poolFor(world, centres));
  const size = i === 0 ? 0 : small ? rng.int(8, 20) : rng.int(90, 160);
  const pool = all.slice(0, size);
  const growCentres = [offsetKm(centre, 4, rng() * 360)];

  const history =
    kind === 'squad' || rng.chance(0.85) ? historyOf(buildHistoryRecords(world, now), now) : EMPTY_HISTORY(now);
  let taste = emptyTaste(now - 30 * DAY_MS);
  if (learningOff) taste = deleteTaste(taste, now - DAY_MS);

  const run: Run = {
    label,
    kind,
    rng,
    world,
    now,
    history,
    pool,
    catalog: world.catalog,
    ads: { enabled: kind === 'solo' ? rng.chance(0.8) : rng.chance(0.5), gap: rng.int(3, 8) },
    taste,
    returnsTonight: [],
    nightKey: nightKeyOf(now),
    squad: null,
    members: [],
    fallbackFlag: startFallback,
    errors: 0,
    engine: null,
    throwAfter: rng.int(0, 6),
    growCentres,
  };

  if (throwing) run.engine = throwingEngine(run.throwAfter);

  const base: Partial<RankContextInput> = {
    centres,
    ownFix: kind === 'solo',
    config: disabled ? { ...DEFAULT_DECK_CONFIG, enabled: false } : DEFAULT_DECK_CONFIG,
    sharesLikes: kind === 'solo' && rng.chance(0.5),
    favoriteCategories: rng.chance(0.5) ? [rng.pick(['bar', 'club', 'rooftop', 'restaurant', 'lounge'])] : [],
  };

  if (kind === 'squad') {
    const uids = ['u-a', 'u-b', 'u-c'];
    const likes: Record<string, string[]> = {};
    for (const v of all.slice(0, 40)) {
      const who = uids.filter(() => rng.chance(0.35));
      if (who.length) likes[v.id] = who;
    }
    run.squad = { squadId: `sq-${i}`, memberCount: uids.length, likes, seenVenueIds: null };
    uids.forEach((uid, k) => {
      const seen = k === 2 ? null : rng.shuffle(pool).slice(0, rng.int(0, 15)).map((v) => v.id);
      const ctx = ctxInput(now, { ...base, uid, mode: 'squad', history, taste, squad: { ...(run.squad as SquadRankInfo), seenVenueIds: seen } });
      run.members.push(newMember(run, uid, `${label} ${uid}`, makeSwiper(rng.int(1, 1e9)), ctx));
    });
  } else {
    const ctx = ctxInput(now, { ...base, uid: 'u-me', mode: 'solo', history, taste });
    run.members.push(newMember(run, 'u-me', label, makeSwiper(rng.int(1, 1e9)), ctx));
  }
  if (kind === 'squad') checkSquadSets(run, 'at creation');

  let revives = small || i === 0 ? 2 : 1;
  const budget = kind === 'squad' ? rng.int(40, 70) : rng.int(25, 50);
  for (let step = 0; step < budget; step += 1) {
    const m = rng.pick(run.members);
    if (nightKeyOf(run.now) !== run.nightKey) {
      // The app returns on a new night key: rebuild with a new key; returnsTonight resets.
      run.nightKey = nightKeyOf(run.now);
      run.returnsTonight = [];
      for (const each of run.members) rebuild(run, each);
    }
    if (m.ui >= m.session.items().length) {
      const items = m.session.items();
      ck(m, `exhausted() when cursor >= items.length`, m.session.exhausted() && m.session.cursor() >= items.length, `cursor ${m.session.cursor()} of ${items.length}`);
      stats.exhausted += 1;
      if (revives-- <= 0) break;
      grow(run, 40);
      for (const each of run.members) flushChecked(run, each, 'revive');
      const revived = m.session.items().length > m.session.cursor();
      ck(m, `the deck revives when the pool grows`, revived && !m.session.exhausted(), `cursor ${m.session.cursor()} of ${m.session.items().length}`);
      if (revived) stats.revived += 1;
      m.session.cardOnTop(run.now);
      startClock(run, m);
      continue;
    }
    cycle(run, m);
    if (kind === 'solo' && rng.chance(0.03)) rebuild(run, m); // filters / Refresh: a new SwipeDeck key
  }

  if (kind === 'squad') checkSquadSets(run, 'at the end');
  if (run.engine) {
    const threw = run.engine.calls() > run.throwAfter;
    ckr(label, `onEngineError called exactly once after a throw`, threw ? run.errors === 1 : run.errors === 0, `errors ${run.errors}, threw ${threw}`);
  } else {
    ckr(label, `no engine error without a throwing engine`, run.errors === 0, String(run.errors));
  }
  if (run.members.some((m) => m.fallbackFrom !== null)) stats.fallbackRuns += 1;
  if (disabled || startFallback) {
    ckr(label, `enabled:false / fallback:true start in the 0c order`, run.members.every((m) => m.fallbackFrom === 0));
  }
}

function newMember(run: Run, uid: string, label: string, swiper: Swiper, ctx: RankContextInput): Member {
  const m: Member = {
    uid,
    label,
    swiper,
    session: null as unknown as DeckSession,
    ctx,
    ui: 0,
    fallbackFrom: null,
    judged0: new Set(),
    clockId: null,
    clockAt: 0,
    last: null,
    deltas: new Map(),
    rebuilds: 0,
  };
  startSession(run, m);
  return m;
}

function startSession(run: Run, m: Member): void {
  const callsBefore = run.engine?.calls() ?? 0;
  const startedInFallback = run.fallbackFlag;
  m.ctx = { ...m.ctx, now: run.now, history: run.kind === 'solo' ? run.history : m.ctx.history, taste: run.taste, returnsTonight: run.returnsTonight };
  m.session = createDeckSession({
    key: `${m.label}#${m.rebuilds}`,
    now: run.now,
    fallback: run.fallbackFlag,
    onEngineError: () => {
      run.errors += 1;
      run.fallbackFlag = true;
    },
    ...(run.engine ? { engine: run.engine } : {}),
    ctx: m.ctx,
    pool: run.pool,
    catalog: run.catalog,
    ads: run.ads,
  });
  m.ui = 0;
  m.fallbackFrom = null;
  m.last = null;
  m.deltas = new Map();
  const squad = m.ctx.squad;
  m.judged0 = new Set(
    squad ? squad.seenVenueIds ?? Object.keys(squad.likes).filter((id) => squad.likes[id].includes(m.uid)) : []
  );
  ck(m, `a new session starts at cursor 0`, m.session.cursor() === 0 && m.session.key === `${m.label}#${m.rebuilds}`);
  noteFallback(m, 0);
  checkDeck(run, m, -1, 'first deck');
  if (startedInFallback) {
    ck(m, `a session started in fallback never calls the engine`, (run.engine?.calls() ?? 0) === callsBefore);
  }
  const claimed = run.world.stubs.find((v) => run.world.claimed.has(v.placeId));
  if (claimed) ck(m, `venueById indexes the raw catalog`, m.session.venueById(claimed.id) === claimed);
  m.session.cardOnTop(run.now);
  startClock(run, m);
}

function rebuild(run: Run, m: Member): void {
  // An old session still records its own in-flight swipe (kind 'stale').
  const old = m.session;
  const oldTop = old.items()[old.cursor()];
  if (run.kind === 'solo' && oldTop?.kind === 'venue' && run.rng.chance(0.5)) {
    const cursor = old.cursor();
    const out = old.onSwiped(oldTop, 'left', cursor + 3, run.now);
    ck(m, `a mismatched index is 'stale'`, out.kind === 'stale' && old.cursor() === cursor, out.kind);
    ck(m, `a stale swipe still carries its write and taste input`, out.write !== null && out.tasteInput !== null);
    if (out.write) {
      run.history = applyWriteToHistory(run.history, oldTop.venue.id, out.write, out.prior);
      stats.stale += 1;
    }
  }
  m.rebuilds += 1;
  stats.rebuilds += 1;
  if (m.ctx.squad && m.ctx.squad.seenVenueIds !== null) {
    // fetchSquadSeen's in-memory list includes this device's swipes.
    const swiped = m.session.items().slice(0, m.session.cursor()).flatMap((it) => (it.kind === 'venue' ? [it.id] : []));
    m.ctx = { ...m.ctx, squad: { ...m.ctx.squad, seenVenueIds: [...new Set([...m.ctx.squad.seenVenueIds, ...swiped])] } };
  }
  startSession(run, m);
}

// ── One card ────────────────────────────────────────────────────────────────

function cycle(run: Run, m: Member): void {
  const { rng } = run;
  const items = m.session.items();
  const index = m.ui;
  const top = items[index];
  ck(m, `session cursor follows SwipeDeck's index`, m.session.cursor() === index, `cursor ${m.session.cursor()} ui ${index}`);
  const dir: SwipeDirection = top.kind === 'venue' ? m.swiper.decide(top.venue) : rng.chance(0.5) ? 'left' : 'right';

  let expected: CardSignals | null = null;
  if (top.kind === 'venue') expected = lookAt(run, m, top.id, top.venue);

  // The card lands: SwipeDeck moves its own index first; onSwiped arrives later (scheduleOnRN).
  m.ui = index + 1;
  if (rng.chance(0.5)) {
    const before = m.session.items();
    inject(run, m, 1 + (rng.chance(0.3) ? 1 : 0));
    if (m.session.isDirty()) {
      flushChecked(run, m, 'between landing and onSwiped');
      stats.landingFlushes += 1;
      // The landed card (now on top) and the visible next card must not change: same object,
      // so the same id and chip (plan Decisions "Live"). A regression of the lock gap fails here.
      const after = m.session.items();
      const k = [m.ui, m.ui + 1].find((i) => before[i] !== after[i]);
      if (k !== undefined) stats.landingNextChanged += 1;
      ck(m, 'top and visible next card never change between a landing and onSwiped', k === undefined, k === undefined ? '' : `item ${k}: ${before[k]?.id} → ${after[k]?.id}`);
    }
  }

  const shown = m.session.items();
  const out = m.session.onSwiped(top, dir, index, run.now);
  ck(m, `onSwiped never re-ranks`, m.session.items() === shown);
  ck(m, `cursor = swiped index + 1`, m.session.cursor() === index + 1, `${m.session.cursor()} after ${index}`);
  startClock(run, m);

  if (top.kind === 'ad') {
    stats.adSwipes += 1;
    ck(m, `an ad swipe records nothing`, out.kind === 'ad' && out.write === null && out.tasteInput === null && out.venue === null && out.returnReason === null, stableStringify(out.kind));
    hookFlush(run, m);
    if (rng.chance(0.15)) rewind(run, m); // SwipeDeck.rewind() skips the dismissed ad
    return;
  }

  const venue = top.venue;
  const returnReason: ReturnReason | null = top.returnReason ?? null;
  ck(m, `a venue swipe is kind 'venue'`, out.kind === 'venue' && out.venue === venue && out.item === top, out.kind);
  ck(m, `outcome carries the item's returnReason`, out.returnReason === returnReason);
  ck(m, `a venue swipe marks dirty`, m.session.isDirty());
  const input = out.tasteInput;
  if (ck(m, `a venue swipe carries a taste input`, input !== null) && input) {
    ck(m, `taste input squad flag`, input.squad === (run.kind === 'squad'));
    ck(m, `taste input direction and venue`, input.direction === dir && input.venue === venue && input.now === run.now);
    if (expected) ck(m, `dwell clock and card signals`, deepEqual(input.signals, expected), `${stableStringify(input.signals)} vs ${stableStringify(expected)}`);
    const c = coordsOf(venue);
    ck(m, `km is null only without coordinates`, (input.km === null) === (c === null || m.ctx.centres.length === 0), String(input.km));
    // tasteStore.applySwipe (I contains throws; here a throw fails the run).
    const applied = applySwipe(run.taste, input);
    if (run.kind === 'squad' || !run.taste.learning) ck(m, `squad / learning-off swipes give an empty delta`, applied.delta.empty);
    else ck(m, `a solo swipe gives a delta`, !applied.delta.empty);
    if (!applied.delta.empty) pushDelta(m, venue.id, applied.delta);
    run.taste = applied.taste;
  }

  if (run.kind === 'solo') {
    const priorExpected = run.history.byId[venue.id] ?? null;
    ck(m, `prior is the history entry before the swipe`, deepEqual(out.prior, priorExpected), venue.id);
    const w = out.write;
    if (ck(m, `a solo venue swipe builds a write`, w !== null) && w) {
      ck(m, `write direction and venue`, w.set.direction === dir && w.set.venueId === venue.id && w.set.v === 2);
      const undef = findUndefined(w);
      ck(m, `write holds no undefined (Firestore would throw)`, undef === null, undef ?? '');
      if (!m.ctx.taste.learning) ck(m, `learning off writes no cats/genres`, !('cats' in w.set) && !('genres' in w.set) && w.remove.includes('cats'));
      if (returnReason) ck(m, `a returning card writes its secondLook`, w.set.secondLook?.reason === returnReason, stableStringify(w.set.secondLook));
      if (!m.ctx.sharesLikes) ck(m, `friendLikesAtPass only while sharing`, !('friendLikesAtPass' in w.set));
      run.history = applyWriteToHistory(run.history, venue.id, w, out.prior);
    }
    if (returnReason) {
      stats.returnsSwiped += 1;
      if (!run.returnsTonight.includes(venue.id)) run.returnsTonight = [...run.returnsTonight, venue.id];
      setCtx(run, m, { returnsTonight: run.returnsTonight });
    }
  } else {
    ck(m, `squad swipes write no personal record`, out.write === null && out.prior === null && returnReason === null);
    if (dir === 'right') setSquadLikes(run, venue.id, m.uid, true);
  }
  m.last = { index, venueId: venue.id, direction: dir, prior: out.prior };

  hookFlush(run, m);
  if (rng.chance(0.08)) rewind(run, m);
}

/** The card is on top: dwell segments, pauses, the sheet, photo taps, gestures, a link. Returns the expected signals. */
function lookAt(run: Run, m: Member, itemId: string, venue: VenueWithId): CardSignals | null {
  const { rng } = run;
  const look = m.swiper.look(venue);
  const exact = m.clockId === itemId;
  const segments = look.segments.slice();
  if (rng.chance(0.03)) segments.push(70_000); // past the 60 s cap
  const s = m.session;
  let away = 0; // paused or in the sheet: the clock stops
  let linkTaps = 0;
  let detailOpens = 0;
  let detailMaxMs = 0;
  for (let k = 0; k < segments.length; k += 1) {
    run.now += segments[k];
    if (k === 0) {
      for (let t = 0; t < look.photoTaps; t += 1) s.noteSignal({ kind: 'photoTap', itemId }, run.now);
      s.noteSignal({ kind: 'photoTap', itemId: 'not-the-top-card' }, run.now);
      if (look.link) {
        const sig = s.noteSignal({ kind: 'link', linkKind: 'website' }, run.now);
        if (ck(m, `a link tap returns a TasteSignal`, sig !== null && sig.kind === 'link' && sig.venue.id === venue.id) && sig && sig.kind === 'link') {
          linkTaps += 1;
          ck(m, `link capUsed in [0, 1]`, Number.isFinite(sig.capUsed) && sig.capUsed >= 0 && sig.capUsed <= 1, String(sig.capUsed));
          ck(m, `link squad flag`, sig.squad === (run.kind === 'squad'));
          const applied = applySignal(run.taste, sig, run.now);
          if (run.kind === 'squad') ck(m, `squad link taps never feed taste`, applied.delta.empty);
          if (!applied.delta.empty) pushDelta(m, venue.id, applied.delta);
          run.taste = applied.taste;
          setCtx(run, m, { taste: run.taste });
          flushChecked(run, m, 'after a link tap');
        }
      }
      if (look.detailOpen) {
        s.noteSignal({ kind: 'detailOpen' }, run.now);
        s.noteSignal({ kind: 'detailOpen' }, run.now); // already open: ignored
        run.now += look.detailMs;
        away += look.detailMs;
        s.noteSignal({ kind: 'detailClose' }, run.now);
        detailOpens = 1;
        detailMaxMs = look.detailMs;
      }
    }
    if (k < segments.length - 1 && rng.chance(0.4)) {
      // Tab unfocused or app backgrounded: the clock stops. Pausing twice is idempotent.
      s.pauseDwell(run.now);
      const gap = rng.int(500, 180_000);
      run.now += gap;
      away += gap;
      s.pauseDwell(run.now);
      s.resumeDwell(run.now);
    }
  }
  if (look.hesitation) s.noteSignal({ kind: 'gesture', signal: { kind: 'hesitation', itemId, value: 55 } }, run.now);
  if (look.caught) s.noteSignal({ kind: 'gesture', signal: { kind: 'catch', itemId, value: 900 } }, run.now);
  s.noteSignal({ kind: 'gesture', signal: { kind: 'catch', itemId: 'not-the-top-card', value: 900 } }, run.now);
  if (!exact) return null;
  return {
    venueId: venue.id,
    dwellMs: Math.min(DWELL_CAP_MS, run.now - m.clockAt - away),
    detailOpens,
    detailMaxMs,
    photoTaps: look.photoTaps,
    linkTaps,
    hesitation: look.hesitation,
    caught: look.caught,
  };
}

/** The hook's setTimeout(0) flush after onSwiped, sometimes after more context changes. */
function hookFlush(run: Run, m: Member): void {
  if (run.rng.chance(0.3)) inject(run, m, 1);
  if (m.session.isDirty()) flushChecked(run, m, 'after onSwiped');
  ck(m, `flush clears dirty`, !m.session.isDirty());
}

function rewind(run: Run, m: Member): void {
  const last = m.last;
  if (!last) return;
  // SwipeDeck.rewind() skips dismissed ads, so the target may be below cursor - 1.
  const target = last.index;
  const before = m.session.items();
  const r = m.session.rewind(target, run.now);
  stats.rewinds += 1;
  if (!ck(m, `rewind returns an outcome`, r !== null) || !r) return;
  ck(m, `rewind sets cursor to the target`, r.index === target && m.session.cursor() === target && r.item === before[target]);
  ck(m, `rewind reports the undone direction`, r.direction === last.direction, String(r.direction));
  ck(m, `rewind mode`, r.mode === run.kind);
  ck(m, `rewind marks dirty`, m.session.isDirty());
  if (run.kind === 'solo') {
    ck(m, `rewind returns the prior record to write back`, deepEqual(r.prior, last.prior), stableStringify(r.prior));
    run.history = applyWriteToHistory(run.history, last.venueId, null, last.prior);
  } else {
    ck(m, `squad rewind has no prior record`, r.prior === null);
    if (last.direction === 'right') setSquadLikes(run, last.venueId, m.uid, false);
  }
  // tasteStore.undo: inverts this session's swipe and link deltas for the venue.
  for (const delta of (m.deltas.get(last.venueId) ?? []).slice().reverse()) run.taste = undoSwipe(run.taste, delta);
  m.deltas.delete(last.venueId);
  setCtx(run, m, { taste: run.taste });
  m.ui = target;
  m.last = null;
  startClock(run, m);
  flushChecked(run, m, 'after rewind');
  ck(m, `the rewound card is still on top`, m.session.items()[target] === before[target]);
}

// ── Context changes ─────────────────────────────────────────────────────────

function inject(run: Run, m: Member, count: number): void {
  for (let n = 0; n < count; n += 1) {
    const change = run.rng.pick(['move', 'friends', 'popularity', 'vibe', 'ads', 'anchor', 'history', 'grow', 'time'] as const);
    applyChange(run, m, change);
  }
}

function applyChange(run: Run, m: Member, change: 'move' | 'friends' | 'popularity' | 'vibe' | 'ads' | 'anchor' | 'history' | 'grow' | 'time'): void {
  const { rng } = run;
  const tail = m.session.items().slice(m.session.cursor() + 2).flatMap((it) => (it.kind === 'venue' ? [it.venue] : []));
  switch (change) {
    case 'move': {
      if (run.kind === 'squad') return setCtx(run, m, {});
      const c = m.ctx.centres[0];
      setCtx(run, m, { centres: [fixCentre(offsetKm(c, 0.3, rng() * 360))] });
      return;
    }
    case 'friends': {
      if (run.kind === 'squad' || !m.ctx.sharesLikes) return;
      const target = tail.length ? rng.pick(tail) : rng.pick(run.pool.length ? run.pool : run.world.stubs);
      const likers: FriendLiker[] = [...(m.ctx.friendLikers[target.id] ?? []), { uid: `f${rng.int(1, 99)}`, firstName: rng.pick(['Thandi', 'Sipho', 'Lebo', 'Ayesha']), nameInChips: rng.chance(0.5) }];
      setCtx(run, m, { friendLikers: { ...m.ctx.friendLikers, [target.id]: likers } });
      return;
    }
    case 'popularity': {
      const picks = rng.shuffle(run.pool).slice(0, 40);
      setCtx(run, m, {
        popularity: {
          scores: Object.fromEntries(picks.map((v) => [v.placeId || v.id, 5 * rng.int(1, 20)])),
          trending: picks.slice(0, 10).map((v) => v.placeId || v.id),
          publishedAt: run.now - 3600_000,
        },
      });
      return;
    }
    case 'vibe':
      setCtx(run, m, { vibe: rng.pick(VIBES) });
      return;
    case 'ads': {
      run.ads = { ...run.ads, enabled: !run.ads.enabled };
      const wasClean = !m.session.isDirty();
      const tailVenuesBefore = m.session.items().slice(m.session.cursor() + 2).filter((it) => it.kind === 'venue');
      for (const each of run.members) each.session.setInputs({ ads: run.ads });
      if (wasClean) {
        flushChecked(run, m, 'ads-only change');
        const after = m.session.items().slice(m.session.cursor() + 2).filter((it) => it.kind === 'venue');
        ck(m, `an ads-only change re-places ads only (tail venues unchanged)`, after.length === tailVenuesBefore.length && after.every((it, k) => it === tailVenuesBefore[k]));
      }
      return;
    }
    case 'anchor': {
      const v = rng.pick(run.pool.length ? run.pool : run.world.stubs);
      const coords = coordsOf(v);
      if (!coords) return;
      m.session.setAnchor({ venueId: v.id, cats: v.categories ?? [], coords, at: run.now, source: run.kind === 'squad' && rng.chance(0.5) ? 'squad-match' : 'itinerary' });
      ck(m, `setAnchor marks dirty`, m.session.isDirty());
      return;
    }
    case 'history':
      if (run.kind === 'solo') setCtx(run, m, { history: run.history });
      return;
    case 'grow':
      grow(run, 15);
      return;
    case 'time':
      setCtx(run, m, {});
      return;
  }
}

/** Replaces this member's ctx (always with the current clock) and hands it to the session. */
function setCtx(run: Run, m: Member, patch: Partial<RankContextInput>): void {
  m.ctx = { ...m.ctx, ...patch, now: run.now };
  m.session.setInputs({ ctx: m.ctx });
}

function setSquadLikes(run: Run, venueId: string, uid: string, add: boolean): void {
  const squad = run.squad as SquadRankInfo;
  const current = squad.likes[venueId] ?? [];
  const next = add ? [...new Set([...current, uid])] : current.filter((u) => u !== uid);
  const likes = { ...squad.likes };
  if (next.length) likes[venueId] = next;
  else delete likes[venueId];
  run.squad = { ...squad, likes };
  // squad likesKey changed: every member re-ranks.
  for (const each of run.members) {
    setCtx(run, each, { squad: { ...(each.ctx.squad as SquadRankInfo), likes } });
    flushChecked(run, each, 'squad likes changed');
  }
}

/** Fetch then re-rank: the pool grows (a 3 km move, or squad districts growing). */
function grow(run: Run, count: number): void {
  const have = new Set(run.pool.map((v) => v.id));
  const centres = run.kind === 'squad' ? (run.squad ? run.members[0].ctx.centres : []) : [...run.members[0].ctx.centres, ...run.growCentres];
  const extra = run.rng.shuffle(poolFor(run.world, centres).filter((v) => !have.has(v.id))).slice(0, count);
  run.pool = [...run.pool, ...extra];
  for (const each of run.members) each.session.setInputs({ pool: run.pool, catalog: run.catalog });
}

// ── Checks ──────────────────────────────────────────────────────────────────

function flushChecked(run: Run, m: Member, why: string): void {
  const before = m.session.items();
  const cursor = m.session.cursor();
  const after = m.session.flush(run.now);
  ck(m, `flush returns items()`, after === m.session.items());
  const locked = Math.min(before.length, cursor + 3); // session LOCK_AHEAD
  let broken = -1;
  for (let k = 0; k < locked && broken < 0; k += 1) if (after[k] !== before[k]) broken = k;
  check('controller: locked prefix unchanged (=== identity)', broken < 0, `${m.label} [${why}]: item ${broken} of ${locked} changed (${before[broken]?.id} → ${after[broken]?.id})`);
  noteFallback(m, locked);
  checkDeck(run, m, locked - 1, why);
}

function noteFallback(m: Member, prefixLen: number): void {
  if (m.fallbackFrom === null && m.session.debug().fallback) m.fallbackFrom = prefixLen;
}

/** Every invariant that must hold for the current items after a flush or a fresh build. */
function checkDeck(run: Run, m: Member, lockedLast: number, why: string): void {
  const items = m.session.items();
  const cursor = m.session.cursor();
  const prefixLen = lockedLast + 1;
  const label = `${m.label} [${why}]`;
  const ctx: RankContextInput = { ...m.ctx, history: run.kind === 'solo' ? run.history : m.ctx.history };

  check('controller: exhausted() is cursor >= items.length', m.session.exhausted() === (cursor >= items.length), label);
  checkDeckShape('deck', items, lockedLast);
  let adNo = 0;
  for (const it of items) {
    if (it.kind !== 'ad') continue;
    adNo += 1;
    if (!check('ads: the j-th ad is ad-j (stable positional ids)', it.id === `ad-${adNo}`, `${label}: ${it.id} as ad ${adNo}`)) break;
  }
  if (!run.ads.enabled) {
    check('ads: no ads in a tail while ads are off', items.slice(prefixLen).every((it) => it.kind === 'venue'), label);
  }
  const from = Math.max(0, prefixLen - 3);
  const fb = m.fallbackFrom === null ? null : Math.max(0, m.fallbackFrom - from);
  checkChips('deck', items.slice(from), ctx, prefixLen - from, fb);
  checkReturnCap('deck', items, ctx);

  const poolIds = new Set(run.pool.map((v) => v.id));
  const tail = items.slice(Math.max(0, prefixLen));
  const tailIds = new Set(tail.map((it) => it.id));
  const prefixIds = new Set(items.slice(0, Math.max(0, prefixLen)).map((it) => it.id));
  for (const it of tail) {
    if (it.kind !== 'venue') continue;
    check('tail venues come from the pool', poolIds.has(it.id), `${label}: ${it.id}`);
    if (run.kind === 'solo') {
      const entry = lookup(run.history, it.venue);
      if (entry) check('no judged venue unless it is an eligible return', it.returnReason != null, `${label}: ${it.id} (${entry.direction}, pass ${entry.passCount})`);
    } else {
      check('squad: no judged venue in the tail', !m.judged0.has(it.id), `${label}: ${it.id}`);
    }
  }
  // Every unjudged pool venue not already shown is dealt (the cap only drops returns).
  const missing = run.pool.find((v) => {
    if (prefixIds.has(v.id) || tailIds.has(v.id)) return false;
    if (run.kind === 'squad') return !m.judged0.has(v.id);
    return lookup(run.history, v) === null;
  });
  check('every unjudged pool venue is dealt', missing === undefined, `${label}: ${missing?.id}`);

  if (m.fallbackFrom !== null && m.session.debug().fallback) {
    checkFallbackOrder('fallback', venuesOf(tail), ctx);
  }
  if (run.kind === 'squad') checkSquadMember(run, m, label);
}

/** Squad: all venue items (shown and to come) = pool minus this member's judged cards. */
function checkSquadMember(run: Run, m: Member, label: string): void {
  const got = new Set(venuesOf(m.session.items()).map((v) => v.id));
  const want = run.pool.filter((v) => !m.judged0.has(v.id)).map((v) => v.id);
  const extra = [...got].filter((id) => !want.includes(id));
  const lacking = want.filter((id) => !got.has(id));
  check('squad: a member gets the pool minus their own judged cards', extra.length === 0 && lacking.length === 0, `${label}: extra ${extra.slice(0, 3)} lacking ${lacking.slice(0, 3)}`);
}

function checkSquadSets(run: Run, when: string): void {
  for (const m of run.members) if (m.session.isDirty()) flushChecked(run, m, `before the set check ${when}`);
  const sets = run.members.map((m) => {
    const ids = new Set(venuesOf(m.session.items()).map((v) => v.id));
    for (const id of m.judged0) if (run.pool.some((v) => v.id === id)) ids.add(id);
    return [...ids].sort().join('|');
  });
  check(`squad: every member gets the same set minus their judged cards (${when})`, sets.every((s) => s === sets[0]), run.label);
  const orders = run.members.map((m) => m.session.items().map((it) => it.id).join('|'));
  if (when === 'at creation' && orders.every((o) => o === orders[0]) && run.pool.length > 20) note(`${run.label}: all members got the same order`);
}

// ── Small helpers ───────────────────────────────────────────────────────────

/** Fixed check names (so failures group), the run and member in the detail. */
function ck(m: Member, name: string, ok: boolean, detail = ''): boolean {
  return check(`controller: ${name}`, ok, detail ? `${m.label}: ${detail}` : m.label);
}

function ckr(label: string, name: string, ok: boolean, detail = ''): boolean {
  return check(`controller: ${name}`, ok, detail ? `${label}: ${detail}` : label);
}

/** The session (re)started its dwell clock for items[cursor] at run.now. */
function startClock(run: Run, m: Member): void {
  m.clockId = topId(m);
  m.clockAt = run.now;
}

function topId(m: Member): string | null {
  const it: DeckItem | undefined = m.session.items()[m.session.cursor()];
  return it && it.kind === 'venue' ? it.id : null;
}

function pushDelta(m: Member, venueId: string, delta: TasteDelta): void {
  m.deltas.set(venueId, [...(m.deltas.get(venueId) ?? []), delta]);
}
