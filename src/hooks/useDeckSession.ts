// React wrapper around deck/session.ts (plan 1b/1c). Owner: I (INTEGRATOR).
// Owns Date.now(), the setTimeout(0) flush after onSwiped, and the AppState,
// focus and sheet listeners that pause/resume dwell.

import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { adsSupported } from '../ads/adsModule';
import { SWIPES_BETWEEN_ADS } from '../ads/injectAds';
import { useAuth } from '../context/AuthContext';
import { useSquad } from '../context/SquadContext';
import { useFriends } from '../context/FriendsContext';
import { useAreaSelection } from '../context/AreaSelectionContext';
import { useConsumerSubscription } from './useConsumerSubscription';
import { useFreshLocation } from './useFreshLocation';
import { fetchReachVenues, loadReach } from '../services/venueService';
import { fetchSwipeHistory } from '../services/swipeService';
import { ensureDeckDistricts, fetchSquadSeen, onOffDeckSwipe } from '../services/squadService';
import { itineraryKeyFor, listenToItinerary, onStopAdded } from '../services/itineraryService';
import { getPopularity, loadPopularity } from '../services/popularityService';
import { useDeckConfig } from '../services/deckConfigService';
import { tasteStore, useTaste } from '../services/tasteStore';
import { Sentry } from '../services/sentry';
import { applyProFilters } from '../utils/venueFilters';
import { haversineKm } from '../utils/geo';
import { createDeckSession } from '../deck/session';
import { effectiveVibe } from '../deck/engine';
import { emptyTaste } from '../deck/taste';
import { featuresOf } from '../deck/features';
import { nightKeyOf } from '../deck/time';
import { toMs } from '../deck/records';
import type { DeckItem, SwipeDirection, VenueFilters, VenueWithId } from '../types';
import type {
  DeckSession,
  GestureSignal,
  LinkKind,
  LocationFix,
  NextStopAnchor,
  RankContextInput,
  Reach,
  ReachBanner,
  RewindOutcome,
  SessionDebug,
  SwipeHistory,
  SwipeOutcome,
  VibeMode,
} from '../deck/types';

export interface UseDeckSessionOptions {
  filters: VenueFilters;
  /** Swipe tab focused. */
  focused: boolean;
  /** An overlay covers the top card: dwell pauses (focused still drives location). */
  paused?: boolean;
}

export interface DeckSessionView {
  /** Pass as <SwipeDeck key>. Changes only on a rebuild. */
  deckKey: string;
  items: readonly DeckItem[];
  loading: boolean;
  /** A build failed (network); refresh() retries. */
  error: string | null;
  exhausted: boolean;
  banner: ReachBanner | null;
  /** The vibe that ranks right now (null = Balanced). */
  vibe: VibeMode | null;
  /** "Use my location" on the location-off banner. */
  requestLocation: () => void;
  /** Returns what the session recorded (null without a session); the caller does the writes. */
  onSwiped: (item: DeckItem, direction: SwipeDirection, index: number) => SwipeOutcome | null;
  onGestureSignal: (signal: GestureSignal) => void;
  onMediaTap: (itemId: string) => void;
  onLinkTap: (kind: LinkKind) => void;
  openDetails: (venue: VenueWithId) => void;
  closeDetails: () => void;
  /** Pass SwipeDeck.rewind()'s result; null is ignored. The caller writes `prior` back. */
  rewind: (targetIndex: number | null) => RewindOutcome | null;
  /** Rebuild with a new key, refetching swipe history. */
  refresh: () => void;
  venueById: (id: string) => VenueWithId | undefined;
  /** A squad match first seen live this session: anchor next stops on it. */
  anchorMatch: (venueId: string) => void;
  debug: () => SessionDebug | null;
  /** Duration of the last flush (dev overlay). */
  flushMs: () => number | null;
}

const EMPTY: readonly DeckItem[] = [];
const MOVE_RERANK_KM = 0.25;
const MOVE_REFETCH_KM = 3;
const LOAD_ERROR = 'Could not load venues. Check your connection and try again.';
const RETURNS_KEY = (uid: string) => `barhop.deck.returnsTonight.v1.${uid}`;

// Error containment (BRIEF 4.6): the first engine or taste throw switches every deck to the
// 0c order for the rest of the app session, reported once with no venue or taste payload.
let engineFailed = false;
let engineReported = false;
function reportEngineError(error: unknown): void {
  engineFailed = true;
  if (engineReported) return;
  engineReported = true;
  Sentry.captureException(error);
}

/** What one build fetched; re-ranks and refetches update it in place. */
interface World {
  reach: Reach;
  catalog: VenueWithId[];
  history: SwipeHistory;
  seen: string[] | null;
  /** The fix the reach was computed from (movement is measured against it). */
  fixUsed: LocationFix | null;
  squadDistrictsKey: string;
}

export function useDeckSession({ filters, focused, paused = false }: UseDeckSessionOptions): DeckSessionView {
  const { user, profile } = useAuth();
  const { squad, squadId, isInSquad, restoring } = useSquad();
  const { likersByVenue } = useFriends();
  const { isPro, canTuneDeck, showAds } = useConsumerSubscription();
  const { selectedDistrictIds, hasManualAreas } = useAreaSelection();
  const taste = useTaste();
  const config = useDeckConfig();
  const location = useFreshLocation(focused);

  const [session, setSession] = useState<DeckSession | null>(null);
  const [banner, setBanner] = useState<ReachBanner | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [nightKey, setNightKey] = useState(() => nightKeyOf(Date.now()));
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  const [, rerender] = useReducer((n: number) => n + 1, 0);

  const sessionRef = useRef<DeckSession | null>(null);
  const worldRef = useRef<World | null>(null);
  const flushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushMsRef = useRef<number | null>(null);
  const forceHistoryRef = useRef(false);
  const returnsRef = useRef<{ uid: string | null; nightKey: string; ids: string[] }>({
    uid: null,
    nightKey: '',
    ids: [],
  });
  const lastStopRef = useRef<{ venueId: string; at: number } | null>(null);
  const appliedStopRef = useRef('');

  const uid = user?.uid ?? null;
  const mode: 'solo' | 'squad' = isInSquad && squadId ? 'squad' : 'solo';
  const sharesLikes = profile?.socialDiscoveryEnabled === true;
  const squadDistrictIds = squad?.deckDistrictIds ?? [];
  const squadDistrictsKey = [...squadDistrictIds].sort().join(',');
  const proAreaIds = mode === 'solo' && isPro && hasManualAreas ? selectedDistrictIds : [];
  const vibe = effectiveVibe(taste.doc, Date.now(), canTuneDeck, config);

  // Everything a build or re-rank reads, current as of the last render.
  const live = {
    uid,
    mode,
    squad,
    squadId,
    squadDistrictIds,
    proAreaIds,
    isPro,
    canTuneDeck,
    sharesLikes,
    likersByVenue,
    config,
    filters,
    favoriteCategories: profile?.favoriteCategories ?? [],
    storedLocation: profile?.location ?? null,
    location,
  };
  const liveRef = useRef(live);
  liveRef.current = live;
  const showAdsRef = useRef(showAds);
  showAdsRef.current = showAds;

  const ctxFor = useCallback((w: World, now: number): RankContextInput => {
    const l = liveRef.current;
    // Read straight from the store: a replay or swipe may have committed since the last render.
    const doc = tasteStore.get().doc ?? emptyTaste(now);
    const r = returnsRef.current;
    return {
      now,
      uid: l.uid ?? '',
      mode: l.mode,
      squad:
        l.mode === 'squad' && l.squad && l.squadId
          ? {
              squadId: l.squadId,
              memberCount: l.squad.members.length,
              likes: l.squad.likes ?? {},
              seenVenueIds: w.seen,
            }
          : null,
      centres: w.reach.centres,
      ownFix: w.reach.ownFix,
      taste: doc,
      favoriteCategories: l.favoriteCategories,
      history: w.history,
      friendLikers: l.sharesLikes ? l.likersByVenue : {},
      sharesLikes: l.sharesLikes,
      popularity: getPopularity(),
      // enabled:false is the 0c order with no further reports.
      config: engineFailed ? { ...l.config, enabled: false } : l.config,
      vibe: effectiveVibe(doc, now, l.canTuneDeck, l.config),
      returnsTonight: r.nightKey === nightKeyOf(now) ? r.ids : [],
    };
  }, []);

  // Distance filter only from the user's own fix (never a squad or district centre).
  const poolOf = useCallback((catalog: VenueWithId[], reach: Reach, now: number) => {
    const origin = reach.ownFix ? reach.centres[0] : null;
    return applyProFilters(
      catalog,
      liveRef.current.filters,
      origin ? { latitude: origin.latitude, longitude: origin.longitude, updatedAt: new Date(now) } : null
    );
  }, []);

  const loadWorld = useCallback(async (now: number) => {
    const l = liveRef.current;
    const reach = await loadReach({
      mode: l.mode,
      now,
      fix: l.location.fix,
      storedLocation: l.storedLocation,
      permission: l.location.permission === 'granted',
      isPro: l.isPro,
      proAreaIds: l.proAreaIds,
      squadDistrictIds: l.squadDistrictIds,
    });
    return { reach, catalog: await fetchReachVenues(reach) };
  }, []);

  const scheduleFlush = useCallback(() => {
    if (flushTimer.current) return;
    flushTimer.current = setTimeout(() => {
      flushTimer.current = null;
      const s = sessionRef.current;
      if (!s || !s.isDirty()) return;
      const now = Date.now();
      const before = s.items();
      const wasExhausted = s.exhausted();
      const t0 = performance.now();
      try {
        s.flush(now);
      } catch (e) {
        reportEngineError(e); // the session guards the engine; this is a last-ditch net
        return;
      }
      flushMsRef.current = performance.now() - t0;
      if (wasExhausted && !s.exhausted()) s.cardOnTop(now);
      if (s.items() !== before) rerender();
    }, 0);
  }, []);

  useEffect(
    () => () => {
      if (flushTimer.current) clearTimeout(flushTimer.current);
    },
    []
  );

  /** A taste-side throw: report, and put the current deck on the 0c order too. */
  const contain = useCallback(
    (e: unknown) => {
      reportEngineError(e);
      const s = sessionRef.current;
      const w = worldRef.current;
      if (s && w) {
        s.setInputs({ ctx: ctxFor(w, Date.now()) });
        scheduleFlush();
      }
    },
    [ctxFor, scheduleFlush]
  );

  // Last itinerary stop added tonight → 'itinerary' anchor (coords from the catalog, never stop.coords).
  const applyItineraryAnchor = useCallback(() => {
    const s = sessionRef.current;
    const stop = lastStopRef.current;
    if (!s || !stop) return;
    const key = `${s.key}|${stop.venueId}|${stop.at}`;
    if (appliedStopRef.current === key) return;
    const venue = s.venueById(stop.venueId);
    if (!venue) return;
    let f;
    try {
      f = featuresOf(venue);
    } catch (e) {
      reportEngineError(e);
      return;
    }
    if (!f.coords) return;
    appliedStopRef.current = key;
    s.setAnchor({ venueId: venue.id, cats: f.cats, coords: f.coords, at: stop.at, source: 'itinerary' });
    scheduleFlush();
  }, [scheduleFlush]);

  // ── Rebuild (new key) ─────────────────────────────────────────────────────
  const granted = location.permission === 'granted';
  const rebuildKey = [
    uid,
    mode === 'squad' ? squadId : 'solo',
    JSON.stringify(filters),
    [...proAreaIds].sort().join(','),
    refreshNonce,
    nightKey,
    granted,
  ].join('|');
  // Only a solo deck on the user's own position waits (up to 10 s) for a fresh fix.
  const fixMatters = mode === 'solo' && proAreaIds.length === 0;
  const ready =
    !!uid && taste.ready && !(fixMatters && location.waiting) && !restoring && (mode === 'solo' || !!squad);
  const seqRef = useRef(0);
  const builtKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!ready || builtKeyRef.current === rebuildKey) return;
    builtKeyRef.current = rebuildKey;
    const seq = ++seqRef.current;
    const force = forceHistoryRef.current;
    forceHistoryRef.current = false;
    sessionRef.current = null;
    worldRef.current = null;
    setSession(null);
    setError(null);
    setBanner(null);

    void (async () => {
      const l = liveRef.current;
      const now = Date.now();
      const userId = l.uid!;
      try {
        const [{ reach, catalog }, history, seen] = await Promise.all([
          loadWorld(now),
          fetchSwipeHistory(userId, { force }),
          l.mode === 'squad' && l.squadId ? fetchSquadSeen(userId, l.squadId) : Promise.resolve(null),
          loadPopularity(),
          loadReturns(returnsRef, userId),
        ]);
        if (seq !== seqRef.current) return;

        if (tasteStore.get().needsReplay) {
          const byKey = new Map<string, VenueWithId>();
          for (const v of catalog) {
            byKey.set(v.id, v);
            if (v.placeId) byKey.set(v.placeId, v);
          }
          try {
            tasteStore.replay(history, (key) => byKey.get(key), l.favoriteCategories);
          } catch (e) {
            reportEngineError(e);
          }
        }

        const world: World = {
          reach,
          catalog,
          history,
          seen,
          fixUsed: l.location.fix,
          squadDistrictsKey: [...l.squadDistrictIds].sort().join(','),
        };
        const init = (fallback: boolean) =>
          createDeckSession({
            key: String(seq),
            now,
            fallback,
            onEngineError: reportEngineError,
            ctx: ctxFor(world, now),
            pool: poolOf(catalog, reach, now),
            catalog,
            ads: { enabled: adsSupported && showAdsRef.current, gap: SWIPES_BETWEEN_ADS },
          });
        let s: DeckSession;
        try {
          s = init(engineFailed);
        } catch (e) {
          reportEngineError(e);
          s = init(true);
        }
        worldRef.current = world;
        sessionRef.current = s;
        setSession(s);
        setBanner(reach.banner);
        applyItineraryAnchor();

        // Contribute this member's districts to the shared squad deck (backfills old squads and
        // picks up a member who moved). Fire-and-forget after the deck exists.
        if (l.mode === 'squad' && l.squadId) {
          void ensureDeckDistricts(l.squadId, l.squadDistrictIds, l.storedLocation);
        }
      } catch (e) {
        console.warn('[useDeckSession] failed to load venues:', e);
        if (seq === seqRef.current) setError(LOAD_ERROR);
      }
    })();
  }, [ready, rebuildKey, loadWorld, ctxFor, poolOf, applyItineraryAnchor]);

  // ── Fetch then re-rank (a 3 km move, squad districts changing, a new fix) ──
  const refetch = useCallback(async () => {
    const seq = seqRef.current;
    const now = Date.now();
    try {
      const { reach, catalog } = await loadWorld(now);
      const s = sessionRef.current;
      const w = worldRef.current;
      if (seq !== seqRef.current || !s || !w) return;
      // Keep venues the old catalog knew, so venueById still finds cards already shown.
      const ids = new Set(catalog.map((v) => v.id));
      const merged = [...catalog, ...w.catalog.filter((v) => !ids.has(v.id))];
      w.reach = reach;
      w.catalog = merged;
      w.fixUsed = liveRef.current.location.fix;
      w.squadDistrictsKey = [...liveRef.current.squadDistrictIds].sort().join(',');
      s.setInputs({ pool: poolOf(catalog, reach, now), catalog: merged, ctx: ctxFor(w, now) });
      setBanner(reach.banner);
      scheduleFlush();
    } catch (e) {
      console.warn('[useDeckSession] refetch failed, keeping the current deck:', e);
    }
  }, [loadWorld, poolOf, ctxFor, scheduleFlush]);

  // ── Re-rank (same key) ────────────────────────────────────────────────────
  const membersKey = squad?.members.join(',') ?? '';
  const likesKey = JSON.stringify(squad?.likes ?? {});
  useEffect(() => {
    const s = sessionRef.current;
    const w = worldRef.current;
    if (!s || !w) return;
    s.setInputs({ ctx: ctxFor(w, Date.now()) });
    scheduleFlush();
  }, [taste.doc, likersByVenue, membersKey, likesKey, vibe, config, sharesLikes, ctxFor, scheduleFlush]);

  // showAds: re-place tail ads only.
  const adsEnabled = adsSupported && showAds;
  useEffect(() => {
    const s = sessionRef.current;
    if (!s) return;
    s.setInputs({ ads: { enabled: adsEnabled, gap: SWIPES_BETWEEN_ADS } });
    scheduleFlush();
  }, [adsEnabled, scheduleFlush]);

  // Movement (solo on the user's own position only; profile.location from elsewhere is ignored).
  useEffect(() => {
    const s = sessionRef.current;
    const w = worldRef.current;
    const fix = location.fix;
    if (!s || !w || !fix || mode !== 'solo' || proAreaIds.length > 0) return;
    const km = w.fixUsed ? haversineKm(w.fixUsed, fix) : Infinity;
    // Stale banner: refetch only on a different fix, or a session landing on the same stale fix loops.
    if (km >= MOVE_REFETCH_KM || (w.reach.banner?.kind === 'stale-location' && fix !== w.fixUsed)) {
      w.fixUsed = fix; // one refetch per move
      void refetch();
    } else if (km >= MOVE_RERANK_KM && w.reach.ownFix) {
      w.fixUsed = fix;
      w.reach = {
        ...w.reach,
        centres: [{ latitude: fix.latitude, longitude: fix.longitude, kind: 'fix', districtId: null }],
      };
      s.setInputs({ ctx: ctxFor(w, Date.now()) });
      scheduleFlush();
    }
    // session: re-check a fix that landed while a build was in flight.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.fix, session]);

  // Squad districts changed (a member joined or moved): fetch, then re-rank.
  useEffect(() => {
    const w = worldRef.current;
    if (mode !== 'squad' || !sessionRef.current || !w || w.squadDistrictsKey === squadDistrictsKey) return;
    void refetch();
  }, [mode, squadDistrictsKey, refetch, session]);

  // ── Listeners ─────────────────────────────────────────────────────────────
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      setAppActive(next === 'active');
      // Returning on a new night key rebuilds (it is part of rebuildKey).
      if (next === 'active') setNightKey(nightKeyOf(Date.now()));
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    session?.cardOnTop(Date.now());
  }, [session]);

  useEffect(() => {
    if (!session) return;
    const now = Date.now();
    if (focused && appActive && !paused) session.resumeDwell(now);
    else session.pauseDwell(now);
  }, [session, focused, appActive, paused]);

  useEffect(() => {
    if (!uid) return;
    return listenToItinerary(itineraryKeyFor(uid, mode === 'squad' ? squadId : null), (itinerary) => {
      const tonight = nightKeyOf(Date.now());
      let last: { venueId: string; at: number } | null = null;
      for (const stop of itinerary?.stops ?? []) {
        const at = toMs(stop.addedAt);
        if (at !== null && nightKeyOf(at) === tonight && (!last || at >= last.at)) {
          last = { venueId: stop.venueId, at };
        }
      }
      lastStopRef.current = last;
      applyItineraryAnchor();
    });
  }, [uid, mode, squadId, applyItineraryAnchor]);

  // Swiped on from chat: rebuild, or a card already dealt could be swiped (and counted) twice.
  useEffect(
    () =>
      onOffDeckSwipe(({ squadId: swipedIn }) => {
        if (swipedIn === liveRef.current.squadId) setRefreshNonce((n) => n + 1);
      }),
    []
  );

  // Itinerary adds feed taste (squad adds give an empty delta); no deck rewind undoes them.
  useEffect(
    () =>
      onStopAdded((e) => {
        if (e.userId !== liveRef.current.uid) return;
        try {
          tasteStore.applySignal(
            {
              kind: 'itinerary',
              venue: e.venue,
              squad: e.type === 'squad',
              favoriteCategories: liveRef.current.favoriteCategories,
            },
            e.at
          );
        } catch (err) {
          contain(err);
        }
      }),
    [contain]
  );

  // ── Callbacks (bound to their session, so an old deck's in-flight swipe records against it) ──
  const onSwiped = useCallback(
    (item: DeckItem, direction: SwipeDirection, index: number): SwipeOutcome | null => {
      if (!session) return null;
      const now = Date.now();
      let outcome: SwipeOutcome;
      try {
        outcome = session.onSwiped(item, direction, index, now);
      } catch (e) {
        reportEngineError(e);
        return null;
      }
      if (outcome.venue) {
        if (outcome.returnReason != null) addReturn(returnsRef, outcome.venue.id, now);
        if (outcome.tasteInput) {
          try {
            tasteStore.applySwipe(outcome.tasteInput);
          } catch (e) {
            contain(e);
          }
        }
        scheduleFlush(); // never inside onSwiped itself
      }
      rerender();
      return outcome;
    },
    [session, contain, scheduleFlush]
  );

  const rewind = useCallback(
    (targetIndex: number | null): RewindOutcome | null => {
      if (targetIndex == null || !session) return null;
      const outcome = session.rewind(targetIndex, Date.now());
      if (outcome?.venue) {
        try {
          tasteStore.undo(outcome.venue.id);
        } catch (e) {
          contain(e);
        }
      }
      scheduleFlush();
      rerender();
      return outcome;
    },
    [session, contain, scheduleFlush]
  );

  const onLinkTap = useCallback(
    (linkKind: LinkKind) => {
      const now = Date.now();
      const signal = session?.noteSignal({ kind: 'link', linkKind }, now);
      if (!signal) return;
      try {
        tasteStore.applySignal(signal, now);
      } catch (e) {
        contain(e);
      }
    },
    [session, contain]
  );

  const venueById = useCallback((id: string) => sessionRef.current?.venueById(id), []);

  const anchorMatch = useCallback(
    (venueId: string) => {
      const s = sessionRef.current;
      const venue = s?.venueById(venueId);
      if (!s || !venue) return;
      try {
        const f = featuresOf(venue);
        if (!f.coords) return;
        const anchor: NextStopAnchor = {
          venueId,
          cats: f.cats,
          coords: f.coords,
          at: Date.now(),
          source: 'squad-match',
        };
        s.setAnchor(anchor);
        scheduleFlush();
      } catch (e) {
        reportEngineError(e);
      }
    },
    [scheduleFlush]
  );

  return {
    deckKey: session?.key ?? 'none',
    items: session?.items() ?? EMPTY,
    loading: !session && !error,
    error,
    exhausted: session?.exhausted() ?? false,
    banner,
    vibe,
    requestLocation: location.requestPermission,
    onSwiped,
    onGestureSignal: (signal) => {
      session?.noteSignal({ kind: 'gesture', signal }, Date.now());
    },
    onMediaTap: (itemId) => {
      session?.noteSignal({ kind: 'photoTap', itemId }, Date.now());
    },
    onLinkTap,
    openDetails: () => {
      session?.noteSignal({ kind: 'detailOpen' }, Date.now());
    },
    closeDetails: () => {
      session?.noteSignal({ kind: 'detailClose' }, Date.now());
    },
    rewind,
    refresh: () => {
      forceHistoryRef.current = true;
      setRefreshNonce((n) => n + 1);
    },
    venueById,
    anchorMatch,
    debug: () => sessionRef.current?.debug() ?? null,
    flushMs: () => flushMsRef.current,
  };
}

type ReturnsRef = { current: { uid: string | null; nightKey: string; ids: string[] } };

/** returnsTonight for uid, read once per uid. */
async function loadReturns(ref: ReturnsRef, uid: string): Promise<void> {
  if (ref.current.uid === uid) return;
  try {
    const raw = await AsyncStorage.getItem(RETURNS_KEY(uid));
    const parsed = raw ? (JSON.parse(raw) as { nightKey?: unknown; ids?: unknown }) : null;
    ref.current = {
      uid,
      nightKey: typeof parsed?.nightKey === 'string' ? parsed.nightKey : '',
      ids: Array.isArray(parsed?.ids) ? parsed.ids.filter((id): id is string => typeof id === 'string') : [],
    };
  } catch {
    ref.current = { uid, nightKey: '', ids: [] };
  }
}

/** A returning card was swiped: count it for tonight (a rewind keeps it counted). */
function addReturn(ref: ReturnsRef, venueId: string, now: number): void {
  const { uid } = ref.current;
  if (!uid) return;
  const nightKey = nightKeyOf(now);
  const ids = ref.current.nightKey === nightKey ? ref.current.ids : [];
  if (ids.includes(venueId)) return;
  ref.current = { uid, nightKey, ids: [...ids, venueId] };
  AsyncStorage.setItem(RETURNS_KEY(uid), JSON.stringify({ nightKey, ids: ref.current.ids })).catch(
    () => {}
  );
}
