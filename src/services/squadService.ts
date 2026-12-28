import {
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentReference,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from '../firebase/config';
import { resolveDistrictIds } from './districtService';
import { limitsForTier, tierLabel } from '../hooks/useConsumerSubscription';
import {
  isVenueMatched,
  type ConsumerTier,
  type Squad,
  type SquadWithId,
  type StoredLocation,
  type SwipeDirection,
  type VenueFilters,
} from '../types';

/**
 * Thrown when a free-tier constraint blocks a squad operation. Callers catch
 * this specifically to raise the ProUpsellModal (never a crash): the Firebase
 * write is aborted BEFORE it happens.
 */
export class SquadLimitError extends Error {
  constructor(
    public readonly code: 'max-squads',
    message: string
  ) {
    super(message);
    this.name = 'SquadLimitError';
  }
}

// No I/L/O/0/1 — every character survives being yelled across a loud bar.
const PIN_CHARSET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const PIN_LENGTH = 6;

export function generatePin(): string {
  let pin = '';
  for (let i = 0; i < PIN_LENGTH; i++) {
    pin += PIN_CHARSET[Math.floor(Math.random() * PIN_CHARSET.length)];
  }
  return pin;
}

/**
 * Every active squad the user belongs to. ONE query shape, shared by the count,
 * the list and the live listener — it is backed by a composite index that only
 * the webapp repo can deploy, so introducing a second shape would silently fail
 * in production with failed-precondition.
 */
function activeSquadsQuery(userId: string) {
  return query(
    collection(db, 'squads'),
    where('members', 'array-contains', userId),
    where('isActive', '==', true)
  );
}

/** Sign-out: this phone must stop getting the old account's squad chat pushes. */
export async function clearSquadPushTokens(userId: string): Promise<void> {
  const { docs } = await getDocs(activeSquadsQuery(userId));
  await Promise.all(
    docs
      .filter((d) => (d.data() as Squad).memberPushTokens?.[userId])
      .map((d) => updateDoc(d.ref, { [`memberPushTokens.${userId}`]: deleteField() }))
  );
}

/** How many active squads the user currently belongs to (any role). */
export async function countActiveSquads(userId: string): Promise<number> {
  const snapshot = await getDocs(activeSquadsQuery(userId));
  return snapshot.size;
}

/**
 * Newest first. A squad created moments ago still has an unresolved
 * serverTimestamp() locally, so it sorts as newest rather than oldest —
 * otherwise the squad you just made appears at the bottom of the picker.
 */
function byNewest(a: SquadWithId, b: SquadWithId): number {
  const ms = (value: Squad['createdAt']): number => {
    if (!value) return Number.MAX_SAFE_INTEGER;
    if (value instanceof Date) return value.getTime();
    if (typeof value === 'object' && 'seconds' in value) return value.seconds * 1000;
    return Number.MAX_SAFE_INTEGER;
  };
  return ms(b.createdAt) - ms(a.createdAt);
}

/**
 * Live list of the user's active squads — drives the solo/squad switcher.
 * `fromCache` true means the server hasn't answered: offline, that is an empty list.
 */
export function listenToMySquads(
  userId: string,
  onChange: (squads: SquadWithId[], fromCache: boolean) => void,
  onError?: (error: Error) => void
): Unsubscribe {
  let lastFromCache: boolean | null = null;
  return onSnapshot(
    activeSquadsQuery(userId),
    // Without this, an empty list the server later confirms never fires a second time.
    { includeMetadataChanges: true },
    (snapshot) => {
      const { fromCache } = snapshot.metadata;
      if (fromCache === lastFromCache && !snapshot.docChanges().length) return;
      lastFromCache = fromCache;
      onChange(
        snapshot.docs.map((d) => ({ id: d.id, ...(d.data() as Squad) })).sort(byNewest),
        fromCache
      );
    },
    (error) => {
      console.warn('[squadService] squad list listener failed:', error);
      onError?.(error);
    }
  );
}

/**
 * Creates a squad with the caller as host and sole member. Free tier: aborts
 * (throws SquadLimitError, no Firestore write) when the user is already in
 * their maximum number of active squads. The squad inherits the host's tier,
 * which governs its member capacity for joiners.
 */
export async function createSquad(
  userId: string,
  displayName: string,
  tier: ConsumerTier = 'free',
  location?: StoredLocation | null,
  photoURL?: string | null
): Promise<{ squadId: string; pin: string }> {
  const { maxSquads } = limitsForTier(tier);
  if (Number.isFinite(maxSquads)) {
    const activeCount = await countActiveSquads(userId);
    if (activeCount >= maxSquads) {
      throw new SquadLimitError(
        'max-squads',
        `${tierLabel(tier)} accounts can be in ${maxSquads} active squads at a time.`
      );
    }
  }

  // Seeds the shared deck with the host's districts; joiners union theirs in.
  // A host with no stored location just seeds nothing — the squad still works,
  // it simply shows published venues until someone with a location joins.
  const districtIds = await safeResolveDistrictIds(location);

  // Pre-generated id so the squad doc and its squadPins doc can share a batch.
  const squadRef = doc(collection(db, 'squads'));
  const squadData = (pin: string) => ({
    pin,
    hostId: userId,
    members: [userId],
    memberNames: { [userId]: displayName },
    ...(photoURL ? { memberPhotos: { [userId]: photoURL } } : {}),
    isActive: true,
    likes: {},
    tier,
    deckDistrictIds: districtIds,
    createdAt: serverTimestamp(),
  });

  let lastError: unknown = null;
  // One PIN plus up to 3 retries on a clash.
  for (let attempt = 0; attempt < 4; attempt++) {
    const pin = generatePin();
    const pinRef = doc(db, 'squadPins', pin);
    let pinTaken: boolean;
    try {
      pinTaken = (await getDoc(pinRef)).exists();
    } catch (error) {
      if (!isPermissionDenied(error)) throw error;
      // squadPins rules not live yet (pre deploy A): legacy create, squad doc only.
      await setDoc(squadRef, squadData(pin));
      return { squadId: squadRef.id, pin };
    }
    if (pinTaken) continue;

    const batch = writeBatch(db);
    batch.set(squadRef, squadData(pin));
    batch.set(pinRef, { squadId: squadRef.id, hostId: userId, createdAt: serverTimestamp() });
    try {
      await batch.commit();
      pinEnsured.add(squadRef.id);
      return { squadId: squadRef.id, pin };
    } catch (error) {
      // The PIN read was allowed, so a denial means another host claimed it first.
      if (!isPermissionDenied(error)) throw error;
      lastError = error;
    }
  }
  throw lastError ?? new Error('Could not find a free squad PIN. Please try again.');
}

function isPermissionDenied(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === 'permission-denied';
}

// SquadScreen shows a join error only when it says "PIN" or "ended".
const CANNOT_JOIN = 'That squad is full or has ended. Ask your host.';
const NO_SQUAD_FOR_PIN = 'No active squad found for that PIN. Double-check it with your host.';

/**
 * Squad ref for a PIN: the squadPins doc first, then the legacy pin query.
 * Throws a readable Error when nothing (or more than one squad) matches.
 */
async function findSquadByPin(pin: string): Promise<DocumentReference> {
  try {
    const pinSnap = await getDoc(doc(db, 'squadPins', pin));
    const squadId = pinSnap.exists() ? pinSnap.data().squadId : null;
    if (typeof squadId === 'string' && squadId) return doc(db, 'squads', squadId);
  } catch (error) {
    if (!isPermissionDenied(error)) throw error;
  }

  // Legacy path (removed after rules deploy B): squads created by old builds
  // have no squadPins doc.
  let snapshot;
  try {
    snapshot = await getDocs(
      query(
        collection(db, 'squads'),
        where('pin', '==', pin),
        where('isActive', '==', true),
        limit(2)
      )
    );
  } catch (error) {
    if (isPermissionDenied(error)) throw new Error(NO_SQUAD_FOR_PIN);
    throw error;
  }
  if (snapshot.size > 1) {
    throw new Error('That PIN matches more than one squad. Ask your host to start a new squad.');
  }
  const match = snapshot.docs[0];
  if (!match) throw new Error(NO_SQUAD_FOR_PIN);
  return match.ref;
}

/**
 * District IDs for a location, or [] for any failure. Never throws: a squad
 * must still be creatable/joinable when the district index is unreachable.
 */
async function safeResolveDistrictIds(location?: StoredLocation | null): Promise<string[]> {
  if (!location) return [];
  try {
    return await resolveDistrictIds(location);
  } catch (error) {
    console.warn('[squadService] district resolve failed:', error);
    return [];
  }
}

/**
 * Adds the caller's districts to the squad's shared deck if they aren't already
 * there. Called on deck load, which is what backfills squads created before
 * deckDistrictIds existed and picks up a member who has since moved.
 *
 * The subset check is local and free, so the steady state is zero writes.
 */
export async function ensureDeckDistricts(
  squadId: string,
  existing: string[] | undefined,
  location?: StoredLocation | null
): Promise<void> {
  const mine = await safeResolveDistrictIds(location);
  if (!mine.length) return;

  const known = new Set(existing ?? []);
  const missing = mine.filter((id) => !known.has(id));
  if (!missing.length) return;

  try {
    await updateDoc(doc(db, 'squads', squadId), {
      deckDistrictIds: arrayUnion(...missing),
    });
  } catch (error) {
    // Non-fatal: the deck still renders from whatever is already on the doc.
    console.warn('[squadService] deck district backfill failed:', error);
  }
}

/**
 * Joins an active squad by PIN with a plain self-join (no transaction: after
 * rules deploy B a non-member can't read the squad). The member cap is
 * enforced by the rules, so a denied join means the squad is full, has ended, or
 * the host removed this person. That is a plain Error, never an upsell: the cap
 * follows the HOST's plan, so the joiner paying would not help.
 */
export async function joinSquad(
  userId: string,
  displayName: string,
  pin: string,
  joinerTier: ConsumerTier = 'free',
  location?: StoredLocation | null,
  photoURL?: string | null
): Promise<string> {
  const squadRef = await findSquadByPin(pin.trim().toUpperCase());

  // After rules deploy B a non-member can't read the squad, so the client-side
  // checks below only run when the read is allowed; the rules enforce the rest.
  let squad: Squad | null = null;
  try {
    const snap = await getDoc(squadRef);
    if (!snap.exists()) throw new Error(NO_SQUAD_FOR_PIN);
    squad = snap.data() as Squad;
  } catch (error) {
    if (!isPermissionDenied(error)) throw error;
  }
  if (squad && squad.isActive !== true) {
    throw new Error('That squad just ended. Ask your host for a new PIN.');
  }
  // Re-joining a squad you're already in never counts against limits (or writes).
  if (squad?.members.includes(userId)) return squadRef.id;

  const { maxSquads } = limitsForTier(joinerTier);
  if (Number.isFinite(maxSquads) && (await countActiveSquads(userId)) >= maxSquads) {
    throw new SquadLimitError(
      'max-squads',
      `${tierLabel(joinerTier)} accounts can be in ${maxSquads} active squads at a time.`
    );
  }

  // Capacity follows the SQUAD's tier (set from its host at creation). The
  // rules mirror this cap (squadMemberCap), which also covers the join race.
  const { maxMembersPerSquad } = limitsForTier(squad?.tier);
  if (squad && squad.members.length >= maxMembersPerSquad) throw new Error(CANNOT_JOIN);

  const joinerDistrictIds = await safeResolveDistrictIds(location);

  try {
    // Plain self-join (rules deploy B lets a non-member change only these keys).
    await updateDoc(squadRef, {
      members: arrayUnion(userId),
      [`memberNames.${userId}`]: displayName,
      ...(photoURL ? { [`memberPhotos.${userId}`]: photoURL } : {}),
      // The joiner's districts widen the shared deck for EVERYONE — that is the
      // point: a squad's deck is the union of its members' local stacks.
      // arrayUnion rather than a computed array so concurrent joins can't clobber
      // each other's contributions.
      ...(joinerDistrictIds.length
        ? { deckDistrictIds: arrayUnion(...joinerDistrictIds) }
        : {}),
    });
  } catch (error) {
    if (isPermissionDenied(error)) throw new Error(CANNOT_JOIN);
    throw error;
  }
  return squadRef.id;
}

/** Real-time squad listener — the lobby and match detection both hang off this. */
export function listenToSquad(
  squadId: string,
  callback: (squad: Squad | null) => void
): Unsubscribe {
  return onSnapshot(
    doc(db, 'squads', squadId),
    (snapshot) => callback(snapshot.exists() ? (snapshot.data() as Squad) : null),
    (error) => {
      console.warn('[squadService] squad listener error:', error);
      callback(null);
    }
  );
}

/**
 * Host leaving ends the squad for everyone (isActive: false); a member leaving
 * just removes themselves. Members' listeners react either way.
 */
export async function leaveSquad(
  squadId: string,
  userId: string,
  isHost: boolean
): Promise<void> {
  const ref = doc(db, 'squads', squadId);
  if (isHost) {
    // Ending also drops every member's live location (rules allow the host this
    // whole-map delete only together with isActive:false).
    await updateDoc(ref, { isActive: false, memberLocations: deleteField() });
    await deleteSquadPin(ref);
  } else {
    await updateDoc(ref, withoutMember(userId));
  }
}

const withoutMember = (uid: string) => ({
  members: arrayRemove(uid),
  [`memberNames.${uid}`]: deleteField(),
  [`memberPhotos.${uid}`]: deleteField(),
  [`memberLocations.${uid}`]: deleteField(),
  [`memberPushTokens.${uid}`]: deleteField(),
});

/** Host only: takes someone out of the squad, and the rules then refuse them the PIN. */
export async function removeSquadMember(squadId: string, uid: string): Promise<void> {
  await updateDoc(doc(db, 'squads', squadId), { ...withoutMember(uid), removedUids: arrayUnion(uid) });
}

/** Best effort, never throws: kills an ended squad's PIN doc if it still points here. */
async function deleteSquadPin(squadRef: DocumentReference): Promise<void> {
  try {
    const squadSnap = await getDoc(squadRef);
    const pin = squadSnap.exists() ? (squadSnap.data() as Squad).pin : null;
    if (!pin) return;
    const pinRef = doc(db, 'squadPins', pin);
    const pinSnap = await getDoc(pinRef);
    if (pinSnap.exists() && pinSnap.data().squadId === squadRef.id) await deleteDoc(pinRef);
  } catch (error) {
    console.warn('[squadService] squad PIN cleanup failed:', error);
  }
}

// Hosted squads whose PIN doc was created or checked this app session.
const pinEnsured = new Set<string>();

/**
 * A host on this build creates the missing squadPins doc for an active squad
 * they host (squads made by old builds, or before rules deploy A). Checked
 * once per squad per app session. Best effort; never throws.
 */
export async function ensureSquadPin(squad: SquadWithId, userId: string): Promise<void> {
  if (squad.hostId !== userId || squad.isActive !== true || !squad.pin) return;
  if (pinEnsured.has(squad.id)) return;
  pinEnsured.add(squad.id);
  try {
    const pinRef = doc(db, 'squadPins', squad.pin);
    // A PIN doc for another squad is a clash the admin back-fill re-PINs; leave it.
    if ((await getDoc(pinRef)).exists()) return;
    await setDoc(pinRef, { squadId: squad.id, hostId: userId, createdAt: serverTimestamp() });
  } catch (error) {
    // Expected before rules deploy A (squadPins denied).
    console.warn('[squadService] squad PIN back-fill failed:', error);
  }
}

// ── Squad "seen" (users/{uid}/squadSeen/{squadId}) ───────────────────────────

const SEEN_CAP = 3000; // the rules refuse more ids than this
const SEEN_KEEP = 2000;
const SEEN_TTL_MS = 30 * 86_400_000;

// `${uid}/${squadId}` -> ids in write order (oldest first), from the last
// successful read plus this session's adds/removes, so a rebuild sees local swipes.
const seenCache = new Map<string, string[]>();
let seenWarned = false;

function warnSeen(error: unknown): void {
  if (seenWarned) return;
  seenWarned = true;
  console.warn('[squadService] squadSeen unavailable:', error);
}

function seenRef(userId: string, squadId: string) {
  return doc(db, 'users', userId, 'squadSeen', squadId);
}

function seenStamp() {
  return {
    updatedAt: serverTimestamp(),
    expiresAt: Timestamp.fromMillis(Date.now() + SEEN_TTL_MS),
  };
}

/** Fire-and-forget; never batched with or awaited before the squad swipe writes. */
export function addSquadSeen(userId: string, squadId: string, venueId: string): void {
  const ids = seenCache.get(`${userId}/${squadId}`);
  if (ids && !ids.includes(venueId)) ids.push(venueId);
  if (ids && ids.length >= SEEN_CAP) {
    ids.splice(0, ids.length - SEEN_KEEP);
    setDoc(seenRef(userId, squadId), { venueIds: [...ids], ...seenStamp() }).catch(warnSeen);
    return;
  }
  setDoc(
    seenRef(userId, squadId),
    { venueIds: arrayUnion(venueId), ...seenStamp() },
    { merge: true }
  ).catch(warnSeen);
}

/** Fire-and-forget (rewind). */
export function removeSquadSeen(userId: string, squadId: string, venueId: string): void {
  const ids = seenCache.get(`${userId}/${squadId}`);
  const at = ids ? ids.indexOf(venueId) : -1;
  if (ids && at >= 0) ids.splice(at, 1);
  setDoc(
    seenRef(userId, squadId),
    { venueIds: arrayRemove(venueId), ...seenStamp() },
    { merge: true }
  ).catch(warnSeen);
}

/**
 * Venue ids this member judged in the squad. null means it could NOT be read
 * (not "empty"); the deck then counts "likes include you" as judged.
 */
export async function fetchSquadSeen(userId: string, squadId: string): Promise<string[] | null> {
  const key = `${userId}/${squadId}`;
  const cached = seenCache.get(key);
  if (cached) return [...cached];
  try {
    const snap = await getDoc(seenRef(userId, squadId));
    const raw: unknown = snap.exists() ? snap.data().venueIds : [];
    const ids = Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string') : [];
    seenCache.set(key, ids);
    return [...ids];
  } catch (error) {
    warnSeen(error);
    return null;
  }
}

/** What this member already said about a venue in this squad; null when they haven't swiped on it. */
export function squadChoice(
  squad: Squad,
  seen: string[] | null,
  venueId: string,
  userId: string
): SwipeDirection | null {
  if (squad.likes?.[venueId]?.includes(userId)) return 'right';
  return seen?.includes(venueId) ? 'left' : null;
}

/** Whether this member's yes would be the last one the squad needs. */
export function completesMatch(squad: Squad, venueId: string, userId: string): boolean {
  const likes = { ...squad.likes, [venueId]: [...(squad.likes?.[venueId] ?? []), userId] };
  return isVenueMatched({ ...squad, likes }, venueId);
}

export interface OffDeckSwipe {
  squadId: string;
  venueId: string;
  /** It completed a match, which the venue screen has already celebrated. */
  matched: boolean;
}

const offDeckListeners = new Set<(swipe: OffDeckSwipe) => void>();

/** Squad swipes made outside the deck (a venue opened from chat); returns the unsubscribe. */
export function onOffDeckSwipe(listener: (swipe: OffDeckSwipe) => void): () => void {
  offDeckListeners.add(listener);
  return () => {
    offDeckListeners.delete(listener);
  };
}

export function announceOffDeckSwipe(swipe: OffDeckSwipe): void {
  offDeckListeners.forEach((listener) => listener(swipe));
}

/** Live-location tick for the ACTIVE squad only — see StoredLocation on Squad. */
export async function updateSquadMemberLocation(
  squadId: string,
  userId: string,
  location: StoredLocation
): Promise<void> {
  await updateDoc(doc(db, 'squads', squadId), {
    [`memberLocations.${userId}`]: location,
  });
}

/** Denormalized avatar for one squad — see propagatePhotoToMySquads for the fan-out. */
export async function updateSquadMemberPhoto(
  squadId: string,
  userId: string,
  photoURL: string | null
): Promise<void> {
  await updateDoc(doc(db, 'squads', squadId), {
    [`memberPhotos.${userId}`]: photoURL ?? deleteField(),
  });
}

/**
 * Fans an avatar change out to every squad the user belongs to (bounded by
 * maxSquads — 3 free / 7 pro — and only fires on the rare "changed my
 * photo" event), so a stale avatar doesn't resurface when a different squad
 * later becomes active.
 */
export async function propagatePhotoToMySquads(
  mySquads: SquadWithId[],
  userId: string,
  photoURL: string
): Promise<void> {
  await Promise.all(
    mySquads.map((squad) => updateSquadMemberPhoto(squad.id, userId, photoURL))
  );
}

/**
 * Host-set deck filters, shared with every member through the live listener
 * (decks must stay identical for consensus). Host-only is enforced in the UI;
 * server-side enforcement rides the squads update rule (MVP posture).
 */
export async function updateSquadFilters(
  squadId: string,
  filters: VenueFilters
): Promise<void> {
  await updateDoc(doc(db, 'squads', squadId), { filters });
}

/**
 * Pro Rewind: removes the user's right-swipe from the squad's likes map so a
 * rewound card can't produce a phantom consensus match.
 */
export async function removeSquadLike(
  squadId: string,
  venueId: string,
  userId: string
): Promise<void> {
  await updateDoc(doc(db, 'squads', squadId), {
    [`likes.${venueId}`]: arrayRemove(userId),
  });
}

/**
 * Records a right-swipe for the squad and reports whether it completed
 * consensus. The returned flag serves the swiper's immediate UI; the
 * authoritative match signal for ALL members is the live listener, which sees
 * the same likes map update.
 */
export async function recordSquadSwipe(
  squadId: string,
  venueId: string,
  userId: string
): Promise<{ isMatch: boolean }> {
  const ref = doc(db, 'squads', squadId);
  await updateDoc(ref, { [`likes.${venueId}`]: arrayUnion(userId) });

  const snapshot = await getDoc(ref);
  if (!snapshot.exists()) return { isMatch: false };
  return { isMatch: isVenueMatched(snapshot.data() as Squad, venueId) };
}
