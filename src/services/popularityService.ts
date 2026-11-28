// Anonymous, banded venue popularity: venuePopularity/current. Cached in
// AsyncStorage `barhop.venuePopularity.v1`, then the live doc. Refetched on a
// rebuild once older than 20 minutes; ignored once publishedAt is older than 36 h.
// Owner: C1 (DATA SERVICES).

import AsyncStorage from '@react-native-async-storage/async-storage';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../firebase/config';
import { toMs } from '../deck/records';
import type { PopularityDoc } from '../deck/types';

const CACHE_KEY = 'barhop.venuePopularity.v1';
const REFETCH_MS = 20 * 60 * 1000;
const MAX_AGE_MS = 36 * 60 * 60 * 1000;

let current: PopularityDoc | null = null;
/** Epoch ms of the last successful live read (persisted with the cache). */
let fetchedAt = 0;
let cacheRead = false;
let inflight: Promise<void> | null = null;

/** Untrusted doc (Timestamps or ms) → PopularityDoc, or null without a usable publishedAt. */
function normalize(raw: unknown): PopularityDoc | null {
  if (!raw || typeof raw !== 'object') return null;
  const { scores, trending, publishedAt } = raw as Record<string, unknown>;
  const at = toMs(publishedAt);
  if (at === null) return null;
  const clean: Record<string, number> = {};
  if (scores && typeof scores === 'object') {
    for (const [id, score] of Object.entries(scores)) {
      if (typeof score === 'number' && score >= 5 && score <= 100) clean[id] = score;
    }
  }
  const ids = Array.isArray(trending)
    ? trending.filter((id): id is string => typeof id === 'string').slice(0, 20)
    : [];
  return { scores: clean, trending: ids, publishedAt: at };
}

/** The usable doc right now, or null (none loaded, malformed, or older than 36 h). Synchronous. */
export function getPopularity(): PopularityDoc | null {
  return current && Date.now() - current.publishedAt <= MAX_AGE_MS ? current : null;
}

/** Cache first, then the live doc when the last fetch is > 20 min old (or force). Never rejects. */
export async function loadPopularity(opts?: { force?: boolean }): Promise<PopularityDoc | null> {
  if (!cacheRead) {
    cacheRead = true;
    try {
      const raw = await AsyncStorage.getItem(CACHE_KEY);
      const cached = raw ? (JSON.parse(raw) as { doc?: unknown; fetchedAt?: unknown }) : null;
      if (cached && !fetchedAt) {
        current = normalize(cached.doc);
        fetchedAt = typeof cached.fetchedAt === 'number' ? cached.fetchedAt : 0;
      }
    } catch {
      // A corrupt cache reads as none; the live read replaces it.
    }
  }

  if (opts?.force || Date.now() - fetchedAt > REFETCH_MS) {
    inflight ??= (async () => {
      try {
        const snap = await getDoc(doc(db, 'venuePopularity', 'current'));
        current = snap.exists() ? normalize(snap.data()) : null;
        fetchedAt = Date.now();
        AsyncStorage.setItem(CACHE_KEY, JSON.stringify({ doc: current, fetchedAt })).catch(() => {});
      } catch (error) {
        console.warn('[popularity] load failed, keeping the last copy:', error);
      } finally {
        inflight = null;
      }
    })();
    await inflight;
  }
  return getPopularity();
}
