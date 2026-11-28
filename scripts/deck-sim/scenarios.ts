// The 13 engine scenarios from the plan's Verification section. Each drives the
// pure engine (src/deck) directly with fixture pools and checks the plan's rules.

import * as fs from 'node:fs';
import * as path from 'node:path';
import type { DeckItem, VenueWithId } from '../../src/types';
import { DEFAULT_DECK_CONFIG, normalizeDeckConfig } from '../../src/deck/config';
import { buildDeck, createSession, effectiveVibe, forgetVerdict, recordVerdict, rerankTail, setAnchor } from '../../src/deck/engine';
import { featuresOf } from '../../src/deck/features';
import { implicitWeight, isConsideredPass } from '../../src/deck/signals';
import {
  applySignal,
  applySwipe,
  deleteTaste,
  emptyTaste,
  enableLearning,
  replayTaste,
  resetTaste,
  undoSwipe,
  withConsent,
  withVibe,
} from '../../src/deck/taste';
import { momentOf, nextRolloverAt, nightKeyOf } from '../../src/deck/time';
import type {
  CardSignals,
  DeckConfig,
  DeckState,
  NextStopAnchor,
  RankContextInput,
  RerankResult,
  ReturnReason,
  TasteDoc,
  TasteProfile,
  VibeMode,
} from '../../src/deck/types';
import { hasImage } from '../../src/utils/deckOrder';
import { estimateTravel, haversineKm } from '../../src/utils/geo';
import {
  buildHistoryRecords,
  CAPE_TOWN,
  coordsOf,
  craftStub,
  ctxInput,
  dailyHours,
  fixCentre,
  growPool,
  historyOf,
  JHB_DISTRICTS,
  offsetKm,
  poolFor,
  ROSEBANK,
  ts,
  v1,
  withLookup,
  type RecordFixture,
  type World,
} from './fixtures';
import { checkChips, checkDeckShape, checkReturnCap, primaryCat } from './oracles';
import { makeSwiper } from './swipers';
import {
  check,
  DAY_MS,
  deepEqual,
  findNonFinite,
  FRIDAY_2130,
  guard,
  median,
  note,
  quantile,
  sast,
  stableStringify,
} from './harness';

const NOW = FRIDAY_2130;

export interface Env {
  world: World;
  pool: VenueWithId[];
}

/** Builds a deck and runs the checks every engine result must pass. */
function deck(
  env: Env,
  label: string,
  pool: readonly VenueWithId[],
  over: Partial<RankContextInput> = {},
  state?: DeckState
): { res: RerankResult; ctx: RankContextInput; state: DeckState } {
  const ctx = ctxInput(over.now ?? NOW, over);
  const full = withLookup(ctx, [...env.world.catalog, ...pool]);
  const st = state ?? createSession(full);
  const res = buildDeck(pool, st, full);
  checkResult(label, res, ctx);
  return { res, ctx, state: st };
}

export function checkResult(label: string, res: RerankResult, ctx: RankContextInput): void {
  check(`${label}: tail holds venue items only`, res.tail.every((i) => i.kind === 'venue'));
  check(`${label}: one scored card per tail item`, res.cards.length === res.tail.length && res.cards.every((c, i) => {
    const item = res.tail[i];
    return item.kind === 'venue' && c.venue.id === item.venue.id;
  }));
  check(`${label}: tail items carry chip and returnReason (null when none)`, res.tail.every((i) => i.kind === 'venue' && 'chip' in i && 'returnReason' in i));
  const bad = findNonFinite(res.cards.map((c) => ({ id: c.venue.id, score: c.score, base: c.base, factors: c.factors, adds: c.adds })));
  check(`${label}: every score is finite`, bad === null, bad ?? '');
  checkDeckShape(label, res.tail, -1);
  checkChips(label, res.tail, ctx, 0);
  checkReturnCap(label, res.tail, ctx);
  checkSlate(label, res);
  res.cards.forEach((c, i) => {
    const item = res.tail[i];
    if (item.kind !== 'venue') return;
    check(`${label}: card chip matches item chip`, deepEqual(c.chip, item.chip ?? null), c.venue.id);
    check(`${label}: card returnReason matches item`, c.returnReason === (item.returnReason ?? null), c.venue.id);
    if (c.featured) check(`${label}: a Featured card shows the Featured chip`, item.chip?.kind === 'featured', `${c.venue.id} ${item.chip?.kind}`);
    if (c.adds.boost > 0) {
      check(`${label}: boost only for Creator venues`, c.features.creator, c.venue.id);
      check(`${label}: no boost on a returning card`, c.returnReason === null, c.venue.id);
      check(`${label}: boost ≤ min(.06, .10·base)`, c.adds.boost <= Math.min(0.06, 0.1 * c.base) + 1e-9, `${c.adds.boost} base ${c.base}`);
    }
  });
}

/** First 40: no 3 of a category in a row, nothing imageless in the first 5, wildcard rules. */
function checkSlate(label: string, res: RerankResult): void {
  const cards = res.cards.slice(0, DEFAULT_DECK_CONFIG.slateSize);
  let run = 0;
  let prev: string | null = null;
  cards.forEach((c, i) => {
    const cat = c.features.primaryCat;
    run = cat !== null && cat === prev ? run + 1 : 1;
    prev = cat;
    check(`${label}: never 3 of the same category in a row`, cat === null || run < 3, `${cat} at ${i}`);
    if (c.wildcard) {
      check(`${label}: no wildcard before position 5`, i >= 4, `at ${i}`);
      check(`${label}: wildcard never sensitive`, !c.features.sensitive, c.venue.id);
      check(`${label}: wildcard never without coordinates`, c.features.coords !== null, c.venue.id);
      check(`${label}: wildcard has M ≥ .4`, c.factors.M >= DEFAULT_DECK_CONFIG.wildcard.minMoment - 1e-9, `${c.factors.M}`);
    }
  });
  if (res.cards.filter((c) => c.features.hasImage).length >= 5) {
    check(`${label}: nothing imageless in the first 5`, res.cards.slice(0, 5).every((c) => c.features.hasImage));
  }
  let streak = 0;
  res.cards.forEach((c, i) => {
    streak = c.nextStop ? streak + 1 : 0;
    check(`${label}: next stop at most 2 in a row`, streak <= DEFAULT_DECK_CONFIG.nextStop.maxInRow, `at ${i}`);
  });
}

const catsOf = (v: VenueWithId) => v.categories ?? (v.category ? [v.category] : []);
const share = (items: readonly DeckItem[], n: number, pred: (v: VenueWithId) => boolean) => {
  const top = items.slice(0, n).flatMap((i) => (i.kind === 'venue' ? [i.venue] : []));
  return top.length ? top.filter(pred).length / top.length : 0;
};
const tailIndex = (res: RerankResult, id: string) => res.tail.findIndex((i) => i.id === id);
const itemOf = (res: RerankResult, id: string) => res.tail.find((i) => i.id === id);
const cardOf = (res: RerankResult, id: string) => res.cards.find((c) => c.venue.id === id);

function signals(venueId: string, over: Partial<CardSignals> = {}): CardSignals {
  return { venueId, dwellMs: 1000, detailOpens: 0, detailMaxMs: 0, photoTaps: 0, linkTaps: 0, hesitation: false, caught: false, ...over };
}

// ── 1. Cold start ───────────────────────────────────────────────────────────
export function s1ColdStart(env: Env): void {
  const { res } = deck(env, 'cold', env.pool);
  check('cold: every pool venue is dealt once', res.tail.length === env.pool.length, `${res.tail.length} of ${env.pool.length}`);
  const kinds = new Set(res.tail.map((i) => (i.kind === 'venue' ? i.chip?.kind : undefined)));
  for (const k of ['taste', 'popular', 'return', 'friends', 'squad'] as const) check(`cold: no ${k} chip without data`, !kinds.has(k));
  check('cold: wildcards appear in the first 40', res.cards.slice(0, 40).filter((c) => c.wildcard).length >= 3);

  const fav = deck(env, 'cold favourites', env.pool, { favoriteCategories: ['rooftop'] });
  const isRooftop = (v: VenueWithId) => catsOf(v).includes('rooftop');
  const poolShare = env.pool.filter(isRooftop).length / env.pool.length;
  const topShare = share(fav.res.tail, 20, isRooftop);
  check('cold: favourite categories lead (top-20 share ≥ 2× pool share)', topShare >= 2 * poolShare, `${topShare.toFixed(2)} vs pool ${poolShare.toFixed(2)}`);

  const ct = poolFor(env.world, [CAPE_TOWN]);
  check('cold: Cape Town pool holds the 25 Cape Town venues', ct.length === 25, String(ct.length));
  const ctDeck = deck(env, 'cold Cape Town', ct, { centres: [fixCentre(CAPE_TOWN)] });
  check('cold: a small pool deals every venue', ctDeck.res.tail.length === ct.length);
  check('cold: no Cape Town venue in a Johannesburg pool', !env.pool.some((v) => env.world.capeTown.includes(v)));
}

// ── 2. Learning ─────────────────────────────────────────────────────────────
export function s2Learning(env: Env): void {
  const swiper = makeSwiper(77, ['club', 'live music']);
  let taste = emptyTaste(NOW);
  const judged = new Set<string>();
  let state: DeckState | null = null;
  let startShare = 0;
  let res: RerankResult | null = null;
  let t = NOW;
  for (let step = 0; step < 60; step += 1) {
    t = NOW + step * 20_000;
    const remaining = env.pool.filter((v) => !judged.has(v.id));
    const ctx = withLookup(ctxInput(t, { taste }), env.world.catalog);
    state ??= createSession(ctx);
    res = buildDeck(remaining, state, ctx);
    if (step === 0) startShare = share(res.tail, 20, swiper.likesVenue);
    const top = res.tail[0];
    if (top?.kind !== 'venue') break;
    const dir = swiper.decide(top.venue);
    const keen = swiper.likesVenue(top.venue);
    const c = coordsOf(top.venue);
    const out = applySwipe(taste, {
      venue: top.venue,
      direction: dir,
      signals: signals(top.venue.id, { dwellMs: keen ? 4000 : 700 }),
      now: t,
      squad: false,
      favoriteCategories: [],
      km: c ? haversineKm(ROSEBANK, c) : null,
    });
    check('learning: a solo swipe produces a delta', !out.delta.empty);
    taste = out.taste;
    state = recordVerdict(state, { venueId: top.venue.id, cats: featuresOf(top.venue).cats, direction: dir, at: t });
    judged.add(top.venue.id);
  }
  // Same remaining pool and a fresh state (the swiper's closing run of lefts widens the
  // range by design), empty vs learned taste: isolates what the taste learned.
  const remaining = env.pool.filter((v) => !judged.has(v.id));
  const baseShare = share(deck(env, 'learning baseline', remaining, { now: t }).res.tail, 20, swiper.likesVenue);
  const endShare = share(deck(env, 'learned', remaining, { now: t, taste }).res.tail, 20, swiper.likesVenue);
  check(
    'learning: liked categories rise after 60 swipes',
    endShare >= baseShare + 0.15,
    `top-20 liked share ${baseShare.toFixed(2)} → ${endShare.toFixed(2)} (first deck ${startShare.toFixed(2)})`
  );
  if (state) deck(env, 'learned, carried state', remaining, { now: t, taste }, state);
  check('learning: profile counted the verdicts', (taste.profile?.n ?? 0) > 0);

  // Exact inverse: apply then undo at the same instant leaves the profile as it was.
  const club = env.pool.find((v) => primaryCat(v) === 'club' && !judged.has(v.id)) as VenueWithId;
  const applied = applySwipe(taste, { venue: club, direction: 'right', signals: signals(club.id, { dwellMs: 5000, detailOpens: 1, detailMaxMs: 9000, photoTaps: 2 }), now: t, squad: false, favoriteCategories: [], km: 2 });
  check('learning: undo is the exact inverse', profilesClose(undoSwipe(applied.taste, applied.delta).profile, taste.profile), 'profile drifted after undo');
  const squadOut = applySwipe(taste, { venue: club, direction: 'right', signals: signals(club.id), now: t, squad: true, favoriteCategories: [], km: 2 });
  check('learning: squad swipes never feed taste', squadOut.delta.empty && deepEqual(squadOut.taste.profile, taste.profile));
  const offOut = applySwipe(deleteTaste(taste, t), { venue: club, direction: 'right', signals: signals(club.id), now: t, squad: false, favoriteCategories: [], km: 2 });
  check('learning: nothing learned while learning is off', offOut.delta.empty && offOut.taste.profile === null);
  const fav: string[] = [];
  check('learning: squad link taps never feed taste', applySignal(taste, { kind: 'link', venue: club, linkKind: 'website', capUsed: 0, squad: true, favoriteCategories: fav }, t).delta.empty);
  check('learning: squad itinerary adds never feed taste', applySignal(taste, { kind: 'itinerary', venue: club, squad: true, favoriteCategories: fav }, t).delta.empty);
  const itin = applySignal(taste, { kind: 'itinerary', venue: club, squad: false, favoriteCategories: fav }, t);
  check('learning: a solo itinerary add feeds taste', !itin.delta.empty && (itin.taste.profile?.n ?? 0) >= (taste.profile?.n ?? 0));
  check('learning: undo of an itinerary add', profilesClose(undoSwipe(itin.taste, itin.delta).profile, taste.profile));

  const queer = env.pool.find((v) => v.lgbtqFriendly === true) as VenueWithId;
  const q = applySwipe(withConsent(taste, 'declined', t), { venue: queer, direction: 'right', signals: signals(queer.id), now: t, squad: false, favoriteCategories: [], km: 1 });
  check('learning: the LGBTQ+ signal never enters profile', !stableStringify(q.taste.profile).toLowerCase().includes('lgbtq'));
  check('learning: the LGBTQ+ signal lands in lgbtq.affinity', (q.taste.lgbtq?.affinity.a ?? 0) > 0, stableStringify(q.taste.lgbtq));

  check('signals: implicit weight capped at 1.0 per card', implicitWeight(signals('x', { dwellMs: 60_000, detailOpens: 4, detailMaxMs: 20_000, photoTaps: 20, linkTaps: 4 })) <= 1 + 1e-9);
  check('signals: implicit weight is 0 for a glance', implicitWeight(signals('x', { dwellMs: 300 })) === 0);
  check('signals: considered pass after 2.5 s dwell', isConsideredPass(signals('x', { dwellMs: 2600 })));
  check('signals: considered pass after a detail open', isConsideredPass(signals('x', { dwellMs: 100, detailOpens: 1 })));
  check('signals: a quick flick is not a considered pass', !isConsideredPass(signals('x', { dwellMs: 500 })));
}

function profilesClose(a: TasteProfile | null, b: TasteProfile | null): boolean {
  if (!a || !b) return a === b;
  const close = (x: number, y: number) => Math.abs(x - y) <= 1e-9 * Math.max(1, Math.abs(x), Math.abs(y));
  const counts = (x: Record<string, { a: number; b: number }>, y: Record<string, { a: number; b: number }>) =>
    [...new Set([...Object.keys(x), ...Object.keys(y)])].every((k) => close(x[k]?.a ?? 0, y[k]?.a ?? 0) && close(x[k]?.b ?? 0, y[k]?.b ?? 0));
  return counts(a.cats, b.cats) && counts(a.catTime, b.catTime) && counts(a.genres, b.genres) &&
    close(a.likedKm.sum, b.likedKm.sum) && close(a.likedKm.n, b.likedKm.n) && close(a.n, b.n);
}

// ── 3. Boredom ──────────────────────────────────────────────────────────────
export function s3Boredom(env: Env): void {
  const ctx = withLookup(ctxInput(NOW), env.world.catalog);
  const fresh = createSession(ctx);
  const pubs = env.pool.filter((v) => primaryCat(v) === 'pub').slice(0, 6);
  let bored = fresh;
  pubs.forEach((v, k) => {
    bored = recordVerdict(bored, { venueId: v.id, cats: ['pub'], direction: 'left', at: NOW - (6 - k) * 1000 });
  });
  check('boredom: 6 lefts give leftStreak 6', bored.leftStreak === 6, String(bored.leftStreak));
  const remaining = env.pool.filter((v) => !pubs.includes(v));
  const calm = deck(env, 'boredom fresh', remaining, {}, fresh).res;
  const wide = deck(env, 'boredom widened', remaining, {}, bored).res;
  const w0 = calm.cards.slice(0, 40).filter((c) => c.wildcard).length;
  const w6 = wide.cards.slice(0, 40).filter((c) => c.wildcard).length;
  check('boredom: a left run widens the range (more wildcards)', w6 > w0, `${w0} → ${w6}`);
  check('boredom: no widen bonus at leftStreak 0', calm.cards.every((c) => c.adds.widen === 0));
  check('boredom: widen bonus ≤ .15', wide.cards.every((c) => c.adds.widen >= 0 && c.adds.widen <= 0.15 + 1e-9));
  check('boredom: pass penalty ≤ .18', wide.cards.every((c) => Math.abs(c.adds.passPenalty) <= 0.18 + 1e-9));
  check('boredom: recent pub passes penalise pubs', wide.cards.some((c) => c.features.primaryCat === 'pub' && Math.abs(c.adds.passPenalty) > 0));
  const liked = recordVerdict(bored, { venueId: 'x-right', cats: ['bar'], direction: 'right', at: NOW });
  check('boredom: a right swipe resets the streak', liked.leftStreak === 0);
  check('boredom: forgetVerdict restores the streak', forgetVerdict(liked, 'x-right').leftStreak === 6);
  let many = fresh;
  for (let k = 0; k < 25; k += 1) many = recordVerdict(many, { venueId: `r${k}`, cats: ['bar'], direction: 'left', at: NOW + k });
  check('boredom: recent capped at 20, newest last', many.recent.length === 20 && many.recent[19].venueId === 'r24');
  check('boredom: engine state is immutable', fresh.leftStreak === 0 && fresh.recent.length === 0);
}

// ── 4. Next stop ────────────────────────────────────────────────────────────
const RESTAURANT_NEXT = ['cocktail bar', 'wine bar', 'rooftop', 'lounge'];

export function s4NextStop(env: Env): void {
  const a = offsetKm(ROSEBANK, 0.4, 200);
  const crafted = [
    craftStub('ns-cocktail', 'cocktail bar', offsetKm(a, 0.3, 10)),
    craftStub('ns-wine', 'wine bar', offsetKm(a, 0.6, 100)),
    craftStub('ns-lounge', 'lounge', offsetKm(a, 0.9, 250)),
    craftStub('ns-club', 'club', offsetKm(a, 0.2, 300)),
  ];
  const anchor: NextStopAnchor = { venueId: 'anchor-restaurant', cats: ['restaurant'], coords: a, at: NOW - 60_000, source: 'solo-like' };
  const ctx0 = withLookup(ctxInput(NOW, { centres: [fixCentre(a)] }), env.world.catalog);
  const state = setAnchor(createSession(ctx0), anchor);
  check('next stop: setAnchor stores tonight\'s anchor', deepEqual(state.anchor, anchor));
  const res = deck(env, 'next stop walk', [...env.pool, ...crafted], { centres: [fixCentre(a)] }, state).res;
  const flagged = res.cards.map((c, i) => ({ c, i })).filter(({ c }) => c.nextStop);
  check('next stop: the next cards lean to a next stop', flagged.some(({ i }) => i < 4), flagged.map(({ i }) => i).join());
  check('next stop: only the first 4 positions', flagged.every(({ i }) => i < DEFAULT_DECK_CONFIG.nextStop.span), flagged.map(({ i }) => i).join());
  check('next stop: picks are natural successors', flagged.every(({ c }) => c.features.cats.some((k) => RESTAURANT_NEXT.includes(k))), flagged.map(({ c }) => c.features.cats.join('/')).join());
  checkTravel('next stop walk', res, anchor);
  check('next stop: a walkable successor is a walk', flagged.some(({ c }) => c.nextStop?.mode === 'walk'));

  // Drive: an anchor with no successor in walking range.
  const b = offsetKm(JHB_DISTRICTS[3].center, 21, 100);
  const far = [craftStub('nd-cocktail', 'cocktail bar', offsetKm(b, 1.5, 0)), craftStub('nd-rooftop', 'rooftop', offsetKm(b, 1.3, 90))];
  const driveAnchor: NextStopAnchor = { ...anchor, coords: b, venueId: 'anchor-far' };
  const ctxB = withLookup(ctxInput(NOW, { centres: [fixCentre(b)] }), env.world.catalog);
  const resB = deck(env, 'next stop drive', [...poolFor(env.world, [b]), ...far], { centres: [fixCentre(b)] }, setAnchor(createSession(ctxB), driveAnchor)).res;
  checkTravel('next stop drive', resB, driveAnchor);
  check('next stop: a drive chip appears beyond walking range', resB.cards.some((c) => c.nextStop?.mode === 'drive'));

  // Anchor rules.
  const yesterday = setAnchor(createSession(ctx0), { ...anchor, at: NOW - DAY_MS });
  check('anchor: another night key is ignored', yesterday.anchor === null);
  const matched = setAnchor(createSession(ctx0), { ...anchor, source: 'squad-match', venueId: 'm1' });
  check('anchor: a squad match sets matchLanded', matched.matchLanded && matched.anchor?.venueId === 'm1');
  const own = setAnchor(matched, { ...anchor, source: 'squad-own-like', venueId: 'o1', at: NOW });
  check('anchor: own squad likes stop anchoring after a match', own.anchor?.venueId === 'm1');
  const itin = setAnchor(matched, { ...anchor, source: 'itinerary', venueId: 'i1', at: NOW });
  check('anchor: the newest anchor wins', itin.anchor?.venueId === 'i1');
  check('anchor: null clears it', setAnchor(itin, null).anchor === null);
}

function checkTravel(label: string, res: RerankResult, anchor: NextStopAnchor): void {
  res.cards.forEach((c, i) => {
    if (!c.nextStop) return;
    const coords = c.features.coords;
    if (!check(`${label}: next stop has coordinates`, coords !== null, c.venue.id) || !coords) return;
    const travel = estimateTravel(anchor.coords, coords);
    check(`${label}: travel from estimateTravel`, c.nextStop.mode === travel.mode && c.nextStop.minutes === travel.minutes, `${stableStringify(c.nextStop)} vs ${travel.mode} ${travel.minutes}`);
    const item = res.tail[i];
    if (item.kind === 'venue' && item.chip?.kind === 'nextStop') {
      check(`${label}: chip says walk only for a walk`, item.chip.text === `Next stop · ${travel.minutes} min ${travel.mode}`, item.chip.text);
      check(`${label}: chip never uses estimateTravel's label`, !item.chip.text.includes(travel.label));
    }
  });
}

// ── 5. Squad near-match (and friends) ──────────────────────────────────────
export function s5Squad(env: Env): void {
  const imaged = env.pool.filter((v) => v.autoCreated && hasImage(v));
  const [X, Y, Z, M, H] = imaged;
  const seen = imaged.slice(10, 20).map((v) => v.id);
  const others = ['u-o1', 'u-o2', 'u-o3'];
  const district = JHB_DISTRICTS[1];
  const squadCtx = (over: Partial<NonNullable<RankContextInput['squad']>> = {}): Partial<RankContextInput> => ({
    mode: 'squad',
    ownFix: false,
    centres: [{ ...district.center, kind: 'district', districtId: district.id }],
    history: historyOf([v1(H.id, 'right', NOW - 10 * DAY_MS), ...buildHistoryRecords(env.world, NOW)], NOW),
    squad: {
      squadId: 'sq-1',
      memberCount: 4,
      likes: { [X.id]: others, [Y.id]: others.slice(0, 2), [Z.id]: others.slice(0, 1), [M.id]: ['u-me', 'u-o1'] },
      seenVenueIds: seen,
      ...over,
    },
  });
  const { res } = deck(env, 'squad', env.pool, squadCtx());
  const ix = tailIndex(res, X.id);
  check('squad: everyone-else-is-in pulled forward', ix >= 0 && ix < 10, String(ix));
  check('squad: near-match chip on it', itemOf(res, X.id)?.kind === 'venue' && (itemOf(res, X.id) as { chip?: { kind: string } }).chip?.kind === 'squad');
  const iy = tailIndex(res, Y.id);
  check('squad: 2 of 3 likes pulled forward too', iy >= 0 && iy < res.tail.length / 4, String(iy));
  check('squad: seen venues are judged', seen.every((id) => tailIndex(res, id) < 0));
  check('squad: personal history is ignored (a liked venue still deals)', tailIndex(res, H.id) >= 0);
  check('squad: no second chances', res.tail.every((i) => i.kind === 'venue' && !i.returnReason));
  check('squad: my own like is not judged while squadSeen is readable', tailIndex(res, M.id) >= 0);
  const unreadable = deck(env, 'squad seen unreadable', env.pool, squadCtx({ seenVenueIds: null })).res;
  check('squad: with squadSeen unreadable, likes that include me are judged', tailIndex(unreadable, M.id) < 0);
  const solo1 = deck(env, 'squad of one', env.pool, squadCtx({ memberCount: 1, likes: { [X.id]: ['u-me'] }, seenVenueIds: [] })).res;
  check('squad of one: no squad chip', solo1.tail.every((i) => i.kind === 'venue' && i.chip?.kind !== 'squad'));
  const pair = deck(env, 'squad of two', env.pool, squadCtx({ memberCount: 2, likes: { [Z.id]: ['u-o1'] }, seenVenueIds: [] })).res;
  check('squad of two: the other member\'s like earns the chip', (itemOf(pair, Z.id) as { chip?: { kind: string } } | undefined)?.chip?.kind === 'squad');

  // Friends (solo): only opted-in likers are named.
  const [F1, F2] = imaged.slice(5, 7);
  const friends = deck(env, 'friends', env.pool, {
    sharesLikes: true,
    friendLikers: {
      [F1.id]: [
        { uid: 'f1', firstName: 'Thandi', nameInChips: true },
        { uid: 'f2', firstName: 'Sipho', nameInChips: false },
        { uid: 'f3', firstName: 'Lebo', nameInChips: false },
      ],
      [F2.id]: [{ uid: 'f2', firstName: 'Sipho', nameInChips: false }],
    },
  }).res;
  const chipF1 = (itemOf(friends, F1.id) as { chip?: { kind: string; text: string } } | undefined)?.chip;
  check('friends: chip names the opted-in friend', chipF1?.kind === 'friends' && chipF1.text.includes('Thandi'), chipF1?.text);
  const quiet = deck(env, 'friends not sharing', env.pool, { sharesLikes: false, friendLikers: {} }).res;
  check('friends: no friends chip unless sharing', quiet.tail.every((i) => i.kind === 'venue' && i.chip?.kind !== 'friends'));
}

// ── 6. Second-chance timing ─────────────────────────────────────────────────
export function s6SecondChances(env: Env): void {
  const s = env.pool.filter((v) => v.autoCreated && hasImage(v)).slice(20);
  const c = env.pool.filter((v) => !v.autoCreated && hasImage(v) && !env.world.claimed.has(v.placeId));
  const claimedCreator = env.pool.find((v) => !v.autoCreated && env.world.claimed.has(v.placeId)) as VenueWithId;
  const days = (n: number) => NOW - n * DAY_MS;
  const v2 = (venue: VenueWithId, at: number, extra: Record<string, unknown> = {}): RecordFixture => ({
    id: venue.id,
    raw: { venueId: venue.id, direction: 'left', swipedAt: ts(at), v: 2, updatedAt: ts(at), placeId: venue.placeId, creator: !venue.autoCreated, imgKeys: ['https://old.example/1.jpg'], firstDirection: 'left', passCount: 1, ...extra },
  });
  const expect: [VenueWithId, ReturnReason][] = [[s[0], 'aged'], [s[1], 'new-photos'], [s[2], 'friend-liked'], [c[0], 'creator-look']];
  const absent: [string, VenueWithId][] = [
    ['v1 left 30 days ago', s[3]],
    ['v1 left 5 days ago with friends and photos now (no baselines)', s[4]],
    ['right swipe 100 days ago', s[5]],
    ['passed 3 times', s[6]],
    ['Creator passed tonight', c[1]],
    ['Creator already second-looked', c[2]],
    ['clock runs from updatedAt, not swipedAt', s[7]],
    ['new photos before 3 days', s[8]],
    ['friend like without a baseline', s[9]],
    ['friend likes not above the baseline', s[10]],
    ['right swipe found by placeId', claimedCreator],
  ];
  const liker = (uid: string) => ({ uid, firstName: `F${uid}`, nameInChips: false });
  const records: RecordFixture[] = [
    v1(s[0].id, 'left', days(61)),
    v2(s[1], days(5), { friendLikesAtPass: 0, imgKeys: [] }),
    v2(s[2], days(5), { friendLikesAtPass: 0, imgKeys: s[2].images.map((u) => u.split('?')[0]) }),
    v1(c[0].id, 'left', days(1)),
    v1(s[3].id, 'left', days(30)),
    v1(s[4].id, 'left', days(5)),
    v1(s[5].id, 'right', days(100)),
    v2(s[6], days(100), { passCount: 3 }),
    v1(c[1].id, 'left', NOW - 3600_000),
    v2(c[2], days(10), { imgKeys: c[2].images.map((u) => u.split('?')[0]), secondLook: { reason: 'creator-look', direction: 'left', at: ts(days(10)), prevDirection: 'left' } }),
    v2(s[7], days(100), { updatedAt: ts(days(10)) }),
    v2(s[8], days(2), { imgKeys: [] }),
    v2(s[9], days(5), { imgKeys: s[9].images.map((u) => u.split('?')[0]) }),
    v2(s[10], days(5), { friendLikesAtPass: 2, imgKeys: s[10].images.map((u) => u.split('?')[0]) }),
    v1(`stub:${claimedCreator.placeId}`, 'right', days(30)),
  ];
  const over: Partial<RankContextInput> = {
    history: historyOf(records, NOW),
    sharesLikes: true,
    friendLikers: { [s[2].id]: [liker('a')], [s[4].id]: [liker('b')], [s[9].id]: [liker('c')], [s[10].id]: [liker('d'), liker('e')] },
  };
  const { res } = deck(env, 'second chances', env.pool, over);
  for (const [v, reason] of expect) {
    const item = itemOf(res, v.id);
    check(`second chances: ${reason} returns`, item?.kind === 'venue' && item.returnReason === reason, `${v.id}: ${item?.kind === 'venue' ? item.returnReason : 'absent'}`);
  }
  for (const [why, v] of absent) check(`second chances: absent when ${why}`, tailIndex(res, v.id) < 0, v.id);
  const creatorCard = cardOf(res, c[0].id);
  check('second chances: a returning Creator is never boosted or Featured', !!creatorCard && creatorCard.adds.boost === 0 && !creatorCard.featured);

  const bulk = historyOf(buildHistoryRecords(env.world, NOW), NOW);
  const capped = deck(env, 'second chances bulk', env.pool, { history: bulk }).res;
  const n = capped.tail.filter((i) => i.kind === 'venue' && i.returnReason).length;
  check('second chances: v1 history yields some returns (60-day rule)', n >= 1, String(n));
  note(`returns from 300 aged v1 lefts: ${n}`);
  const tonight = deck(env, 'second chances tonight', env.pool, { history: bulk, returnsTonight: ['r1', 'r2', 'r3', 'r4'] }).res;
  check('second chances: the nightly cap counts returnsTonight', tonight.tail.filter((i) => i.kind === 'venue' && i.returnReason).length <= 2);
  const sq = deck(env, 'second chances squad', env.pool, {
    history: bulk, mode: 'squad', ownFix: false, squad: { squadId: 'sq-2', memberCount: 3, likes: {}, seenVenueIds: [] },
  }).res;
  check('second chances: none in squads', sq.tail.every((i) => i.kind === 'venue' && !i.returnReason));
}

// ── 7. Featured leapfrog ────────────────────────────────────────────────────
export function s7Featured(env: Env): void {
  const { res } = deck(env, 'featured', env.pool);
  const featured = res.cards.filter((c) => c.featured);
  check('featured: some boosted Creator venue leapfrogs into Featured', featured.length >= 1, String(featured.length));
  check('featured: Featured cards are Creator venues', featured.every((c) => c.features.creator));
  check('featured: boost never exceeds .06', res.cards.every((c) => c.adds.boost <= 0.06 + 1e-12));
  res.tail.forEach((item) => {
    if (item.kind === 'venue' && item.chip?.kind === 'featured') check('featured: chip only on featured cards', cardOf(res, item.id)?.featured === true, item.id);
  });
  // A return chip always wins: a returning Creator gets the return chip, never Featured.
  const creators = env.pool.filter((v) => !v.autoCreated && hasImage(v));
  const history = historyOf(creators.slice(0, 5).map((v) => v1(v.id, 'left', NOW - 2 * DAY_MS)), NOW);
  const back = deck(env, 'featured vs return', env.pool, { history }).res;
  for (const v of creators.slice(0, 5)) {
    const item = itemOf(back, v.id);
    if (item?.kind === 'venue' && item.returnReason) check('featured: a return chip always wins', item.chip?.kind === 'return' && !cardOf(back, v.id)?.featured);
  }
}

// ── 8. Determinism ──────────────────────────────────────────────────────────
export function s8Determinism(env: Env): void {
  const sig = (r: RerankResult) => stableStringify(r.tail.map((i) => (i.kind === 'venue' ? [i.id, i.chip ?? null, i.returnReason ?? null] : i.id)));
  const a = deck(env, 'determinism a', env.pool).res;
  const b = deck(env, 'determinism b', env.pool).res;
  check('determinism: same inputs, same deck', sig(a) === sig(b));
  const shuffled = deck(env, 'determinism shuffled', [...env.pool].reverse()).res;
  check('determinism: pool order does not change the deck', sig(a) === sig(shuffled));
  const ctx = (now: number, over: Partial<RankContextInput> = {}) => withLookup(ctxInput(now, over), env.world.catalog);
  check('determinism: same seed for the same uid, night, squad and vibe', createSession(ctx(NOW)).seed === createSession(ctx(NOW + 3600_000)).seed);
  check('determinism: a new night key gives a new seed', createSession(ctx(NOW)).seed !== createSession(ctx(NOW + DAY_MS)).seed);
  check('determinism: the vibe is part of the seed', createSession(ctx(NOW)).seed !== createSession(ctx(NOW, { vibe: 'date' })).seed);
  check('determinism: the uid is part of the seed', createSession(ctx(NOW)).seed !== createSession(ctx(NOW, { uid: 'u-other' })).seed);
  check('determinism: createSession starts clean', deepEqual(
    (({ leftStreak, recent, anchor, matchLanded }) => ({ leftStreak, recent, anchor, matchLanded }))(createSession(ctx(NOW))),
    { leftStreak: 0, recent: [], anchor: null, matchLanded: false }
  ));
  check('determinism: state nightKey = nightKeyOf(now)', createSession(ctx(NOW)).nightKey === nightKeyOf(NOW));
}

// ── 9. Night-arc direction ──────────────────────────────────────────────────
export function s9NightArc(env: Env): void {
  const fri = (h: number, m = 0) => sast(2026, 11, 27, h, m);
  check('time: 18:00 is sundowner', momentOf(fri(18)).band === 'sundowner');
  check('time: 21:30 is evening', momentOf(fri(21, 30)).band === 'evening');
  check('time: 23:30 is late', momentOf(fri(23, 30)).band === 'late');
  check('time: 01:00 Saturday is late, Friday night', momentOf(fri(25)).band === 'late' && momentOf(fri(25)).nightKey === '2026-11-27');
  check('time: 03:00 is afterhours', momentOf(fri(27)).band === 'afterhours');
  check('time: 06:00 is day', momentOf(fri(30)).band === 'day');
  check('time: night key rolls at 05:00', nightKeyOf(fri(28, 59)) === '2026-11-27' && nightKeyOf(fri(29)) === '2026-11-28');
  check('time: Friday night is weekend', momentOf(fri(21)).weekPart === 'weekend' && momentOf(fri(25)).weekPart === 'weekend');
  check('time: Sunday night is a weeknight', momentOf(sast(2026, 11, 29, 21)).weekPart === 'weeknight');
  check('time: Monday 22:00 bucket', momentOf(sast(2026, 11, 30, 22)).bucket === 'late:weeknight', momentOf(sast(2026, 11, 30, 22)).bucket);
  check('time: next rollover is 05:00 SAST', nextRolloverAt(fri(21, 30)) === fri(29) && nextRolloverAt(fri(29)) === fri(53));

  const unknown = env.pool.filter((v) => v.autoCreated && v.hours.friday.open === '');
  const early = deck(env, 'arc 18:00', unknown, { now: fri(18) }).res;
  const late = deck(env, 'arc 23:30', unknown, { now: fri(23, 30) }).res;
  const meanM = (r: RerankResult, cat: string) => {
    const ms = r.cards.filter((c) => c.features.primaryCat === cat).map((c) => c.factors.M);
    return ms.reduce((x, y) => x + y, 0) / Math.max(1, ms.length);
  };
  check('arc: clubs rise late', meanM(late, 'club') > meanM(early, 'club'), `${meanM(early, 'club').toFixed(2)} → ${meanM(late, 'club').toFixed(2)}`);
  check('arc: restaurants lead early', meanM(early, 'restaurant') > meanM(late, 'restaurant'));
  check('arc: rooftops peak at sundowner', meanM(early, 'rooftop') > meanM(late, 'rooftop'));
  const isRest = (v: VenueWithId) => primaryCat(v) === 'restaurant';
  const isClub = (v: VenueWithId) => primaryCat(v) === 'club';
  check('arc: more restaurants at the top early than late', share(early.tail, 20, isRest) >= share(late.tail, 20, isRest));
  check('arc: more clubs at the top late than early', share(late.tail, 20, isClub) >= share(early.tail, 20, isClub));
}

// ── 10. Vibe modes and the banned-field scan ────────────────────────────────
export function s10Vibes(env: Env): void {
  const at = (k: number) => offsetKm(ROSEBANK, 0.5 + k * 0.02, k * 29);
  const one = (key: string, cat: string, k: number, extra: Partial<VenueWithId> = {}) =>
    craftStub(`vibe-${key}`, cat, at(k), { hours: dailyHours('18:00', '23:00'), ...extra });
  const cats = ['bar', 'club', 'lounge', 'pub', 'cocktail bar', 'wine bar', 'rooftop', 'live music', 'restaurant', 'sports bar', 'adult entertainment'];
  const crafted = [
    ...cats.map((c, k) => one(c.replace(' ', '-'), c, k)),
    one('club-2am', 'club', 20, { hours: dailyHours('21:00', '02:00') }),
    one('club-5am', 'club', 21, { hours: dailyHours('21:00', '05:00') }),
    one('queer', 'bar', 22, { lgbtqFriendly: true }),
  ];
  const id = (key: string) => `stub:craft-vibe-${key}`;
  const config: DeckConfig = { ...DEFAULT_DECK_CONFIG, modes: { ...DEFAULT_DECK_CONFIG.modes, lgbtq: true } };
  const fit = (mode: VibeMode | null) => {
    const res = deck(env, `vibe ${mode ?? 'balanced'}`, [...env.pool, ...crafted], { vibe: mode, config }).res;
    return (key: string) => cardOf(res, id(key))?.adds.modeFit ?? Number.NaN;
  };
  const balanced = fit(null);
  check('vibe: Balanced adds no mode fit', crafted.every((v) => balanced(v.id.replace('stub:craft-vibe-', '')) === 0));
  const chill = fit('chill');
  check('vibe chill: lounge up, club down', chill('lounge') > 0 && chill('club') < 0);
  const dinner = fit('dinner');
  check('vibe dinner: restaurant first', dinner('restaurant') > dinner('wine-bar') && dinner('wine-bar') > 0 && dinner('club') <= 0);
  const big = fit('bigNight');
  check('vibe big night: club, and closing 02:00+ adds more', big('club') > 0 && big('club-2am') > big('club'));
  const date = fit('date');
  check('vibe date night: cocktail bar up, sports bar down', date('cocktail-bar') > 0 && date('sports-bar') < 0);
  const boys = fit('boys');
  check('vibe boys\' night: sports bar up', boys('sports-bar') > 0 && boys('sports-bar') > boys('lounge'));
  const girls = fit('girls');
  check('vibe girls\' night: cocktail bar up', girls('cocktail-bar') > 0 && girls('cocktail-bar') > girls('sports-bar'));
  const sunrise = fit('sunrise');
  check('vibe until sunrise: closing 04:00+ adds more', sunrise('club-5am') > sunrise('club-2am') && sunrise('club-2am') > 0);
  const queer = fit('lgbtq');
  check('vibe LGBTQ+: tagged venues lifted by .35', Math.abs(queer('queer') - 0.35) < 1e-9 && queer('bar') <= 0, `${queer('queer')} / ${queer('bar')}`);
  for (const mode of ['chill', 'dinner', 'bigNight', 'date', 'boys', 'girls', 'sunrise', 'lgbtq'] as const) {
    check(`vibe ${mode}: never lifts adult entertainment`, fit(mode)('adult-entertainment') <= 0);
  }

  // effectiveVibe: the vibe lasts until 05:00, needs canTuneDeck and an enabled mode.
  const tasted = (vibe: VibeMode, at: number): TasteDoc => ({ ...emptyTaste(at), vibe, vibeUpdatedAt: at });
  const fri = (h: number, m = 0) => sast(2026, 11, 27, h, m);
  check('effectiveVibe: set tonight', effectiveVibe(tasted('date', fri(19)), fri(21, 30), true, DEFAULT_DECK_CONFIG) === 'date');
  check('effectiveVibe: set after midnight, same night', effectiveVibe(tasted('date', fri(27)), fri(28), true, DEFAULT_DECK_CONFIG) === 'date');
  check('effectiveVibe: expires at 05:00', effectiveVibe(tasted('date', fri(27)), fri(29, 30), true, DEFAULT_DECK_CONFIG) === null);
  check('effectiveVibe: set last night', effectiveVibe(tasted('date', fri(-1)), fri(21), true, DEFAULT_DECK_CONFIG) === null);
  check('effectiveVibe: needs canTuneDeck', effectiveVibe(tasted('date', fri(19)), fri(21), false, DEFAULT_DECK_CONFIG) === null);
  check('effectiveVibe: LGBTQ+ hidden by default config', effectiveVibe(tasted('lgbtq', fri(19)), fri(21), true, DEFAULT_DECK_CONFIG) === null);
  check('effectiveVibe: LGBTQ+ when enabled', effectiveVibe(tasted('lgbtq', fri(19)), fri(21), true, config) === 'lgbtq');
  check('effectiveVibe: null taste', effectiveVibe(null, fri(21), true, DEFAULT_DECK_CONFIG) === null);
  check('withVibe: sets vibe and vibeUpdatedAt', (() => {
    const d = withVibe(emptyTaste(fri(19)), 'chill', fri(20));
    return d.vibe === 'chill' && d.vibeUpdatedAt === fri(20);
  })());

  scanSources();
}

/** src/deck stays pure and never reads date of birth, gender or dietary fields. */
function scanSources(): void {
  const root = path.resolve(__dirname, '../../..');
  const deckDir = path.join(root, 'src', 'deck');
  const files = fs.readdirSync(deckDir).filter((f) => f.endsWith('.ts')).map((f) => path.join(deckDir, f));
  check('scan: found src/deck sources', files.length >= 10, String(files.length));
  const allowed = /^(\.\/[\w-]+|\.\.\/types|\.\.\/utils\/(geo|openStatus|deckOrder)|\.\.\/ads\/injectAds)$/;
  for (const file of [...files, path.join(root, 'src', 'ads', 'injectAds.ts')]) {
    const name = path.relative(root, file).replace(/\\/g, '/');
    const code = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
    const imports = [...code.matchAll(/\bfrom\s+['"]([^'"]+)['"]|\brequire\(\s*['"]([^'"]+)['"]\s*\)|\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
    const injectAllowed = /^\.\.\/types$/;
    for (const spec of imports) {
      const ok = name.endsWith('injectAds.ts') ? injectAllowed.test(spec) : allowed.test(spec);
      check(`scan: only pure imports (${name})`, ok, spec);
    }
    check(`scan: no Date.now() (${name})`, !/\bDate\.now\s*\(/.test(code));
    check(`scan: no argument-less new Date() (${name})`, !/\bnew\s+Date\s*\(\s*\)/.test(code));
    check(`scan: no Math.random() (${name})`, !/\bMath\.random\s*\(/.test(code));
    if (name.startsWith('src/deck/')) {
      const banned = /\b(dateOfBirth|dob|gender|dietary\w*)\b/i.exec(code);
      check(`scan: no date of birth, gender or dietary fields (${name})`, banned === null, banned?.[0]);
      check(`scan: no LGBTQ+ data in logs or Sentry (${name})`, !/\bconsole\.|\bSentry\b|captureException/.test(code));
    }
  }
}

// ── 11. Missing data ────────────────────────────────────────────────────────
export function s11MissingData(env: Env): void {
  const messy = [...env.pool.slice(0, 300), ...env.world.malformed, ...env.world.unlocatable];
  const { res } = deck(env, 'missing data', messy);
  check('missing data: malformed and unlocatable venues do not break the deck', res.tail.length > 0);
  const unlocatable = new Set(env.world.unlocatable.map((v) => v.id));
  check('missing data: unlocatable venues are never wildcards', res.cards.every((c) => !(c.wildcard && unlocatable.has(c.venue.id))));
  check('missing data: unlocatable venues never a next stop', res.cards.every((c) => !(c.nextStop && unlocatable.has(c.venue.id))));
  for (const v of [...env.world.malformed, ...env.world.unlocatable]) {
    const f = featuresOf(v);
    check('features: malformed fields give finite, typed features', findNonFinite(f) === null && typeof f.lgbtq === 'boolean' && Array.isArray(f.cats) && Array.isArray(f.imgKeys), v.id);
    check('features: unknown hours read as null', f.hours === null || typeof f.hours === 'object', v.id);
  }
  check('features: lgbtqFriendly "yes" is not true', featuresOf(env.world.malformed[10]).lgbtq === false);
  check('features: unlocatable means coords null', env.world.unlocatable.every((v) => featuresOf(v).coords === null));
  const borrowed = env.world.creators.filter((v) => v.latitude === undefined && v.trusted?.latitude !== undefined);
  check('features: a Creator venue borrows its stub\'s coordinates', borrowed.length > 0 && borrowed.every((v) => featuresOf(v).coords !== null));
  const owner = env.world.creators.find((v) => v.ratingSource === 'owner' && !v.trusted) as VenueWithId;
  check('features: an owner-written rating is never trusted', featuresOf(owner).rating === null);
  const trusted = env.world.creators.find((v) => v.trusted?.rating !== undefined);
  if (trusted) check('features: a Creator rating comes from its stub', featuresOf(trusted).rating === trusted.trusted?.rating);
  const unsourced = { ...env.world.stubs[0], rating: 4.5, ratingSource: undefined };
  check('features: a stub rating without ratingSource is ignored', featuresOf(unsourced).rating === null);
  const imgs = { ...env.world.creators[50], images: ['https://a.example/x.jpg?w=1', 'https://a.example/x.jpg?w=2', ...Array.from({ length: 8 }, (_, k) => `https://a.example/${k}.jpg`)] };
  const keys = featuresOf(imgs).imgKeys;
  check('features: image keys drop the query, dedupe, cap at 6', keys.length === 6 && keys[0] === 'https://a.example/x.jpg' && new Set(keys).size === 6, keys.join());

  check('missing data: an empty pool is an empty deck', deck(env, 'empty pool', []).res.tail.length === 0);
  check('missing data: one venue', deck(env, 'one venue', env.pool.slice(0, 1)).res.tail.length === 1);
  deck(env, 'no centres', env.pool.slice(0, 200), { centres: [], ownFix: false });
  deck(env, 'popularity doc', env.pool, {
    popularity: { scores: Object.fromEntries(env.pool.slice(0, 50).map((v, k) => [v.placeId, 5 + (k % 20) * 5])), trending: env.pool.slice(0, 20).map((v) => v.placeId), publishedAt: NOW - 3600_000 },
  });

  const norm = (raw: unknown) => normalizeDeckConfig(raw);
  check('config: {} gives the defaults', deepEqual(norm({}), DEFAULT_DECK_CONFIG));
  check('config: garbage gives the defaults', deepEqual(norm('x'), DEFAULT_DECK_CONFIG) && deepEqual(norm(null), DEFAULT_DECK_CONFIG));
  check('config: enabled:false is kept', norm({ enabled: false }).enabled === false);
  const w = norm({ weights: { solo: { T: 2, M: 2, P: 0, S: 0, Pop: 0, F: 0, Q: 0 } } }).weights.solo;
  const sum = Object.values(w).reduce((x, y) => x + y, 0);
  check('config: weights renormalised to 1', Math.abs(sum - 1) < 1e-9, String(sum));
  const wild = norm({ jitter: 'lots', boost: { cap: 99 }, weights: { squad: { T: -5 } }, modes: { lgbtq: 'yes' } });
  check('config: bad fields clamped or defaulted', findNonFinite(wild) === null && wild.boost.cap <= 1 && wild.weights.squad.T >= 0 && wild.modes.lgbtq === false, stableStringify(wild));
}

// ── 12. Reset, delete and replay ────────────────────────────────────────────
export function s12ResetDeleteReplay(env: Env): void {
  const t = NOW;
  const venueA = env.pool.find((v) => primaryCat(v) === 'club') as VenueWithId;
  let taste = withConsent(emptyTaste(t - DAY_MS), 'granted', t - DAY_MS);
  taste = withVibe(taste, 'bigNight', t - 1000);
  taste = applySwipe(taste, { venue: venueA, direction: 'right', signals: signals(venueA.id, { dwellMs: 4000 }), now: t - 500, squad: false, favoriteCategories: [], km: 3 }).taste;

  const empty = emptyTaste(t);
  check('emptyTaste: learning on, empty profile, no vibe, no lgbtq', empty.learning && empty.profile !== null && empty.profile.n === 0 && empty.vibe === null && empty.lgbtq === null && empty.resetAt === null && empty.deletedAt === null);
  const reset = resetTaste(taste, t);
  check('reset: empty profile, vibe cleared, resetAt now', reset.profile?.n === 0 && reset.vibe === null && reset.resetAt === t && reset.learning);
  check('reset: keeps the consent answer, empties affinity', reset.lgbtq?.consent === 'granted' && reset.lgbtq.affinity.a === 0 && reset.lgbtq.affinity.b === 0);
  check('reset: input not mutated', taste.profile !== null && (taste.profile.n ?? 0) > 0 && taste.vibe === 'bigNight');
  const del = deleteTaste(taste, t);
  check('delete: learning off, profile/vibe/lgbtq wiped, deletedAt now', !del.learning && del.profile === null && del.vibe === null && del.lgbtq === null && del.deletedAt === t && del.resetAt === taste.resetAt);
  const again = enableLearning(del, t + 1000);
  check('turn learning back on: fresh profile, resetAt stamped, no replay', again.learning && again.profile?.n === 0 && again.resetAt === t + 1000 && again.lgbtq === null);

  const lookupMap = new Map(env.world.catalog.flatMap((v) => [[v.id, v] as const, [v.placeId, v] as const]));
  const lookup = (key: string) => lookupMap.get(key);
  const none = () => undefined;
  const rights = env.pool.slice(0, 12).map((v) => v1(v.id, 'right', t - 10 * DAY_MS));
  const hist = historyOf(rights, t);
  const replayed = replayTaste(hist, lookup, [], null, t);
  check('replay: v1 records learn categories from the loaded pool', (replayed.profile?.n ?? 0) > 0 && replayed.learning);
  check('replay: v1 records without a pool match add nothing', (replayTaste(hist, none, [], null, t).profile?.n ?? 0) === 0);
  check('replay: only records newer than resetAt', (replayTaste(hist, lookup, [], t - DAY_MS, t).profile?.n ?? 0) === 0);
  const mixed = historyOf([...rights.slice(0, 6), ...env.pool.slice(12, 18).map((v) => v1(v.id, 'right', t - 3600_000))], t);
  const partial = replayTaste(mixed, lookup, [], t - DAY_MS, t).profile?.n ?? 0;
  check('replay: records after resetAt still count', partial > 0 && partial < (replayed.profile?.n ?? 0) + 1e-9);
}

// ── 13. Performance ─────────────────────────────────────────────────────────
export function s13Performance(env: Env): void {
  const pool = growPool(env.pool, 1500);
  const ctx = withLookup(ctxInput(NOW), env.world.catalog);
  const state = createSession(ctx);
  const first = buildDeck(pool, state, ctx);
  check('perf: 1,500-venue deck built', first.tail.length === pool.length, String(first.tail.length));
  const queue: DeckItem[] = [...first.tail.slice(0, 2), ...first.tail.slice(2).map((i) => (i.kind === 'venue' ? { kind: 'venue' as const, id: i.id, venue: i.venue } : i))];
  const timeIt = (fn: () => void) => {
    const start = performance.now();
    fn();
    return performance.now() - start;
  };
  for (let k = 0; k < 5; k += 1) rerankTail(queue, 2, state, ctx);
  const runs = Array.from({ length: 60 }, () => timeIt(() => rerankTail(queue, 2, state, ctx)));
  const builds = Array.from({ length: 20 }, () => timeIt(() => buildDeck(pool, state, ctx)));
  const med = median(runs);
  const p95 = quantile(runs, 0.95);
  note(`rerankTail @1,500: median ${med.toFixed(2)} ms, p95 ${p95.toFixed(2)} ms; buildDeck median ${median(builds).toFixed(2)} ms`);
  // Plan targets; fails visibly until the target is formally relaxed or the engine gets faster.
  check('perf: rerankTail median ≤ 1 ms at 1,500 venues', med <= 1, `${med.toFixed(2)} ms`);
  check('perf: rerankTail p95 ≤ 2 ms at 1,500 venues', p95 <= 2, `${p95.toFixed(2)} ms`);
  const again = rerankTail(queue, 2, state, ctx);
  check('perf: locked prefix returned identical', again.items[0] === queue[0] && again.items[1] === queue[1] && again.lockedEnd === 2);
}

export const SCENARIOS: [string, (env: Env) => void][] = [
  ['1 cold start', s1ColdStart],
  ['2 learning', s2Learning],
  ['3 boredom', s3Boredom],
  ['4 next stop', s4NextStop],
  ['5 squad near-match', s5Squad],
  ['6 second chances', s6SecondChances],
  ['7 featured leapfrog', s7Featured],
  ['8 determinism', s8Determinism],
  ['9 night arc', s9NightArc],
  ['10 vibe modes + source scan', s10Vibes],
  ['11 missing data', s11MissingData],
  ['12 reset, delete, replay', s12ResetDeleteReplay],
  ['13 performance', s13Performance],
].map(([name, fn]) => [name as string, (env: Env) => void guard(name as string, () => (fn as (e: Env) => void)(env))]);
