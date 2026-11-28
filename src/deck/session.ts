// Pure deck session controller: cursor, locked prefix, dwell clock, flush.
// Owner: B (SESSION). Takes `now` on every call; the hook owns Date.now(),
// the setTimeout(0) flush and the AppState/focus/sheet listeners.

import { placeAds } from '../ads/injectAds';
import type { DeckItem, SwipeDirection, VenueWithId } from '../types';
import { haversineKm } from '../utils/geo';
import { isCreatorVenue, orderDeckVenues } from '../utils/deckOrder';
import * as realEngine from './engine';
import { featuresOf } from './features';
import { applyWriteToHistory, buildSwipeWrite, historyFrom, lookupHistory } from './records';
import { LINK_WEIGHT, implicitWeight } from './signals';
import type {
  CardSignals,
  DeckSession,
  DeckState,
  HistoryEntry,
  LatLng,
  NextStopAnchor,
  RankContext,
  RewindOutcome,
  ScoredCard,
  SessionInit,
  SessionInputs,
  SessionSignal,
  SwipeHistory,
  SwipeOutcome,
  SwipeWrite,
  TasteSignal,
} from './types';

const DWELL_CAP_MS = 60_000;

/**
 * Items locked by a flush: items[0..cursor+2]. One past the visible next card, because a card
 * that has landed on the UI thread but whose onSwiped has not arrived yet leaves the cursor one
 * behind; the top card and the visible next card then still never change, whatever the timing.
 */
const LOCK_AHEAD = 3;

/** Number of VENUE items in the locked items[0..cursor+2] (both ends inclusive, clipped to length). */
export function lockedVenueCount(items: readonly DeckItem[], cursor: number): number {
  let count = 0;
  for (let i = 0; i < cursor + LOCK_AHEAD && i < items.length; i += 1) {
    if (items[i].kind === 'venue') count += 1;
  }
  return count;
}

/** What a swipe write and an anchor need from a venue. */
interface Basics {
  placeId: string | null;
  cats: string[];
  genres: string[];
  creator: boolean;
  imgKeys: string[];
  coords: LatLng | null;
}

/** Per-card dwell clock and signals for items[cursor] while it is a venue. */
interface TopCard {
  itemId: string;
  venue: VenueWithId;
  signals: CardSignals;
  /** When the clock last (re)started; null while paused. */
  runSince: number | null;
  /** When the detail sheet opened; null while closed. */
  sheetSince: number | null;
}

/** What one onSwiped changed, so rewind can put it back. */
interface SwipeLog {
  index: number;
  venueId: string | null;
  direction: SwipeDirection;
  /** Session history entry for this doc before the swipe (null = none). */
  prior: HistoryEntry | null;
  /** A swipe record was written (solo), so rewind restores `prior` locally. */
  wrote: boolean;
  /** The anchor before the swipe, and the one it set (if any). */
  anchorBefore: NextStopAnchor | null;
  anchorSet: NextStopAnchor | null;
}

function emptySignals(venueId: string): CardSignals {
  return {
    venueId,
    dwellMs: 0,
    detailOpens: 0,
    detailMaxMs: 0,
    photoTaps: 0,
    linkTaps: 0,
    hesitation: false,
    caught: false,
  };
}

/** The engine-free reading of a venue, used only when featuresOf throws. */
function basicFallback(venue: VenueWithId): Basics {
  const cats = (venue.categories?.length ? venue.categories : [venue.category])
    .filter((c): c is string => typeof c === 'string' && c.length > 0)
    .slice(0, 3);
  const imgKeys = [
    ...new Set((venue.images ?? []).filter((u) => typeof u === 'string' && u).map((u) => u.split('?')[0])),
  ].slice(0, 6);
  const coords =
    typeof venue.latitude === 'number' && typeof venue.longitude === 'number'
      ? { latitude: venue.latitude, longitude: venue.longitude }
      : null;
  return {
    placeId: venue.placeId || null,
    cats,
    genres: (venue.musicGenres ?? []).filter((g) => typeof g === 'string').map((g) => g.toLowerCase()),
    creator: isCreatorVenue(venue),
    imgKeys,
    coords,
  };
}

/**
 * Builds the first deck immediately (buildDeck + placeAds). Uses the 0c order instead when
 * init.fallback or ctx.config.enabled === false (no onEngineError for the latter); see BRIEF 4.6.
 */
export function createDeckSession(init: SessionInit): DeckSession {
  const engineBuild = init.engine?.buildDeck ?? realEngine.buildDeck;
  const engineRerank = init.engine?.rerankTail ?? realEngine.rerankTail;

  let inputs: SessionInputs = {
    ctx: init.ctx,
    pool: init.pool,
    catalog: init.catalog,
    ads: init.ads,
  };
  let catalogById = new Map<string, VenueWithId>();
  const indexCatalog = () => {
    catalogById = new Map(inputs.catalog.map((v) => [v.id, v]));
  };
  indexCatalog();

  let fallback = init.fallback;
  let reported = false;
  let state: DeckState | null = null;
  let items: DeckItem[] = [];
  let cursor = 0;
  let dirty: 'none' | 'ads' | 'full' = 'none';
  let cards = new Map<string, ScoredCard>();
  let top: TopCard | null = null;
  let outerPaused = false;
  let log: SwipeLog[] = [];

  // This session's own swipe-record changes (venueId → entry, null = deleted), laid over
  // whatever history the hook passes, so a stale ctx can never resurrect a judged venue.
  const own = new Map<string, HistoryEntry | null>();
  let historyMemo: { base: SwipeHistory; version: number; value: SwipeHistory } | null = null;
  let ownVersion = 0;

  const effectiveHistory = (): SwipeHistory => {
    const base = inputs.ctx.history;
    if (own.size === 0) return base;
    if (historyMemo && historyMemo.base === base && historyMemo.version === ownVersion) {
      return historyMemo.value;
    }
    const byId = { ...base.byId };
    for (const [id, entry] of own) {
      if (entry) byId[id] = entry;
      else delete byId[id];
    }
    const value = historyFrom(Object.values(byId), base.fetchedAt);
    historyMemo = { base, version: ownVersion, value };
    return value;
  };

  const venueById = (id: string) => catalogById.get(id);
  const rankCtx = (): RankContext => ({ ...inputs.ctx, history: effectiveHistory(), venueById });

  const fail = (error: unknown) => {
    fallback = true;
    if (reported) return;
    reported = true;
    try {
      init.onEngineError?.(error);
    } catch {
      // A failing reporter must not take the deck down with it.
    }
  };

  /** Runs an engine call; on a throw switches to the fallback order and returns `otherwise`. */
  function guard<T>(fn: () => T, otherwise: T): T {
    try {
      return fn();
    } catch (error) {
      fail(error);
      return otherwise;
    }
  }

  const useFallback = () => fallback || inputs.ctx.config.enabled === false;

  /** Engine state, created lazily so a session that starts in fallback never calls the engine. */
  const engineState = (): DeckState | null => {
    if (useFallback()) return null;
    if (!state) state = guard(() => realEngine.createSession(rankCtx()), null);
    return state;
  };

  const basicsOf = (venue: VenueWithId): Basics => {
    try {
      const f = featuresOf(venue);
      return {
        placeId: f.placeId,
        cats: f.cats,
        genres: f.genres,
        creator: f.creator,
        imgKeys: f.imgKeys,
        coords: f.coords,
      };
    } catch (error) {
      fail(error);
      return basicFallback(venue);
    }
  };

  const isJudged = (venue: VenueWithId, history: SwipeHistory): boolean => {
    const { ctx } = inputs;
    // Squad pools ignore personal history (BRIEF 4.11); this session's swipes are in the prefix.
    if (ctx.mode === 'squad') {
      const seen = ctx.squad?.seenVenueIds;
      if (seen) return seen.includes(venue.id);
      return (ctx.squad?.likes[venue.id] ?? []).includes(ctx.uid);
    }
    return lookupHistory(history, venue.id, venue.placeId || null) !== null;
  };

  /** 0c order: pool minus judged minus the prefix, plain items, no chips, no returns. */
  const fallbackTail = (prefix: readonly DeckItem[]): DeckItem[] => {
    const history = effectiveHistory();
    const taken = new Set(prefix.map((item) => item.id));
    const candidates = inputs.pool.filter((venue) => {
      if (taken.has(venue.id) || isJudged(venue, history)) return false;
      taken.add(venue.id);
      return true;
    });
    return orderDeckVenues(candidates, inputs.ctx.centres[0] ?? null).map((venue) => ({
      kind: 'venue' as const,
      id: venue.id,
      venue,
    }));
  };

  const keepCards = (prefix: readonly DeckItem[], fresh: readonly ScoredCard[]) => {
    const next = new Map<string, ScoredCard>();
    for (const item of prefix) {
      const card = cards.get(item.id);
      if (card) next.set(item.id, card);
    }
    for (const card of fresh) next.set(card.venue.id, card);
    cards = next;
  };

  const rebuild = (prefix: readonly DeckItem[]): DeckItem[] => {
    let tail: DeckItem[] | null = null;
    const st = engineState();
    if (st) {
      const ctx = rankCtx();
      const result = guard(() => {
        if (prefix.length === 0) return engineBuild(inputs.pool, st, ctx);
        const candidates: DeckItem[] = inputs.pool.map((venue) => ({
          kind: 'venue',
          id: venue.id,
          venue,
        }));
        return engineRerank([...prefix, ...candidates], lockedVenueCount(items, cursor), st, ctx);
      }, null);
      if (result) {
        tail = result.tail;
        keepCards(prefix, result.cards);
      }
    }
    if (!tail) {
      tail = fallbackTail(prefix);
      keepCards(prefix, []);
    }
    return placeAds(prefix, tail, inputs.ads.enabled, inputs.ads.gap);
  };

  // ── Dwell clock ───────────────────────────────────────────────────────────

  const tick = (now: number) => {
    if (!top || top.runSince === null) return;
    top.signals.dwellMs = Math.min(DWELL_CAP_MS, top.signals.dwellMs + Math.max(0, now - top.runSince));
    top.runSince = now;
  };

  const startTop = (now: number) => {
    const item = items[cursor];
    if (!item || item.kind !== 'venue') {
      top = null;
      return;
    }
    top = {
      itemId: item.id,
      venue: item.venue,
      signals: emptySignals(item.venue.id),
      runSince: outerPaused ? null : now,
      sheetSince: null,
    };
  };

  /** Stops the clock (closing an open sheet) and returns the card's final signals. */
  const finishTop = (now: number): CardSignals | null => {
    if (!top) return null;
    tick(now);
    if (top.sheetSince !== null) {
      top.signals.detailMaxMs = Math.max(top.signals.detailMaxMs, Math.max(0, now - top.sheetSince));
    }
    const signals = { ...top.signals };
    top = null;
    return signals;
  };

  // ── First deck ────────────────────────────────────────────────────────────

  items = rebuild([]);

  const nearestKm = (coords: LatLng | null): number | null => {
    if (!coords || inputs.ctx.centres.length === 0) return null;
    return Math.min(...inputs.ctx.centres.map((c) => haversineKm(c, coords)));
  };

  return {
    key: init.key,
    items: () => items,
    cursor: () => cursor,
    exhausted: () => cursor >= items.length,
    venueById,

    onSwiped(item, direction, index, now): SwipeOutcome {
      const valid = index === cursor && items[index]?.id === item.id;
      if (item.kind === 'ad') {
        if (valid) {
          cursor = index + 1;
          finishTop(now);
          startTop(now);
        }
        return {
          kind: valid ? 'ad' : 'stale',
          item,
          index,
          direction,
          venue: null,
          tasteInput: null,
          write: null,
          prior: null,
          returnReason: null,
        };
      }

      const { venue } = item;
      const { ctx } = inputs;
      const squad = ctx.mode === 'squad';
      const signals = (valid && top?.itemId === item.id ? finishTop(now) : null) ?? emptySignals(venue.id);
      const basics = basicsOf(venue);
      const returnReason = item.returnReason ?? null;

      let write: SwipeWrite | null = null;
      let prior: HistoryEntry | null = null;
      if (!squad) {
        const history = effectiveHistory();
        prior = history.byId[venue.id] ?? null;
        write = buildSwipeWrite(lookupHistory(history, venue.id, basics.placeId), {
          venueId: venue.id,
          placeId: basics.placeId,
          direction,
          now,
          creator: basics.creator,
          cats: basics.cats,
          genres: basics.genres,
          imgKeys: basics.imgKeys,
          learning: ctx.taste.learning,
          sharesLikes: ctx.sharesLikes,
          friendLikesNow: ctx.friendLikers[venue.id]?.length ?? 0,
          returnReason,
        });
        own.set(venue.id, applyWriteToHistory(history, venue.id, write, prior).byId[venue.id] ?? null);
        ownVersion += 1;
      }

      const outcome: SwipeOutcome = {
        kind: valid ? 'venue' : 'stale',
        item,
        index,
        direction,
        venue,
        tasteInput: {
          venue,
          direction,
          signals,
          now,
          squad,
          favoriteCategories: ctx.favoriteCategories,
          km: nearestKm(basics.coords),
        },
        write,
        prior,
        returnReason,
      };
      if (!valid) return outcome;

      cursor = index + 1;
      const entry: SwipeLog = {
        index,
        venueId: venue.id,
        direction,
        prior,
        wrote: write !== null,
        anchorBefore: state?.anchor ?? null,
        anchorSet: null,
      };
      const st = engineState();
      if (st) {
        let next = guard(
          () => realEngine.recordVerdict(st, { venueId: venue.id, cats: basics.cats, direction, at: now }),
          st
        );
        if (direction === 'right' && basics.coords) {
          const anchor: NextStopAnchor = {
            venueId: venue.id,
            cats: basics.cats,
            coords: basics.coords,
            at: now,
            source: squad ? 'squad-own-like' : 'solo-like',
          };
          const withAnchor = guard(() => realEngine.setAnchor(next, anchor), next);
          if (withAnchor.anchor !== next.anchor) entry.anchorSet = withAnchor.anchor;
          next = withAnchor;
        }
        state = next;
      }
      log.push(entry);
      dirty = 'full';
      startTop(now);
      return outcome;
    },

    cardOnTop(now) {
      if (top && items[cursor]?.id === top.itemId) {
        // Same card still on top (e.g. after a flush): keep its signals, just make sure it runs.
        if (top.runSince === null && !outerPaused && top.sheetSince === null) top.runSince = now;
        return;
      }
      startTop(now);
    },

    pauseDwell(now) {
      if (outerPaused) return;
      tick(now);
      outerPaused = true;
      if (top) top.runSince = null;
    },

    resumeDwell(now) {
      if (!outerPaused) return;
      outerPaused = false;
      if (top && top.sheetSince === null) top.runSince = now;
    },

    noteSignal(signal: SessionSignal, now): TasteSignal | null {
      const item = items[cursor];
      if (!top || !item || item.kind !== 'venue' || item.id !== top.itemId) return null;
      const s = top.signals;
      switch (signal.kind) {
        case 'detailOpen':
          if (top.sheetSince !== null) return null;
          tick(now);
          top.runSince = null;
          top.sheetSince = now;
          s.detailOpens += 1;
          return null;
        case 'detailClose':
          if (top.sheetSince === null) return null;
          s.detailMaxMs = Math.max(s.detailMaxMs, Math.max(0, now - top.sheetSince));
          top.sheetSince = null;
          if (!outerPaused) top.runSince = now;
          return null;
        case 'photoTap':
          if (signal.itemId === top.itemId) s.photoTaps += 1;
          return null;
        case 'gesture':
          if (signal.signal.itemId !== top.itemId) return null;
          if (signal.signal.kind === 'hesitation') s.hesitation = true;
          else s.caught = true;
          return null;
        case 'link': {
          tick(now);
          // Links only: taste.applySwipe subtracts min(1, LINK_WEIGHT * linkTaps), so links take the cap first.
          const capUsed = Math.min(1, LINK_WEIGHT * s.linkTaps);
          s.linkTaps += 1;
          return {
            kind: 'link',
            venue: top.venue,
            linkKind: signal.linkKind,
            capUsed,
            squad: inputs.ctx.mode === 'squad',
            favoriteCategories: inputs.ctx.favoriteCategories,
          };
        }
        default:
          return null;
      }
    },

    setInputs(patch) {
      const adsOnly = Object.keys(patch).every((k) => k === 'ads');
      inputs = { ...inputs, ...patch };
      if (patch.catalog) indexCatalog();
      if (adsOnly) {
        if (dirty === 'none') dirty = 'ads';
      } else {
        dirty = 'full';
      }
    },

    setAnchor(anchor) {
      const st = engineState();
      if (st) state = guard(() => realEngine.setAnchor(st, anchor), st);
      dirty = 'full';
    },

    markDirty() {
      dirty = 'full';
    },

    isDirty: () => dirty !== 'none',

    flush(_now) {
      if (dirty === 'none') return items;
      const prefix = items.slice(0, cursor + LOCK_AHEAD);
      if (dirty === 'ads') {
        items = placeAds(prefix, items.slice(prefix.length), inputs.ads.enabled, inputs.ads.gap);
      } else {
        items = rebuild(prefix);
      }
      dirty = 'none';
      // The top card is in the prefix, so its object and its dwell clock carry over.
      return items;
    },

    rewind(targetIndex, now): RewindOutcome | null {
      if (!Number.isInteger(targetIndex) || targetIndex < 0 || targetIndex >= cursor) return null;
      const item = items[targetIndex];
      if (!item) return null;
      const at = log.findIndex((entry) => entry.index === targetIndex);
      const entry = at >= 0 ? log[at] : null;
      log = log.filter((e) => e.index < targetIndex);

      if (entry?.venueId) {
        const venueId = entry.venueId;
        if (entry.wrote) {
          own.set(venueId, entry.prior);
          ownVersion += 1;
        }
        const st = engineState();
        if (st) {
          let next = guard(() => realEngine.forgetVerdict(st, venueId), st);
          // Only undo the anchor this swipe set; a newer match or itinerary anchor stays.
          const set = entry.anchorSet;
          const a = next.anchor;
          if (set && a && a.venueId === set.venueId && a.at === set.at && a.source === set.source) {
            next = { ...next, anchor: entry.anchorBefore };
          }
          state = next;
        }
      }

      finishTop(now);
      cursor = targetIndex;
      startTop(now);
      dirty = 'full';
      return {
        index: targetIndex,
        item,
        venue: item.kind === 'venue' ? item.venue : null,
        direction: entry?.direction ?? null,
        prior: inputs.ctx.mode === 'squad' ? null : (entry?.prior ?? null),
        mode: inputs.ctx.mode,
      };
    },

    debug() {
      const current = items[cursor];
      const next: ScoredCard[] = [];
      for (let i = cursor + 1; i < items.length && next.length < 5; i += 1) {
        const card = cards.get(items[i].id);
        if (card) next.push(card);
      }
      return {
        top: current ? (cards.get(current.id) ?? null) : null,
        next,
        fallback: useFallback(),
      };
    },
  };
}
