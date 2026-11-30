// Reads for the morning-after card, Wrapped and own-photo cards
// (MEMORY_MAP_WRAPPED_PLAN.md, steps 16-17, settled questions d and h).
// Every query pins the fields its rule checks (owner, visibility, friend uid).
import { arrayRemove, arrayUnion, collection, doc, getDoc, getDocs, query, setDoc, where } from 'firebase/firestore';
import { db } from '../firebase/config';
import { friendUidOf, type FriendshipWithId } from '../types';
import { applyHiddenToFences, flushVisitQueue, readFences, readHidden, saveHiddenLocally } from './visitService';

const CREW_MAX = 5;
const FLUSH_CAP_MS = 8000;

export interface CrewMember {
  uid: string;
  name: string;
  photo: string | null;
}

export interface CardPhoto {
  memoryId: string;
  backUrl: string;
  frontUrl: string;
  venueKey: string;
  venueName: string;
  nightKey: string;
  likeCount: number;
}

export interface NightRecap {
  nightKey: string;
  venues: { venueKey: string; name: string; arrivedAt: number }[];
  photos: CardPhoto[];
  crew: CrewMember[];
}

export interface WrappedDoc {
  ownerId: string;
  period: string; // 'YYYY-MM' or 'YYYY'
  nights: number;
  topVenues: { venueKey: string; name: string; nights: number }[];
  topPhoto: { memoryId: string } | null;
  crew: CrewMember[];
  deep: { distinctVenues: number; busiestWeekday: string | null; latestArrival: string | null; squadNights: number };
  persona?: string;
  percentiles?: { nights: number; venues: number } | null;
}

export interface MemoryDoc {
  ownerId: string;
  venueKey: string;
  venueName: string;
  backUrl: string;
  frontUrl: string;
  visibility: 'public' | 'friends' | 'squad' | 'private';
  nightKey: string;
  likeCount?: number;
  hidden?: boolean;
}

const toPhoto = (id: string, m: MemoryDoc): CardPhoto => ({
  memoryId: id, backUrl: m.backUrl, frontUrl: m.frontUrl, venueKey: m.venueKey,
  venueName: m.venueName, nightKey: m.nightKey, likeCount: m.likeCount ?? 0,
});

// Private and hidden photos never reach a card.
const cardable = (m: MemoryDoc) => m.visibility !== 'private' && !m.hidden;

const ms = (v: unknown): number =>
  v && typeof (v as { toMillis?: () => number }).toMillis === 'function' ? (v as { toMillis: () => number }).toMillis() : Number(v) || 0;

function crewMember(f: FriendshipWithId, myUid: string): CrewMember {
  const uid = friendUidOf(f, myUid);
  const p = f.profiles?.[uid];
  return { uid, name: p?.displayName ?? 'A friend', photo: p?.photoURL ?? null };
}

/** Your own non-private photos for a night, optionally at one venue. */
export async function ownNightPhotos(uid: string, nightKey: string, venueKey?: string): Promise<CardPhoto[]> {
  const snap = await getDocs(query(collection(db, 'memories'), where('ownerId', '==', uid), where('nightKey', '==', nightKey)));
  return snap.docs
    .map((d) => ({ id: d.id, m: d.data() as MemoryDoc }))
    .filter(({ m }) => cardable(m) && (!venueKey || m.venueKey === venueKey))
    .map(({ id, m }) => toPhoto(id, m));
}

/** One of your own non-private photos, or null. */
export async function ownPhoto(uid: string, memoryId: string): Promise<CardPhoto | null> {
  const snap = await getDoc(doc(db, 'memories', memoryId)).catch(() => null);
  const m = snap?.exists() ? (snap.data() as MemoryDoc) : null;
  return m && m.ownerId === uid && cardable(m) ? toPhoto(memoryId, m) : null;
}

/**
 * The morning-after card, computed on the phone from data the rules already
 * let this user read. Null when the night is hidden or has no visible visit.
 */
export async function buildNightRecap(
  uid: string,
  nightKey: string,
  friends: FriendshipWithId[],
): Promise<NightRecap | null> {
  // A visit queued offline last night should still show.
  await Promise.race([flushVisitQueue(), new Promise((r) => setTimeout(r, FLUSH_CAP_MS))]);
  const hidden = await readHidden();
  if (hidden.nights.includes(nightKey)) return null;

  const visitSnap = await getDocs(query(collection(db, 'visits'), where('ownerId', '==', uid), where('nightKey', '==', nightKey)));
  const visits = visitSnap.docs
    .map((d) => d.data() as { venueKey: string; venueName: string; arrivedAt: unknown; squadId?: string | null })
    .filter((v) => !hidden.venues.includes(v.venueKey))
    .sort((a, b) => ms(a.arrivedAt) - ms(b.arrivedAt)); // sorted here: the query is equality-only
  if (visits.length === 0) return null;

  const venueKeys = new Set(visits.map((v) => v.venueKey));
  const photos = (await ownNightPhotos(uid, nightKey).catch(() => [])).filter((p) => venueKeys.has(p.venueKey));
  const recap: NightRecap = {
    nightKey,
    venues: visits.map((v) => ({ venueKey: v.venueKey, name: v.venueName, arrivedAt: ms(v.arrivedAt) })),
    photos,
    crew: [],
  };

  // A shared card must never place a friend at an LGBTQ+ or adult venue. An
  // unknown venue counts as sensitive, so the card errs towards no names.
  const cache = await readFences();
  const sensitive = [...venueKeys].some((k) => cache?.venues.find((v) => v.venueKey === k)?.sensitive !== false);
  if (sensitive) return recap;

  const byUid = new Map(friends.map((f) => [friendUidOf(f, uid), f]));
  const crew = new Set<string>();
  // shortcut: squad membership doesn't prove you were together; move the crew to a server check if users report wrong names.
  for (const squadId of new Set(visits.map((v) => v.squadId).filter((s): s is string => !!s))) {
    const squad = await getDoc(doc(db, 'squads', squadId)).catch(() => null);
    for (const member of (squad?.data()?.members as string[] | undefined) ?? []) if (byUid.has(member)) crew.add(member);
  }
  const friendPhotos = await Promise.all(
    [...byUid.keys()].map((f) =>
      getDocs(query(collection(db, 'memories'), where('ownerId', '==', f), where('visibility', '==', 'friends'), where('nightKey', '==', nightKey)))
        .then((s) => (s.docs.some((d) => venueKeys.has((d.data() as MemoryDoc).venueKey)) ? f : null))
        .catch(() => null),
    ),
  );
  for (const f of friendPhotos) if (f) crew.add(f);
  recap.crew = [...crew].slice(0, CREW_MAX).map((u) => crewMember(byUid.get(u)!, uid));
  return recap;
}

/** wrapped/{uid}_{period}, or null when it hasn't been built. */
export async function readWrapped(uid: string, period: string): Promise<WrappedDoc | null> {
  const snap = await getDoc(doc(db, 'wrapped', `${uid}_${period}`)).catch(() => null);
  return snap?.exists() ? (snap.data() as WrappedDoc) : null;
}

/**
 * Applies the owner's current hides and friendships to a built Wrapped, and
 * resolves the top photo live (it may since be private, hidden or deleted).
 */
export async function viewWrapped(
  uid: string,
  w: WrappedDoc,
  friends: FriendshipWithId[],
): Promise<{ doc: WrappedDoc; topPhoto: CardPhoto | null }> {
  const hidden = await readHidden();
  const friendUids = new Set(friends.map((f) => friendUidOf(f, uid)));
  const photo = w.topPhoto ? await ownPhoto(uid, w.topPhoto.memoryId) : null;
  const topPhoto =
    photo && !hidden.venues.includes(photo.venueKey) && !hidden.nights.includes(photo.nightKey) ? photo : null;
  return {
    doc: {
      ...w,
      topVenues: w.topVenues.filter((v) => !hidden.venues.includes(v.venueKey)),
      crew: w.crew.filter((c) => friendUids.has(c.uid)),
    },
    topPhoto,
  };
}

/**
 * Hides a venue or a night from every recap and from automatic visits. The
 * device copy updates at once so the fences and the next card follow it.
 */
export async function hideFromRecaps(uid: string, kind: 'venues' | 'nights', key: string): Promise<void> {
  await setDoc(doc(db, 'users', uid), { recapHidden: { [kind]: arrayUnion(key) } }, { merge: true });
  const hidden = await readHidden();
  if (!hidden[kind].includes(key)) hidden[kind].push(key);
  await saveHiddenLocally(hidden);
  if (kind === 'venues') await applyHiddenToFences().catch(() => undefined);
}

/** Unhides one venue or night (Profile → Hidden from recaps). */
export async function unhideFromRecaps(uid: string, kind: 'venues' | 'nights', key: string): Promise<void> {
  await setDoc(doc(db, 'users', uid), { recapHidden: { [kind]: arrayRemove(key) } }, { merge: true });
  const hidden = await readHidden();
  hidden[kind] = hidden[kind].filter((k) => k !== key);
  await saveHiddenLocally(hidden);
  if (kind === 'venues') await applyHiddenToFences().catch(() => undefined);
}
