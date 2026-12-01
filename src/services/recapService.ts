// Reads for the morning-after card, Wrapped and own-photo cards
// (MEMORY_MAP_WRAPPED_PLAN.md, steps 16-17, settled questions d and h).
// Every query pins the fields its rule checks (owner, visibility, friend uid).
import { arrayRemove, arrayUnion, collection, doc, getDoc, getDocs, query, setDoc, where } from 'firebase/firestore';
import { db } from '../firebase/config';
import { friendUidOf, type FriendshipWithId } from '../types';
import { periodNightRange, photoPages, type People } from '../utils/wrappedPhotos';
import { applyHiddenToFences, flushVisitQueue, readFences, readHidden, readVisitState, rescheduleMorningAfter, saveHiddenLocally } from './visitService';

const CREW_MAX = 5;
const FLUSH_CAP_MS = 8000;

export interface CrewMember {
  uid: string;
  name: string;
  photo: string | null;
  nightKeys?: string[]; // Wrapped only: the nights shared with this friend
}

export interface CardPhoto {
  memoryId: string;
  backUrl: string;
  frontUrl: string;
  venueKey: string;
  venueName: string;
  nightKey: string;
  likeCount: number;
  people?: People;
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
  nightKeys?: string[]; // absent on docs built before 2026-11-30
  topVenues: { venueKey: string; name: string; nights: number; nightKeys?: string[]; photo?: string | null }[];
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
  /** Set when posting: "Just me" or "With my crew" (slice B, step 9). Absent on older photos. */
  people?: People;
}

const toPhoto = (id: string, m: MemoryDoc): CardPhoto => ({
  memoryId: id, backUrl: m.backUrl, frontUrl: m.frontUrl, venueKey: m.venueKey,
  venueName: m.venueName, nightKey: m.nightKey, likeCount: m.likeCount ?? 0,
  ...(m.people === 'solo' || m.people === 'crew' ? { people: m.people } : {}),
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

/** Your own non-private photos from a Wrapped period (index: memories ownerId + nightKey). */
export async function ownPeriodPhotos(uid: string, period: string): Promise<CardPhoto[]> {
  const [from, to] = periodNightRange(period);
  const snap = await getDocs(query(collection(db, 'memories'), where('ownerId', '==', uid), where('nightKey', '>=', from), where('nightKey', '<=', to)));
  return snap.docs
    .map((d) => ({ id: d.id, m: d.data() as MemoryDoc }))
    .filter(({ m }) => cardable(m))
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
  // The flag is read from the visit as recorded, since the venue cache moves with the user.
  const [cache, { recorded }] = await Promise.all([readFences(), readVisitState()]);
  const flagOf = (k: string) =>
    recorded.find((v) => v.venueKey === k && v.sensitive !== undefined)?.sensitive ?? cache?.venues.find((v) => v.venueKey === k)?.sensitive;
  const sensitive = [...venueKeys].some((k) => flagOf(k) !== false);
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
): Promise<{ doc: WrappedDoc; topPhoto: CardPhoto | null; photos: ReturnType<typeof photoPages<CardPhoto>> }> {
  const hidden = await readHidden();
  const friendUids = new Set(friends.map((f) => friendUidOf(f, uid)));
  const shownPhoto = (p: CardPhoto) => !hidden.venues.includes(p.venueKey) && !hidden.nights.includes(p.nightKey);
  // Read live, like the top photo: a photo made private, hidden or deleted since the build drops out.
  const [photo, own] = await Promise.all([
    w.topPhoto ? ownPhoto(uid, w.topPhoto.memoryId) : null,
    ownPeriodPhotos(uid, w.period).catch((e) => (console.warn('[recapService] period photos failed:', e), [])),
  ]);
  const topPhoto = photo && shownPhoto(photo) ? photo : null;
  // Nights hidden after the build drop out here; the year is never rebuilt.
  // shortcut: deep stats, persona and percentiles keep a hidden night until the next rebuild; store per-night stats if users notice.
  const shown = (keys: string[] | undefined) => (keys ? keys.filter((n) => !hidden.nights.includes(n)) : undefined);
  const topVenues = w.topVenues
    .filter((v) => !hidden.venues.includes(v.venueKey))
    .map((v) => ({ ...v, nights: shown(v.nightKeys)?.length ?? v.nights }))
    .filter((v) => v.nights > 0)
    .sort((a, b) => b.nights - a.nights);
  const crew = w.crew.filter((c) => friendUids.has(c.uid) && (shown(c.nightKeys)?.length ?? 1) > 0);
  return {
    doc: { ...w, nights: shown(w.nightKeys)?.length ?? w.nights, topVenues, crew },
    topPhoto,
    photos: photoPages(own.filter(shownPhoto)),
  };
}

/**
 * Hides a venue or a night from every recap and from automatic visits. The
 * phone updates first, so an offline hide still takes effect at once; the
 * profile write syncs whenever the server is reachable.
 */
export async function hideFromRecaps(uid: string, kind: 'venues' | 'nights', key: string): Promise<void> {
  const hidden = await readHidden();
  if (!hidden[kind].includes(key)) hidden[kind].push(key);
  await applyHidden(hidden, kind);
  setDoc(doc(db, 'users', uid), { recapHidden: { [kind]: arrayUnion(key) } }, { merge: true })
    .catch((e) => console.warn('[recapService] hide sync failed:', e));
}

/** Unhides one venue or night (Profile → Hidden from recaps). */
export async function unhideFromRecaps(uid: string, kind: 'venues' | 'nights', key: string): Promise<void> {
  const hidden = await readHidden();
  hidden[kind] = hidden[kind].filter((k) => k !== key);
  await applyHidden(hidden, kind);
  setDoc(doc(db, 'users', uid), { recapHidden: { [kind]: arrayRemove(key) } }, { merge: true })
    .catch((e) => console.warn('[recapService] unhide sync failed:', e));
}

async function applyHidden(hidden: { venues: string[]; nights: string[] }, kind: 'venues' | 'nights'): Promise<void> {
  await saveHiddenLocally(hidden);
  if (kind === 'venues') await applyHiddenToFences().catch(() => undefined);
  await rescheduleMorningAfter(); // cancels a pending recap for a now-hidden night or venue
}
