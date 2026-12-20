// Link my night (MEMORY_MAP_WRAPPED_PLAN.md, step 14): a QR code swaps photos
// with one person for one night. The invite is deleted by the scan, so a
// photographed or forwarded code can't link a third person.
import * as Crypto from 'expo-crypto';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from '../firebase/config';
import { nightKeyOf } from '../deck/time';
import { confirmed } from './memoryService';
import { friendshipIdFor, type FirestoreTimestamp } from '../types';

export interface NightLink {
  id: string;
  users: string[];
  nightKey: string;
  token: string;
  createdAt: FirestoreTimestamp | null; // null until the server timestamp lands
}

// The rules allow 10 minutes; 8 leaves room for a phone clock that runs fast.
const INVITE_MS = 8 * 60 * 1000;

export class NightLinkError extends Error {}

export const nightUrlFor = (token: string) => `barhop://night/${token}`;

export function nightTokenFrom(url: string | null): string | null {
  return url?.match(/^barhop:\/\/night\/([0-9a-f-]{36})$/i)?.[1] ?? null;
}

export async function createNightInvite(uid: string): Promise<{ token: string; expiresAt: number }> {
  const token = Crypto.randomUUID();
  const now = Date.now();
  const expiresAt = now + INVITE_MS;
  await confirmed(setDoc(doc(db, 'nightInvites', token), {
    ownerId: uid,
    nightKey: nightKeyOf(now),
    expiresAt: Timestamp.fromMillis(expiresAt),
  }));
  return { token, expiresAt };
}

/** Links me with the invite's owner for tonight. Throws NightLinkError with a user-facing message. */
export async function acceptNightInvite(uid: string, token: string): Promise<void> {
  const inviteRef = doc(db, 'nightInvites', token);
  const invite = (await getDoc(inviteRef)).data() as
    | { ownerId: string; nightKey: string; expiresAt: Timestamp }
    | undefined;
  const now = Date.now();
  if (!invite || invite.nightKey !== nightKeyOf(now) || invite.expiresAt.toMillis() <= now) {
    throw new NightLinkError('That code has expired or was already used. Ask them for a new one.');
  }
  if (invite.ownerId === uid) throw new NightLinkError("That's your own code!");

  const linkRef = doc(db, 'nightLinks', `${friendshipIdFor(uid, invite.ownerId)}_${invite.nightKey}`);
  if ((await getDoc(linkRef)).exists()) return; // already linked tonight
  const batch = writeBatch(db);
  batch.set(linkRef, {
    users: [uid, invite.ownerId].sort(),
    nightKey: invite.nightKey,
    token,
    createdAt: serverTimestamp(),
  });
  batch.delete(inviteRef);
  await confirmed(batch.commit());
}

export async function unlinkNight(linkId: string): Promise<void> {
  await confirmed(deleteDoc(doc(db, 'nightLinks', linkId)));
}

const myLinks = (uid: string) => query(collection(db, 'nightLinks'), where('users', 'array-contains', uid));

/** Removes every night link between two people (used by Block). */
export async function unlinkEverywhere(uid: string, theirUid: string): Promise<void> {
  const snapshot = await getDocs(myLinks(uid));
  await Promise.all(
    snapshot.docs
      .filter((d) => (d.data().users as string[]).includes(theirUid))
      .map((d) => deleteDoc(d.ref))
  );
}

/** My links, newest night first. */
export function listenToNightLinks(uid: string, onChange: (links: NightLink[]) => void): Unsubscribe {
  return onSnapshot(
    myLinks(uid),
    (snapshot) =>
      onChange(
        snapshot.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<NightLink, 'id'>) }))
          .sort((a, b) => b.nightKey.localeCompare(a.nightKey))
      ),
    (error) => {
      console.warn('[nightLinkService] link listener failed:', error);
      onChange([]);
    }
  );
}
