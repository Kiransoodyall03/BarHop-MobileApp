// Memory Map photos (MEMORY_MAP_WRAPPED_PLAN.md, steps 8, 10-13).
// Every query pins the fields its rule checks: Firestore rules never filter
// results, so a query that leaves one out is denied whole.
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type QueryConstraint,
  type Unsubscribe,
} from 'firebase/firestore';
import { deleteObject, getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { httpsCallable } from 'firebase/functions';
import { db, functions, storage } from '../firebase/config';
import { prepareAvatar, readAsBlob } from './avatarService';
import { flushVisitQueue } from './visitService';
import type { MemoryDoc } from './recapService';
import type { People } from '../utils/wrappedPhotos';
import type { FirestoreTimestamp, FriendProfileSnapshot } from '../types';

export type Visibility = MemoryDoc['visibility'];

export interface Memory extends MemoryDoc {
  id: string;
  ownerName: string;
  ownerPhoto: string | null;
  squadId?: string;
  createdAt: FirestoreTimestamp | null; // null until the server timestamp lands
}

export const VISIBILITY_OPTIONS: { value: Visibility; label: string; hint: string }[] = [
  { value: 'public', label: 'Public', hint: 'Anyone on BarHop can see it on the map and like it.' },
  { value: 'friends', label: 'Friends', hint: 'Your BarHop friends, and anyone you link tonight with.' },
  { value: 'squad', label: 'Squad', hint: 'Your active squad, and anyone you link tonight with.' },
  { value: 'private', label: 'Private', hint: 'Only you. It never appears on a shared card.' },
];

const PHOTO_WIDTH = 1080;
const WRITE_TIMEOUT_MS = 15_000;
const UPLOAD_TIMEOUT_MS = 60_000;
const SIDES = ['back', 'front'] as const;

/** A new memory id. Keep it across retries, so a retry can't post twice. */
export const newMemoryId = () => doc(collection(db, 'memories')).id;

const fileRef = (uid: string, visibility: Visibility, id: string, side: 'back' | 'front') =>
  ref(storage, `memories/${uid}/${visibility}/${id}_${side}.jpg`);

// Files can be created but never overwritten, so a retry of an upload that
// already landed is refused: then the existing file is the one we want.
async function uploadOnce(target: ReturnType<typeof fileRef>, blob: Blob): Promise<string> {
  try {
    await uploadBytes(target, blob, { contentType: 'image/jpeg' });
  } catch (error) {
    return getDownloadURL(target).catch(() => {
      throw error;
    });
  }
  return getDownloadURL(target);
}

/**
 * A Firestore write only settles once the server confirms it, so offline it
 * would hang. After a timeout ('deadline-exceeded') the write is still queued
 * and can land later.
 */
export function confirmed<T>(write: Promise<T>, ms = WRITE_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error('timeout'), { code: 'deadline-exceeded' })), ms);
  });
  return Promise.race([write, timeout]).finally(() => clearTimeout(timer));
}

// Waits for both sides even when one fails, so a discard straight after
// doesn't miss a file that was still uploading.
// shortcut: an upload that lands after the timeout and a discard stays as an unlinked file, sweep orphans server-side if they add up.
async function uploadBoth(upload: (side: 'back' | 'front') => Promise<string>): Promise<string[]> {
  const uploads = SIDES.map((side) => confirmed(upload(side), UPLOAD_TIMEOUT_MS));
  await Promise.allSettled(uploads);
  return Promise.all(uploads);
}

// The rules accept only this user's own avatar file or a Google account photo.
function allowedOwnerPhoto(uid: string, url: string | null): string | null {
  const ok = url && (url.includes(`/o/avatars%2F${uid}.jpg?`) || url.startsWith('https://lh3.googleusercontent.com/'));
  return ok ? url : null;
}

/** Uploads both shots, then writes the memory. Safe to call again with the same id. */
export async function postMemory(input: {
  id: string;
  uid: string;
  owner: FriendProfileSnapshot;
  venueKey: string;
  venueName: string;
  nightKey: string;
  backUri: string;
  frontUri: string;
  visibility: Visibility;
  squadId: string | null;
  people: People;
}): Promise<void> {
  const { id, uid, visibility } = input;
  await flushVisitQueue(); // the create rule needs the visit to exist
  const [backUrl, frontUrl] = await uploadBoth(async (side) => {
    const uri = await prepareAvatar(side === 'back' ? input.backUri : input.frontUri, PHOTO_WIDTH);
    return uploadOnce(fileRef(uid, visibility, id, side), await readAsBlob(uri));
  });
  const memory: Omit<Memory, 'id' | 'createdAt'> = {
    ownerId: uid,
    ownerName: input.owner.displayName.slice(0, 100),
    ownerPhoto: allowedOwnerPhoto(uid, input.owner.photoURL),
    venueKey: input.venueKey,
    venueName: input.venueName.slice(0, 128),
    backUrl,
    frontUrl,
    visibility,
    ...(visibility === 'squad' && input.squadId ? { squadId: input.squadId } : {}),
    nightKey: input.nightKey,
    likeCount: 0,
    hidden: false,
    people: input.people,
  };
  const target = doc(db, 'memories', id);
  try {
    await confirmed(setDoc(target, { ...memory, createdAt: serverTimestamp() }));
  } catch (error) {
    // An earlier attempt that timed out here may have landed since; then this one is refused.
    const landed = await getDoc(target).then((s) => s.exists() && !s.metadata.hasPendingWrites).catch(() => false);
    if (!landed) throw error;
  }
}

/**
 * Throws away a post that failed part-way. The doc delete is queued behind any
 * create still waiting for signal, so a discarded photo can't appear later.
 */
export function discardPost(uid: string, id: string, visibility: Visibility): void {
  deleteDoc(doc(db, 'memories', id)).catch(() => undefined); // refused when there is no doc, which is fine
  for (const side of SIDES) deleteObject(fileRef(uid, visibility, id, side)).catch(() => undefined);
}

/** Deletes a photo's files and its doc. */
export async function deleteMemory(uid: string, id: string): Promise<void> {
  // Files first: a doc deleted on its own would leave the image online at its
  // link. Every folder, because an interrupted setVisibility can leave a copy behind.
  await Promise.all(
    VISIBILITY_OPTIONS.flatMap(({ value }) =>
      SIDES.map((side) =>
        deleteObject(fileRef(uid, value, id, side)).catch((error) => {
          if ((error as { code?: string }).code !== 'storage/object-not-found') throw error;
        })
      )
    )
  );
  await confirmed(deleteDoc(doc(db, 'memories', id)));
}

// Photos whose last move hasn't finished. Moving one back too soon would let
// the first move's clean-up delete the files the photo had just returned to.
const moving = new Set<string>();

/** Copies the files to the new folder, updates the doc, then deletes the old files, so old links stop working. */
export async function setVisibility(memory: Memory, visibility: Visibility, squadId: string | null): Promise<void> {
  if (visibility === memory.visibility) return;
  const { id, ownerId } = memory;
  if (moving.has(id)) throw new Error('The last change to this photo is still saving');
  moving.add(id);
  let write: Promise<void>;
  try {
    const [backUrl, frontUrl] = await uploadBoth(async (side) =>
      uploadOnce(fileRef(ownerId, visibility, id, side), await readAsBlob(side === 'back' ? memory.backUrl : memory.frontUrl))
    );
    write = updateDoc(doc(db, 'memories', id), {
      visibility,
      backUrl,
      frontUrl,
      squadId: visibility === 'squad' && squadId ? squadId : deleteField(),
    });
  } catch (error) {
    moving.delete(id);
    throw error;
  }
  // Tied to the write, not to the timeout below: a write that lands late must still take the old files offline.
  // shortcut: an old file that fails to delete twice, or an app killed right here, leaves it online at its old link until the photo is deleted.
  write
    .then(() =>
      Promise.all(
        SIDES.map((side) => {
          const old = fileRef(ownerId, memory.visibility, id, side);
          return deleteObject(old)
            .catch(() => deleteObject(old))
            .catch((error) => console.warn('[memoryService] old file not deleted:', error));
        })
      )
    )
    .catch(() => undefined) // a refused write is reported below
    .finally(() => moving.delete(id));
  await confirmed(write);
}

// ── Listeners ──────────────────────────────────────────────────────────────

function listen(constraints: QueryConstraint[], onChange: (memories: Memory[]) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'memories'), ...constraints),
    (snapshot) => onChange(snapshot.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Memory, 'id'>) }))),
    (error) => {
      // Normal when access just ended (unfriended, left the squad, unlinked).
      console.warn('[memoryService] photo listener failed:', error);
      onChange([]);
    }
  );
}

const newest = (max: number) => [orderBy('createdAt', 'desc'), limit(max)];

const publicOnly = () => [where('visibility', '==', 'public'), where('hidden', '==', false)];

/** One venue's public photos, live. */
export const listenToPublic = (onChange: (m: Memory[]) => void, venueKey: string) =>
  listen([...publicOnly(), where('venueKey', '==', venueKey), ...newest(100)], onChange);

export const PUBLIC_TTL_MS = 5 * 60_000;
let publicCache: { at: number; photos: Promise<Memory[]> } | null = null;

/**
 * The newest public photos anywhere, read once and shared for 5 minutes. Live, every
 * open map would pay for every new photo and like in the country.
 * shortcut: 100 nationwide, so a busy city can push another off the map; store a city on each photo before a second one is busy.
 */
export function fetchPublic(): Promise<Memory[]> {
  if (publicCache && Date.now() - publicCache.at < PUBLIC_TTL_MS) return publicCache.photos;
  const entry = { at: Date.now(), photos: readPublic() };
  publicCache = entry;
  entry.photos.catch(() => {
    if (publicCache === entry) publicCache = null;
  });
  return entry.photos;
}

async function readPublic(): Promise<Memory[]> {
  const snapshot = await getDocs(query(collection(db, 'memories'), ...publicOnly(), ...newest(100)));
  // Offline, getDocs answers from an empty cache instead of failing.
  if (snapshot.empty && snapshot.metadata.fromCache) throw new Error('offline: no photos loaded');
  return snapshot.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Memory, 'id'>) }));
}

// shortcut: one query per friend each time the map opens, move to a feed built on the server if friend lists grow.
export const listenToFriend = (friendUid: string, onChange: (m: Memory[]) => void) =>
  listen([where('ownerId', '==', friendUid), where('visibility', '==', 'friends'), ...newest(20)], onChange);

export const listenToSquad = (squadId: string, onChange: (m: Memory[]) => void) =>
  listen([where('squadId', '==', squadId), where('visibility', '==', 'squad'), ...newest(50)], onChange);

export const listenToMine = (uid: string, onChange: (m: Memory[]) => void) =>
  listen([where('ownerId', '==', uid), ...newest(100)], onChange);

/** One linked person's photos of one visibility from the linked night. */
export const listenToLinked = (
  ownerId: string,
  nightKey: string,
  visibility: Exclude<Visibility, 'private'>,
  onChange: (m: Memory[]) => void
) => listen([where('ownerId', '==', ownerId), where('nightKey', '==', nightKey), where('visibility', '==', visibility)], onChange);

// ── Likes and reports ──────────────────────────────────────────────────────

export async function likedByMe(memoryId: string, uid: string): Promise<boolean> {
  return (await getDoc(doc(db, 'memories', memoryId, 'likes', uid))).exists();
}

/** The like doc and the +-1 go in one batch; the rules check each against the other. */
export async function setLiked(memoryId: string, uid: string, liked: boolean): Promise<void> {
  const likeRef = doc(db, 'memories', memoryId, 'likes', uid);
  const batch = writeBatch(db);
  if (liked) batch.set(likeRef, { createdAt: serverTimestamp() });
  else batch.delete(likeRef);
  batch.update(doc(db, 'memories', memoryId), { likeCount: increment(liked ? 1 : -1) });
  await confirmed(batch.commit());
}

/** Reports a person, in the photo reports' shape: `memoryId` names the account instead of a photo. */
export async function reportPerson(theirUid: string, name: string, uid: string): Promise<void> {
  const reason = Array.from(`Person ${theirUid}, shown as: ${name}`).slice(0, 200).join('');
  await reportMemory(`user~${theirUid}`, uid, reason);
}

export async function reportMemory(memoryId: string, uid: string, reason: string): Promise<void> {
  await confirmed(setDoc(doc(db, 'reports', `${memoryId}_${uid}`), { memoryId, reason, createdAt: serverTimestamp() }));
}

// ── Verification (Didit) ───────────────────────────────────────────────────

/** Live: the webhook writes the doc some seconds after the person finishes. */
export function listenToVerified(uid: string, onChange: (verified: boolean) => void): Unsubscribe {
  return onSnapshot(doc(db, 'verifiedUsers', uid), (s) => onChange(s.exists()), () => onChange(false));
}

/** The page to open, or null when this account is already verified. */
export async function startVerification(): Promise<string | null> {
  const { data } = await httpsCallable<void, { url?: string }>(functions, 'diditSession')();
  return data.url ?? null;
}

// ── Leaderboard ────────────────────────────────────────────────────────────

export interface LeaderboardRow {
  key: string; // a venueKey or a uid
  likes: number;
  name?: string; // people only; venue names come from the local venue list
  photo?: string;
}

export async function readLeaderboard(board: 'venues' | 'users'): Promise<LeaderboardRow[]> {
  return ((await getDoc(doc(db, 'leaderboard', board))).data()?.rows as LeaderboardRow[] | undefined) ?? [];
}
