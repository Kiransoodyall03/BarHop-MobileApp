// Case tables for src/deck/records.ts (B): toMs, normalizeSwipeRecord, history
// lookup, buildSwipeWrite (BRIEF 4.9), applyWriteToHistory, resolveTaste
// (BRIEF 4.12, including the two-device cases), toRemoteTaste/fromRemoteTaste
// (BRIEF 4.7), resetGate, plus session.lockedVenueCount.

import type { DeckItem, SwipeRecord } from '../../src/types';
import {
  applyWriteToHistory,
  buildSwipeWrite,
  fromRemoteTaste,
  historyFrom,
  lookupHistory,
  normalizeSwipeRecord,
  resetGate,
  resolveTaste,
  toMs,
  toRemoteTaste,
} from '../../src/deck/records';
import { lockedVenueCount } from '../../src/deck/session';
import type { HistoryEntry, LgbtqState, SwipeWrite, SwipeWriteInput, TasteDoc, TasteProfile } from '../../src/deck/types';
import { ctxInput, ts, venue, withLookup } from './fixtures';
import { eligibilityOf } from '../../src/deck/eligibility';
import { featuresOf } from '../../src/deck/features';
import { nightKeyOf } from '../../src/deck/time';
import { addUtcMonths, check, DAY_MS, deepEqual, findUndefined, FRIDAY_2130, guard, stableStringify } from './harness';

const NOW = FRIDAY_2130;

function entry(id: string, raw: SwipeRecord): HistoryEntry {
  const e = normalizeSwipeRecord(id, raw);
  if (!e) throw new Error(`normalizeSwipeRecord(${id}) returned null for a valid record`);
  return e;
}

function writeInput(over: Partial<SwipeWriteInput> = {}): SwipeWriteInput {
  return {
    venueId: 'v1',
    placeId: 'p1',
    direction: 'left',
    now: NOW,
    creator: false,
    cats: ['bar'],
    genres: ['house'],
    imgKeys: ['k1'],
    learning: true,
    sharesLikes: true,
    friendLikesNow: 2,
    returnReason: null,
    ...over,
  };
}

function noUndefined(label: string, value: unknown): void {
  const at = findUndefined(value);
  check(`${label}: no undefined values (Firestore would throw)`, at === null, at ?? '');
}

export function runRecordTables(): void {
  guard('toMs', () => {
    check('toMs: number', toMs(1234) === 1234);
    check('toMs: Date', toMs(new Date(5000)) === 5000);
    check('toMs: {seconds,nanoseconds}', toMs({ seconds: 1, nanoseconds: 500_000_000 }) === 1500);
    check('toMs: toMillis()', toMs({ toMillis: () => 7 }) === 7);
    check('toMs: garbage is null', toMs('soon') === null && toMs(null) === null && toMs(undefined) === null && toMs({}) === null);
    check('toMs: NaN and invalid Date are null', toMs(Number.NaN) === null && toMs(new Date(Number.NaN)) === null);
  });

  guard('normalizeSwipeRecord', () => {
    const t = NOW - 90 * DAY_MS;
    const left = entry('cv-1', { venueId: 'cv-1', direction: 'left', swipedAt: ts(t) });
    check('normalize v1 left: v 1, passCount 1', left.v === 1 && left.passCount === 1, stableStringify(left));
    check('normalize v1 left: updatedAt = swipedAt', left.swipedAt === t && left.updatedAt === t);
    check('normalize v1 left: firstDirection = direction', left.firstDirection === 'left' && left.direction === 'left');
    check(
      'normalize v1 left: no baselines',
      left.imgKeys === null && left.friendLikesAtPass === null && left.cats === null && left.secondLook === null
    );
    const right = entry('cv-2', { venueId: 'cv-2', direction: 'right', swipedAt: new Date(t) });
    check('normalize v1 right: passCount 0, Date read', right.passCount === 0 && right.swipedAt === t);
    const stub = entry('stub:fsq-9', { venueId: 'stub:fsq-9', direction: 'left', swipedAt: ts(t) });
    check('normalize: stub: id gives its placeId', stub.placeId === 'fsq-9', String(stub.placeId));
    const v2 = entry('cv-3', {
      venueId: 'cv-3',
      direction: 'right',
      swipedAt: ts(t),
      v: 2,
      updatedAt: ts(t + DAY_MS),
      placeId: 'own-3',
      cats: ['club'],
      creator: true,
      imgKeys: ['a', 'b'],
      firstDirection: 'left',
      passCount: 2,
      friendLikesAtPass: 1,
      secondLook: { reason: 'aged', direction: 'right', at: ts(t + DAY_MS), prevDirection: 'left' },
    });
    check(
      'normalize v2: fields mapped',
      v2.v === 2 && v2.updatedAt === t + DAY_MS && v2.passCount === 2 && v2.firstDirection === 'left' && v2.placeId === 'own-3' &&
        deepEqual(v2.imgKeys, ['a', 'b']) && v2.friendLikesAtPass === 1 && v2.secondLook?.at === t + DAY_MS,
      stableStringify(v2)
    );
    check('normalize: bad direction is null', normalizeSwipeRecord('x', { venueId: 'x', direction: 'up', swipedAt: ts(t) } as unknown as SwipeRecord) === null);
    // B keeps a record whose swipedAt is unreadable (a pending serverTimestamp): the verdict still judges the venue.
    const pending = normalizeSwipeRecord('x', { venueId: 'x', direction: 'left', swipedAt: null } as unknown as SwipeRecord);
    check('normalize: unreadable swipedAt keeps the verdict', pending !== null && pending.direction === 'left', stableStringify(pending));
    // ...and reads as "just now": never an instant second chance, even for a Creator venue.
    if (pending) {
      const ctx = withLookup(ctxInput(NOW, { history: historyFrom([pending], NOW) }), []);
      const creator = venue({ id: 'x', name: 'x' });
      const verdict = eligibilityOf(featuresOf(creator), ctx, nightKeyOf(NOW), new Set());
      check('eligibility: an unreadable clock is just now (not eligible)', !verdict.eligible, stableStringify(verdict));
    }
  });

  guard('historyFrom / lookupHistory', () => {
    const a = entry('stub:fsq-1', { venueId: 'stub:fsq-1', direction: 'left', swipedAt: ts(NOW - DAY_MS) });
    const h = historyFrom([a], NOW);
    check('history: fetchedAt kept', h.fetchedAt === NOW);
    check('lookup by id', lookupHistory(h, 'stub:fsq-1', null) === a);
    check('lookup by placeId (claimed venue)', lookupHistory(h, 'cv-77', 'fsq-1') === a);
    check('lookup miss is null', lookupHistory(h, 'cv-78', 'fsq-2') === null);
  });

  guard('buildSwipeWrite', () => {
    const fresh = buildSwipeWrite(null, writeInput());
    check(
      'write new left (sharing, learning): exact set',
      deepEqual(fresh.set, {
        venueId: 'v1',
        direction: 'left',
        v: 2,
        placeId: 'p1',
        cats: ['bar'],
        genres: ['house'],
        creator: false,
        imgKeys: ['k1'],
        firstDirection: 'left',
        passCount: 1,
        friendLikesAtPass: 2,
        swipedAtMs: NOW,
        updatedAtMs: NOW,
        expiresAtMs: addUtcMonths(NOW, 18),
      }),
      stableStringify(fresh.set)
    );
    check('write new left: nothing to remove', !fresh.remove.some((f) => ['expiresAt', 'cats', 'genres', 'friendLikesAtPass'].includes(f)), fresh.remove.join());

    const right = buildSwipeWrite(null, writeInput({ direction: 'right' }));
    check('write new right: passCount 0, firstDirection right', right.set.passCount === 0 && right.set.firstDirection === 'right');
    check('write new right: no expiresAt (removed)', !('expiresAtMs' in right.set) && right.remove.includes('expiresAt'), stableStringify(right));
    check(
      'write right: friendLikesAtPass untouched',
      !('friendLikesAtPass' in right.set) && !right.remove.includes('friendLikesAtPass'),
      stableStringify(right)
    );

    check('write: no placeId key when unknown', !('placeId' in buildSwipeWrite(null, writeInput({ placeId: null })).set));
    const off = buildSwipeWrite(null, writeInput({ learning: false }));
    check('write learning off: cats/genres omitted and removed', !('cats' in off.set) && !('genres' in off.set) && off.remove.includes('cats') && off.remove.includes('genres'), stableStringify(off));
    const notSharing = buildSwipeWrite(null, writeInput({ sharesLikes: false }));
    check('write left not sharing: friendLikesAtPass removed', !('friendLikesAtPass' in notSharing.set) && notSharing.remove.includes('friendLikesAtPass'), stableStringify(notSharing));
    check('write left sharing, no friend likes: friendLikesAtPass 0', buildSwipeWrite(null, writeInput({ friendLikesNow: 0 })).set.friendLikesAtPass === 0);
    const capped = buildSwipeWrite(null, writeInput({ cats: ['a', 'b', 'c', 'd', 'e'], imgKeys: ['1', '2', '3', '4', '5', '6', '7', '8'] }));
    check('write: cats ≤ 3, imgKeys ≤ 6', (capped.set.cats?.length ?? 0) <= 3 && capped.set.imgKeys.length <= 6);

    const t = NOW - 90 * DAY_MS;
    const priorV1 = entry('v1', { venueId: 'v1', direction: 'left', swipedAt: ts(t) });
    const again = buildSwipeWrite(priorV1, writeInput());
    check('write over v1 left: passCount 2, swipedAt kept', again.set.passCount === 2 && again.set.swipedAtMs === null, stableStringify(again.set));
    check('write over v1 left: firstDirection kept, updatedAt now', again.set.firstDirection === 'left' && again.set.updatedAtMs === NOW);
    check('write over v1 left: expiresAt rewritten', again.set.expiresAtMs === addUtcMonths(NOW, 18));

    const prior2 = entry('v1', {
      venueId: 'v1', direction: 'left', swipedAt: ts(t), v: 2, updatedAt: ts(t), firstDirection: 'left', passCount: 2, imgKeys: [], creator: false,
    });
    const third = buildSwipeWrite(prior2, writeInput());
    check('write third pass: passCount 3, expiresAt removed', third.set.passCount === 3 && !('expiresAtMs' in third.set) && third.remove.includes('expiresAt'), stableStringify(third));

    const back = buildSwipeWrite(priorV1, writeInput({ direction: 'right', returnReason: 'aged' }));
    check('write right on a return: passCount unchanged', back.set.passCount === 1 && back.set.direction === 'right');
    check(
      'write right on a return: secondLook',
      deepEqual(back.set.secondLook, { reason: 'aged', direction: 'right', at: NOW, prevDirection: 'left' }),
      stableStringify(back.set.secondLook)
    );
    check('write right on a return: expiresAt removed', !('expiresAtMs' in back.set) && back.remove.includes('expiresAt'));

    const looked = entry('v1', {
      venueId: 'v1', direction: 'left', swipedAt: ts(t), v: 2, updatedAt: ts(t), firstDirection: 'left', passCount: 1, imgKeys: [], creator: true,
      secondLook: { reason: 'creator-look', direction: 'left', at: ts(t), prevDirection: 'left' },
    });
    check('write without a return: secondLook untouched', !('secondLook' in buildSwipeWrite(looked, writeInput()).set));

    for (const [name, w] of [['fresh', fresh], ['right', right], ['off', off], ['again', again], ['back', back]] as const) {
      noUndefined(`write ${name}`, w);
    }
  });

  guard('applyWriteToHistory', () => {
    const t = NOW - 90 * DAY_MS;
    const prior = entry('stub:p1', { venueId: 'stub:p1', direction: 'left', swipedAt: ts(t) });
    const h0 = historyFrom([prior], NOW - DAY_MS);
    const before = stableStringify(h0);
    const write: SwipeWrite = buildSwipeWrite(prior, writeInput({ venueId: 'stub:p1', placeId: 'p1' }));
    const h1 = applyWriteToHistory(h0, 'stub:p1', write, prior);
    check('applyWrite: input history not mutated', stableStringify(h0) === before);
    const e1 = lookupHistory(h1, 'stub:p1', 'p1');
    check('applyWrite: upserted', e1 !== null && e1.passCount === 2 && e1.updatedAt === NOW && e1.swipedAt === t && e1.v === 2, stableStringify(e1));
    check('applyWrite: findable by placeId', lookupHistory(h1, 'cv-x', 'p1') === e1);
    if (e1) {
      noUndefined('applyWrite raw', e1.raw);
      check('applyWrite: raw times are Dates', e1.raw.updatedAt instanceof Date && e1.raw.expiresAt instanceof Date, stableStringify(e1.raw));
    }
    const h2 = applyWriteToHistory(h1, 'stub:p1', null, prior);
    check('applyWrite null + prior: restored', deepEqual(lookupHistory(h2, 'stub:p1', 'p1'), prior));
    const w9 = buildSwipeWrite(null, writeInput({ venueId: 'v9', placeId: 'p9' }));
    const h3 = applyWriteToHistory(h0, 'v9', w9, null);
    check('applyWrite new record', lookupHistory(h3, 'v9', 'p9')?.passCount === 1);
    const h4 = applyWriteToHistory(h3, 'v9', null, null);
    check('applyWrite null + no prior: deleted', lookupHistory(h4, 'v9', 'p9') === null && !h4.byPlaceId['p9']);
  });

  guard('resolveTaste', runResolveCases);
  guard('toRemoteTaste / fromRemoteTaste', runRemoteCases);

  guard('resetGate', () => {
    const gate = (isPro: boolean, ago: number | null) => resetGate(isPro, ago === null ? null : NOW - ago * DAY_MS, NOW);
    check('resetGate Pro, never reset', deepEqual(gate(true, null), { allowed: true, nextFreeAt: null }));
    check('resetGate Pro, reset yesterday', deepEqual(gate(true, 1), { allowed: true, nextFreeAt: null }));
    check('resetGate free, never reset', deepEqual(gate(false, null), { allowed: true, nextFreeAt: null }));
    check('resetGate free, 59 days', deepEqual(gate(false, 59), { allowed: false, nextFreeAt: NOW - 59 * DAY_MS + 60 * DAY_MS }), stableStringify(gate(false, 59)));
    check('resetGate free, exactly 60 days', deepEqual(gate(false, 60), { allowed: true, nextFreeAt: null }));
    check('resetGate free, 61 days', gate(false, 61).allowed);
  });

  guard('lockedVenueCount', () => {
    const v = (id: string): DeckItem => ({ kind: 'venue', id, venue: venue({ id, name: id }) });
    const items: DeckItem[] = [v('a'), v('b'), { kind: 'ad', id: 'ad-1' }, v('c'), v('d'), { kind: 'ad', id: 'ad-2' }, v('e')];
    const table: [number, number][] = [[-1, 2], [0, 2], [1, 3], [2, 4], [5, 5], [10, 5]];
    for (const [cursor, expected] of table) {
      check(`lockedVenueCount(cursor ${cursor}) = ${expected}`, lockedVenueCount(items, cursor) === expected, String(lockedVenueCount(items, cursor)));
    }
  });
}

// ── Taste docs ──────────────────────────────────────────────────────────────

function profile(n: number, at: number): TasteProfile {
  return {
    v: 1,
    cats: n > 0 ? { bar: { a: n, b: 1 } } : {},
    catTime: {},
    genres: {},
    likedKm: { sum: n * 4, n },
    n,
    decayedAt: at,
  };
}

function lgbtq(consent: LgbtqState['consent'], a = 3): LgbtqState {
  return { affinity: { a, b: 1 }, affinityAt: 100, consent, consentAt: consent === 'granted' ? 90 : null };
}

function doc(over: Partial<TasteDoc> = {}): TasteDoc {
  return {
    profile: profile(4, 100),
    vibe: null,
    vibeUpdatedAt: null,
    updatedAt: 100,
    resetAt: null,
    deletedAt: null,
    learning: true,
    lgbtq: null,
    ...over,
  };
}

function deleted(at: number, resetAt: number | null = null): TasteDoc {
  return doc({ profile: null, learning: false, deletedAt: at, resetAt, updatedAt: at });
}

function runResolveCases(): void {
  const local = doc();
  const r0 = resolveTaste(local, null);
  check('resolve: remote missing → write local', r0.action === 'write' && deepEqual(r0.next, local), stableStringify(r0));

  // Two devices, one account (plan Verification).
  const stale = doc({ profile: profile(20, 500), updatedAt: 500 });
  const r1 = resolveTaste(stale, deleted(300));
  check(
    'two-device: a remote delete wins over a stale device with newer swipes',
    r1.action === 'adopt' && r1.next.learning === false && r1.next.profile === null && r1.next.deletedAt === 300,
    stableStringify(r1)
  );
  const reEnabledHere = doc({ profile: profile(0, 400), resetAt: 400, deletedAt: 300, updatedAt: 400 });
  const r2 = resolveTaste(reEnabledHere, deleted(300));
  check('two-device: turning learning back on here (newer resetAt) wins over the delete', r2.action === 'write' && r2.next.learning === true, stableStringify(r2));
  const r3 = resolveTaste(deleted(300), doc({ profile: profile(0, 400), resetAt: 400, deletedAt: 300, updatedAt: 400 }));
  check('two-device: learning turned back on elsewhere is adopted by a deleted copy', r3.action === 'adopt' && r3.next.learning === true, stableStringify(r3));
  const r4 = resolveTaste(doc({ profile: profile(12, 150), updatedAt: 150 }), doc({ profile: profile(0, 100), resetAt: 100, updatedAt: 100 }));
  check('two-device: a remote reset wins over a stale device even with a newer updatedAt', r4.action === 'adopt' && r4.next.profile?.n === 0 && r4.next.resetAt === 100, stableStringify(r4));
  const r5 = resolveTaste(doc({ profile: profile(0, 600), resetAt: 600, updatedAt: 600 }), doc({ profile: profile(9, 650), updatedAt: 650 }));
  check('two-device: a newer local reset is written over the remote', r5.action === 'write' && r5.next.profile?.n === 0 && r5.next.resetAt === 600, stableStringify(r5));

  const r6 = resolveTaste(doc({ updatedAt: 900 }), doc({ learning: false, profile: null, updatedAt: 100 }));
  check('resolve: equal stamps, remote learning:false → adopt', r6.action === 'adopt' && r6.next.learning === false, stableStringify(r6));

  const r7 = resolveTaste(
    doc({ profile: profile(5, 100), updatedAt: 100, vibe: 'date', vibeUpdatedAt: 90 }),
    doc({ profile: profile(7, 120), updatedAt: 120, vibe: 'chill', vibeUpdatedAt: 50 })
  );
  check(
    'resolve merge: profile from newer updatedAt, vibe from newer vibeUpdatedAt',
    r7.action === 'write' && r7.next.profile?.n === 7 && r7.next.vibe === 'date' && r7.next.vibeUpdatedAt === 90 && r7.next.updatedAt === 120,
    stableStringify(r7)
  );
  const same = doc({ vibe: 'chill', vibeUpdatedAt: 80 });
  check('resolve: identical copies → noop', resolveTaste(same, doc({ vibe: 'chill', vibeUpdatedAt: 80 })).action === 'noop');

  const granted = lgbtq('granted');
  const r8 = resolveTaste(doc({ lgbtq: granted, updatedAt: 100 }), doc({ updatedAt: 85 }));
  check('resolve merge: a local grant newer than the remote is kept when the remote has none', deepEqual(r8.next.lgbtq, granted), stableStringify(r8.next.lgbtq));
  const r9 = resolveTaste(doc({ lgbtq: lgbtq('granted', 1), updatedAt: 100 }), doc({ lgbtq: lgbtq('granted', 8), updatedAt: 200 }));
  check('resolve merge: lgbtq from the newer copy when both have it', r9.next.lgbtq?.affinity.a === 8, stableStringify(r9.next.lgbtq));

  const r10 = resolveTaste(doc({ lgbtq: lgbtq('declined') }), doc({ profile: profile(0, 200), resetAt: 200, updatedAt: 200 }));
  check(
    'resolve adopt: remote without lgbtq keeps the local consent with an emptied affinity',
    r10.action === 'adopt' && r10.next.lgbtq?.consent === 'declined' && r10.next.lgbtq.affinity.a === 0 && r10.next.lgbtq.affinity.b === 0,
    stableStringify(r10.next.lgbtq)
  );
  const r11 = resolveTaste(doc({ lgbtq: lgbtq('granted') }), deleted(200));
  check('resolve adopt of a delete: lgbtq wiped (the prompt can show again)', r11.action === 'adopt' && r11.next.lgbtq === null, stableStringify(r11.next));
  const r12 = resolveTaste(doc({ lgbtq: granted, updatedAt: 100 }), doc({ updatedAt: 200 }));
  check(
    'two-device: stop-syncing elsewhere (newer remote, no lgbtq) turns a local grant into declined, affinity kept',
    r12.next.lgbtq?.consent === 'declined' && r12.next.lgbtq.affinity.a === granted.affinity.a && !('lgbtq' in toRemoteTaste(r12.next)),
    stableStringify(r12.next.lgbtq)
  );
  const r13 = resolveTaste(doc({ updatedAt: 300 }), doc({ lgbtq: granted, updatedAt: 100 }));
  check('two-device: a newer copy that never saw consent keeps the remote grant', deepEqual(r13.next.lgbtq, granted), stableStringify(r13.next.lgbtq));
  const r14 = resolveTaste(doc({ profile: profile(0, 200), resetAt: 200, updatedAt: 200 }), deleted(100));
  check('two-device: a reset on a copy that never saw the delete does not undo it', r14.action === 'adopt' && r14.next.learning === false, stableStringify(r14));
  for (const r of [r0, r1, r2, r3, r4, r5, r6, r7, r8, r9, r10, r11, r12, r13, r14]) noUndefined('resolve next', r.next);
}

function runRemoteCases(): void {
  const granted = doc({ lgbtq: lgbtq('granted'), vibe: 'lgbtq', vibeUpdatedAt: 95, updatedAt: NOW });
  const p1 = toRemoteTaste(granted);
  check('remote granted: lgbtq synced', deepEqual(p1.lgbtq, granted.lgbtq));
  check('remote granted: lgbtq vibe synced', p1.vibe === 'lgbtq' && p1.vibeUpdatedAt === 95);
  check('remote: expiresAt = updatedAt + 12 months', p1.expiresAt === addUtcMonths(NOW, 12), String(p1.expiresAt));
  const declined = toRemoteTaste(doc({ lgbtq: lgbtq('declined'), vibe: 'lgbtq', vibeUpdatedAt: 95 }));
  check('remote declined: no lgbtq key', !('lgbtq' in declined), stableStringify(declined));
  check('remote declined + lgbtq vibe: vibe and vibeUpdatedAt null', declined.vibe === null && declined.vibeUpdatedAt === null);
  const unasked = toRemoteTaste(doc({ lgbtq: lgbtq(null), vibe: 'lgbtq', vibeUpdatedAt: 95 }));
  check('remote consent null + lgbtq vibe: nothing LGBTQ+ synced', !('lgbtq' in unasked) && unasked.vibe === null && unasked.vibeUpdatedAt === null);
  check('remote: other vibes sync without consent', toRemoteTaste(doc({ vibe: 'date', vibeUpdatedAt: 95 })).vibe === 'date');
  const del = toRemoteTaste(doc({ ...deleted(300, 120), lgbtq: null }));
  check(
    'remote delete-state: exactly the seven keys',
    deepEqual(Object.keys(del).sort(), ['deletedAt', 'learning', 'profile', 'resetAt', 'updatedAt', 'vibe', 'vibeUpdatedAt']),
    Object.keys(del).join()
  );
  check('remote delete-state values', del.profile === null && del.learning === false && del.deletedAt === 300 && del.resetAt === 120 && del.vibe === null);
  for (const p of [p1, declined, unasked, del]) noUndefined('remote payload', p);

  check('fromRemote: round trip', deepEqual(fromRemoteTaste(p1), granted), stableStringify(fromRemoteTaste(p1)));
  const withTs = fromRemoteTaste({ ...p1, updatedAt: ts(NOW), resetAt: ts(NOW - DAY_MS), lgbtq: { ...granted.lgbtq, consentAt: ts(90_000) } });
  check('fromRemote: Timestamps read as ms', withTs?.updatedAt === NOW && withTs.resetAt === NOW - DAY_MS && withTs.lgbtq?.consentAt === 90_000, stableStringify(withTs));
  check('fromRemote: no lgbtq reads as null', fromRemoteTaste(declined)?.lgbtq === null);
  check('fromRemote: garbage is null', fromRemoteTaste('x') === null && fromRemoteTaste(null) === null && fromRemoteTaste(42) === null);
}
