// deckConfig/current, loaded like the border catalog: AsyncStorage
// `barhop.deckConfig.v1`, then the live doc, then bundled defaults, always
// through normalizeDeckConfig. Owner: C1 (DATA SERVICES).

import { useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../firebase/config';
import { DEFAULT_DECK_CONFIG, normalizeDeckConfig } from '../deck/config';
import type { DeckConfig } from '../deck/types';

const CACHE_KEY = 'barhop.deckConfig.v1';

let config: DeckConfig = DEFAULT_DECK_CONFIG;
let loaded = false;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function setConfig(raw: unknown): void {
  config = normalizeDeckConfig(raw);
  loaded = true;
  for (const listener of listeners) listener();
}

/** The current normalised config (defaults until loaded). */
export function getDeckConfig(): DeckConfig {
  return config;
}

/** Cache, then the live doc. Safe to call more than once; never rejects. Call after auth is ready. */
export async function loadDeckConfig(): Promise<DeckConfig> {
  try {
    const cached = await AsyncStorage.getItem(CACHE_KEY);
    if (cached && !loaded) setConfig(JSON.parse(cached));
  } catch {
    // A corrupt cache is not worth reporting; the live read replaces it.
  }

  try {
    const snap = await getDoc(doc(db, 'deckConfig', 'current'));
    const raw = snap.exists() ? snap.data() : null;
    // No doc: bundled defaults (normalizeDeckConfig fills every missing field).
    setConfig(raw);
    if (raw) AsyncStorage.setItem(CACHE_KEY, JSON.stringify(raw)).catch(() => {});
  } catch (error) {
    console.warn('[deckConfig] load failed, keeping the current config:', error);
  }
  return config;
}

/** The current config; re-renders on change. */
export function useDeckConfig(): DeckConfig {
  return useSyncExternalStore(subscribe, getDeckConfig, getDeckConfig);
}
