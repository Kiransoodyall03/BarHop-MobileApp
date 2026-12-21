// Taste store: the phone copy (AsyncStorage, debounced 1.5 s) and the owner-only
// Firestore copy users/{uid}/tasteProfile/current (debounced 30 s, flushed on
// background, each flush a runTransaction through records.resolveTaste).
// Owner: C1 (DATA SERVICES). Started from MainTabs with the signed-in uid.
//
// Engine throws from applySwipe/applySignal/undo propagate with the state
// unchanged (the hook contains them). Firestore and AsyncStorage failures are
// caught here and never reach callers.

import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  deleteField,
  doc as docRef,
  getDoc,
  runTransaction,
  Timestamp,
  updateDoc,
} from 'firebase/firestore';
import { db } from '../firebase/config';
import * as taste from '../deck/taste';
import { fromRemoteTaste, resetGate, resolveTaste, toRemoteTaste } from '../deck/records';
import type { VenueWithId } from '../types';
import type {
  RemoteTastePayload,
  ResetGateResult,
  SwipeHistory,
  SwipeInput,
  TasteDelta,
  TasteDoc,
  TasteResolution,
  TasteSignal,
  VibeMode,
} from '../deck/types';

export interface TasteStoreState {
  uid: string | null;
  /** null until loaded, and after sign-out. */
  doc: TasteDoc | null;
  /** Local copy read; with no local copy, the remote read settled too. doc is non-null once ready. */
  ready: boolean;
  /** A permission-denied was seen: Firestore sync is off for this app session. */
  localOnly: boolean;
  /** No remote doc (not-found), no local copy and learning not false: the hook may call replay once. */
  needsReplay: boolean;
}

const EMPTY_STATE: TasteStoreState = {
  uid: null,
  doc: null,
  ready: false,
  localOnly: false,
  needsReplay: false,
};

const LOCAL_KEY = (uid: string) => `barhop.taste.v1.${uid}`;
const LOCAL_DELAY_MS = 1500;
const REMOTE_DELAY_MS = 30_000;

let state: TasteStoreState = EMPTY_STATE;
const listeners = new Set<() => void>();
/** This session's swipe and link deltas per venue, oldest first (undo inverts them). */
const undoStack = new Map<string, TasteDelta[]>();
let localTimer: ReturnType<typeof setTimeout> | null = null;
let remoteTimer: ReturnType<typeof setTimeout> | null = null;
let remoteDirty = false;
/** No local copy and the remote read failed: the first sync adopts the remote, never overwrites it. */
let remoteUnread = false;
/** Bumped on every start(); async work from an older start drops its result. */
let epoch = 0;
let appStateHooked = false;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function get(): TasteStoreState {
  return state;
}

function setState(patch: Partial<TasteStoreState>): void {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

const isPermissionDenied = (error: unknown) =>
  (error as { code?: string } | null)?.code === 'permission-denied';

function goLocalOnly(error: unknown): void {
  console.warn('[tasteStore] Firestore sync off for this session:', (error as { code?: string })?.code);
  remoteDirty = false;
  if (remoteTimer) clearTimeout(remoteTimer);
  remoteTimer = null;
  setState({ localOnly: true });
}

// ── Persistence ──────────────────────────────────────────────────────────────
// Both timers fire a fixed delay after the FIRST change since the last write
// (not a trailing debounce), so steady swiping still persists.

function writeLocal(): Promise<void> {
  if (localTimer) clearTimeout(localTimer);
  localTimer = null;
  const { uid, doc } = state;
  if (!uid || !doc) return Promise.resolve();
  return AsyncStorage.setItem(LOCAL_KEY(uid), JSON.stringify(doc)).catch((error) => {
    console.warn('[tasteStore] local write failed:', error);
  });
}

function scheduleLocal(): void {
  localTimer ??= setTimeout(() => void writeLocal(), LOCAL_DELAY_MS);
}

function scheduleRemote(): void {
  if (state.localOnly) return;
  remoteDirty = true;
  remoteTimer ??= setTimeout(() => void syncRemote(), REMOTE_DELAY_MS);
}

const ts = (ms: number | null) => (ms === null ? null : Timestamp.fromMillis(ms));

/** RemoteTastePayload (ms) → Firestore data: Timestamps for the doc-level times and consentAt. */
function toFirestore(p: RemoteTastePayload): Record<string, unknown> {
  const { lgbtq, expiresAt, ...rest } = p;
  const data: Record<string, unknown> = {
    ...rest,
    updatedAt: Timestamp.fromMillis(p.updatedAt),
    vibeUpdatedAt: ts(p.vibeUpdatedAt),
    resetAt: ts(p.resetAt),
    deletedAt: ts(p.deletedAt),
  };
  if (expiresAt !== undefined) data.expiresAt = Timestamp.fromMillis(expiresAt);
  if (lgbtq) data.lgbtq = { ...lgbtq, consentAt: ts(lgbtq.consentAt) };
  return data;
}

/** One read-resolve-write transaction (BRIEF 4.12). Never rejects. */
async function syncRemote(): Promise<void> {
  if (remoteTimer) clearTimeout(remoteTimer);
  remoteTimer = null;
  const { uid, doc: local, localOnly } = state;
  if (!uid || !local || localOnly) return;
  remoteDirty = false;
  const myEpoch = epoch;
  const ref = docRef(db, 'users', uid, 'tasteProfile', 'current');
  try {
    const { res, remoteAfter } = await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      const remote = snap.exists() ? fromRemoteTaste(snap.data()) : null;
      const r: TasteResolution =
        remoteUnread && remote ? { next: remote, action: 'adopt' } : resolveTaste(local, remote);
      if (r.action === 'write') tx.set(ref, toFirestore(toRemoteTaste(r.next)));
      return { res: r, remoteAfter: r.action === 'write' ? r.next : remote };
    });
    remoteUnread = false;
    if (epoch !== myEpoch || !state.doc) return;
    // A change landed while the transaction ran: resolve it against what Firestore now holds.
    const base = state.doc;
    const r = base === local ? res : resolveTaste(base, remoteAfter);
    if (r.action === 'adopt') {
      undoStack.clear();
      if (state.needsReplay) setState({ needsReplay: false });
    }
    if (JSON.stringify(r.next) !== JSON.stringify(base)) {
      setState({ doc: r.next });
      scheduleLocal();
    }
    if (base !== local && r.action === 'write') scheduleRemote();
  } catch (error) {
    if (epoch !== myEpoch) return;
    if (isPermissionDenied(error)) goLocalOnly(error);
    else {
      // Offline or contention: retried on the next change or background.
      remoteDirty = true;
      console.warn('[tasteStore] remote sync failed:', (error as { code?: string })?.code);
    }
  }
}

/** Commits a new doc and schedules both copies. */
function commit(next: TasteDoc): void {
  setState({ doc: next });
  scheduleLocal();
  scheduleRemote();
}

/** Lifecycle changes (reset, delete, enable) sync now so other devices see them soon. */
function commitLifecycle(next: TasteDoc): Promise<void> {
  undoStack.clear();
  setState({ doc: next, needsReplay: false });
  remoteDirty = true;
  return Promise.all([writeLocal(), syncRemote()]).then(() => undefined);
}

async function load(uid: string, myEpoch: number): Promise<void> {
  let local: TasteDoc | null = null;
  try {
    const raw = await AsyncStorage.getItem(LOCAL_KEY(uid));
    local = raw ? fromRemoteTaste(JSON.parse(raw)) : null;
  } catch {
    // A corrupt local copy reads as none; the remote copy (or an empty doc) replaces it.
  }
  if (epoch !== myEpoch) return;

  if (local) {
    setState({ doc: local, ready: true });
    remoteDirty = true;
    await syncRemote();
    return;
  }

  const ref = docRef(db, 'users', uid, 'tasteProfile', 'current');
  try {
    const snap = await getDoc(ref);
    if (epoch !== myEpoch) return;
    const remote = snap.exists() ? fromRemoteTaste(snap.data()) : null;
    // Replay only when there is no doc at all (not-found), never after an error.
    setState({
      doc: remote ?? taste.emptyTaste(Date.now()),
      ready: true,
      needsReplay: !snap.exists(),
    });
    if (remote) scheduleLocal();
  } catch (error) {
    if (epoch !== myEpoch) return;
    remoteUnread = true;
    setState({ doc: taste.emptyTaste(Date.now()), ready: true });
    if (isPermissionDenied(error)) goLocalOnly(error);
    else console.warn('[tasteStore] remote read failed:', (error as { code?: string })?.code);
  }
}

export const tasteStore = {
  /** Loads the local copy then the remote doc for uid. null clears memory (sign-out). Idempotent per uid. */
  start(uid: string | null): void {
    if (uid === state.uid) return;
    if (localTimer) void writeLocal(); // the outgoing user's pending phone copy
    if (remoteTimer) clearTimeout(remoteTimer);
    remoteTimer = null;
    remoteDirty = false;
    remoteUnread = false;
    undoStack.clear();
    const myEpoch = ++epoch;
    setState({ ...EMPTY_STATE, uid });
    if (!uid) return;
    if (!appStateHooked) {
      appStateHooked = true;
      AppState.addEventListener('change', (next) => {
        if (next === 'background') void tasteStore.flush();
      });
    }
    void load(uid, myEpoch);
  },
  /** Account deleted: drops the pending writes, the memory copy and the phone copy. */
  async forget(): Promise<void> {
    const { uid } = state;
    if (!uid) return;
    if (localTimer) clearTimeout(localTimer);
    localTimer = null;
    tasteStore.start(null);
    await AsyncStorage.removeItem(LOCAL_KEY(uid));
  },
  get,
  subscribe,
  /**
   * One card's verdict. Keeps the delta per venueId (with that card's link deltas) for undo.
   * applySwipe/applySignal/undo let engine throws propagate, state unchanged (I contains them).
   */
  applySwipe(input: SwipeInput): void {
    if (!state.doc) return;
    const { taste: next, delta } = taste.applySwipe(state.doc, input);
    if (delta.empty) return;
    undoStack.set(delta.venueId, [...(undoStack.get(delta.venueId) ?? []), delta]);
    commit(next);
  },
  /** Link tap or itinerary add, applied at once. Link deltas join that card's undo stack; itinerary deltas never do. */
  applySignal(signal: TasteSignal, now: number): void {
    if (!state.doc) return;
    const { taste: next, delta } = taste.applySignal(state.doc, signal, now);
    if (delta.empty) return;
    if (signal.kind === 'link') {
      undoStack.set(delta.venueId, [...(undoStack.get(delta.venueId) ?? []), delta]);
    }
    commit(next);
  },
  /** Rewind: inverts this session's swipe and link deltas for venueId. No-op when none. */
  undo(venueId: string): void {
    const deltas = undoStack.get(venueId);
    if (!state.doc || !deltas?.length) return;
    let next = state.doc;
    for (let i = deltas.length - 1; i >= 0; i--) next = taste.undoSwipe(next, deltas[i]);
    undoStack.delete(venueId);
    commit(next);
  },
  /** Pro vibe ("Tune my deck"); null = Balanced. Expires at 05:00 (engine.effectiveVibe). */
  setVibe(vibe: VibeMode | null): void {
    if (state.doc) commit(taste.withVibe(state.doc, vibe, Date.now()));
  },
  /** The one-time LGBTQ+ consent answer. */
  setConsent(consent: 'granted' | 'declined'): void {
    if (state.doc) commit(taste.withConsent(state.doc, consent, Date.now()));
  },
  /** "Stop syncing LGBTQ+ signal": deleteField on remote lgbtq, consent → 'declined', local signal kept. */
  async stopLgbtqSync(): Promise<void> {
    const { uid, doc } = state;
    if (!uid || !doc) return;
    commit(taste.withConsent(doc, 'declined', Date.now()));
    if (state.localOnly) return;
    try {
      await updateDoc(docRef(db, 'users', uid, 'tasteProfile', 'current'), {
        lgbtq: deleteField(),
      });
    } catch (error) {
      // not-found: nothing synced yet. Anything else: the next set() (no lgbtq) removes it.
      if (isPermissionDenied(error)) goLocalOnly(error);
    }
    // set() now (no lgbtq, null lgbtq vibe) instead of waiting 30 s for the debounce.
    void syncRemote();
  },
  /** "Reset my taste", gated by records.resetGate. Returns the gate result; acts only when allowed. */
  reset(isPro: boolean): ResetGateResult {
    const { doc } = state;
    if (!doc) return { allowed: false, nextFreeAt: null };
    const now = Date.now();
    const gate = resetGate(isPro, doc.resetAt, now);
    if (gate.allowed) void commitLifecycle(taste.resetTaste(doc, now));
    return gate;
  },
  /** "Delete my taste data": wipes both copies to the delete state and pauses learning. Always allowed. */
  async deleteAll(): Promise<void> {
    if (state.doc) await commitLifecycle(taste.deleteTaste(state.doc, Date.now()));
  },
  /** "Turn learning back on", gated by records.resetGate (uses up the reset). Starts from emptyTaste. */
  enableLearning(isPro: boolean): ResetGateResult {
    const { doc } = state;
    if (!doc) return { allowed: false, nextFreeAt: null };
    const now = Date.now();
    const gate = resetGate(isPro, doc.resetAt, now);
    if (gate.allowed) void commitLifecycle(taste.enableLearning(doc, now));
    return gate;
  },
  /** One-time rebuild from swipe history when state.needsReplay. */
  replay(
    history: SwipeHistory,
    lookup: (idOrPlaceId: string) => VenueWithId | undefined,
    favoriteCategories: readonly string[]
  ): void {
    const { doc } = state;
    if (!doc || !state.needsReplay || !doc.learning) return;
    setState({ needsReplay: false }); // once, even if the engine throws
    const next = taste.replayTaste(history, lookup, favoriteCategories, doc.resetAt, Date.now());
    undoStack.clear();
    commit(next);
  },
  /** Writes pending local + remote copies now. Resolves (never rejects) within the caller's timeout. */
  flush(): Promise<void> {
    return Promise.all([
      localTimer ? writeLocal() : undefined,
      remoteDirty ? syncRemote() : undefined,
    ]).then(() => undefined);
  },
};

/** The store state; re-renders on change. */
export function useTaste(): TasteStoreState {
  return useSyncExternalStore(subscribe, get, get);
}
