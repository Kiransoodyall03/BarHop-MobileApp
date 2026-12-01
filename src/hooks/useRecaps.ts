// Which recaps exist and which are unseen, for the Profile section and the tab
// badge (MEMORY_MAP_WRAPPED_PLAN.md, step 19). Read once per foreground and
// shared by every caller through one module store, keyed by uid.
import { useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { db } from '../firebase/config';
import { nightKeyOf } from '../deck/time';
import { flushVisitQueue, readHidden } from '../services/visitService';
import { readWrapped, type WrappedDoc } from '../services/recapService';

const SEEN_KEY = 'barhop.recapSeen.v1';
const DAY_MS = 24 * 60 * 60 * 1000;

export type RecapId = `night:${string}` | `month:${string}` | `year:${string}`;

export interface RecapsState {
  uid: string | null;
  lastNight: string | null; // nightKey with a visible visit
  month: WrappedDoc | null;
  year: WrappedDoc | null;
  seen: string[];
}

let state: RecapsState = { uid: null, lastNight: null, month: null, year: null, seen: [] };
const listeners = new Set<() => void>();
const set = (next: RecapsState) => {
  state = next;
  listeners.forEach((l) => l());
};

export function previousMonth(nightKey: string): string {
  const [y, m] = nightKey.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

export function recapIdsOf(s: RecapsState): RecapId[] {
  const ids: RecapId[] = [];
  if (s.lastNight) ids.push(`night:${s.lastNight}`);
  if (s.month) ids.push(`month:${s.month.period}`);
  if (s.year) ids.push(`year:${s.year.period}`);
  return ids;
}

export const unseenCount = (s: RecapsState) => recapIdsOf(s).filter((id) => !s.seen.includes(id)).length;

async function load(uid: string): Promise<void> {
  await flushVisitQueue();
  const now = Date.now();
  const lastNight = nightKeyOf(now - DAY_MS);
  const hidden = await readHidden();
  const lastMonth = previousMonth(nightKeyOf(now));
  const [visits, builtMonth, thisYear, seenRaw] = await Promise.all([
    getDocs(query(collection(db, 'visits'), where('ownerId', '==', uid), where('nightKey', '==', lastNight), limit(10))).catch(() => null),
    readWrapped(uid, lastMonth),
    readWrapped(uid, nightKeyOf(now).slice(0, 4)),
    AsyncStorage.getItem(SEEN_KEY).catch(() => null),
  ]);
  const year = thisYear ?? (await readWrapped(uid, String(Number(nightKeyOf(now).slice(0, 4)) - 1)));
  // On the 1st, last month is built at 10:00: until then keep showing the month before.
  const month = builtMonth ?? (nightKeyOf(now).endsWith('-01') ? await readWrapped(uid, previousMonth(lastMonth)) : null);
  const visible = !hidden.nights.includes(lastNight) &&
    !!visits?.docs.some((d) => !hidden.venues.includes(d.data().venueKey as string));
  if (state.uid !== uid) return; // signed out or switched meanwhile (the refresh sets uid before any load)
  set({ uid, lastNight: visible ? lastNight : null, month, year, seen: seenRaw ? (JSON.parse(seenRaw) as string[]) : [] });
}

export async function markRecapSeen(id: RecapId): Promise<void> {
  if (state.seen.includes(id)) return;
  const seen = [...state.seen, id].slice(-50);
  set({ ...state, seen });
  await AsyncStorage.setItem(SEEN_KEY, JSON.stringify(seen)).catch(() => undefined);
}

/** Starts the per-foreground refresh for uid (call once, from MainTabs). */
export function useRecapsRefresh(uid: string | null): void {
  useEffect(() => {
    set({ uid, lastNight: null, month: null, year: null, seen: [] });
    if (!uid) return;
    const run = () => load(uid).catch((e) => console.warn('[useRecaps] load failed:', e));
    run();
    const sub = AppState.addEventListener('change', (s) => s === 'active' && run());
    return () => sub.remove();
  }, [uid]);
}

export function refreshRecaps(): Promise<void> {
  return state.uid ? load(state.uid) : Promise.resolve();
}

export function useRecaps(): RecapsState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}
