import {
  addDoc,
  collection,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  doc,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from '../firebase/config';
import { sendSquadChatNotification } from './pushService';
import type { Squad, SquadMessage } from '../types';

export const MAX_MESSAGE_LENGTH = 500; // mirrored in firestore.rules
const PAGE_SIZE = 100;

/** Newest first (the chat list is inverted). */
export function listenToMessages(
  squadId: string,
  callback: (messages: SquadMessage[]) => void
): Unsubscribe {
  const q = query(
    collection(db, 'squads', squadId, 'messages'),
    orderBy('createdAt', 'desc'),
    limit(PAGE_SIZE)
  );
  return onSnapshot(
    q,
    (snap) =>
      callback(
        snap.docs.map((d) => ({
          id: d.id,
          ...(d.data({ serverTimestamps: 'estimate' }) as Omit<SquadMessage, 'id'>),
        }))
      ),
    // Keep what's on screen: a dropped connection must not look like an empty chat.
    (error) => console.warn('[chatService] messages listener error:', error)
  );
}

/** Sticker/GIF/bubble fields; the server rejects Pro ones from free senders. */
export type MessageExtras = Pick<SquadMessage, 'kind' | 'sticker' | 'gifUrl' | 'gifW' | 'gifH' | 'bubble'>;

export async function sendMessage(
  squadId: string,
  squad: Squad,
  senderId: string,
  senderName: string,
  text: string,
  venue?: { id: string; name: string },
  extras: MessageExtras = {}
): Promise<void> {
  const trimmed = text.trim().slice(0, MAX_MESSAGE_LENGTH);
  const kind = extras.kind;
  if (!trimmed && !venue && kind !== 'sticker' && kind !== 'gif') return;
  // Firestore rejects undefined values, so only defined extras are written. Plain
  // text/venue messages stay kind-less so they still pass the pre-Pro-layer ruleset.
  const defined = Object.fromEntries(Object.entries(extras).filter(([, v]) => v !== undefined));
  await addDoc(collection(db, 'squads', squadId, 'messages'), {
    senderId,
    senderName,
    text: trimmed,
    ...(venue ? { venueId: venue.id, venueName: venue.name } : {}),
    ...defined,
    createdAt: serverTimestamp(),
  });
  const tokens = squad.members
    .filter((uid) => uid !== senderId)
    .map((uid) => squad.memberPushTokens?.[uid])
    .filter((t): t is string => !!t);
  const body =
    kind === 'sticker'
      ? 'sent a sticker'
      : kind === 'gif'
        ? 'sent a GIF'
        : venue
          ? `📍 ${venue.name}${trimmed ? ` — ${trimmed}` : ''}`
          : trimmed;
  void sendSquadChatNotification(tokens, senderName, body, squadId);
}

/** Keeps this member's push token on the squad doc current (own key only). */
export async function syncSquadPushToken(
  squadId: string,
  squad: Squad,
  userId: string,
  token: string | null | undefined
): Promise<void> {
  if (!token || squad.memberPushTokens?.[userId] === token) return;
  await updateDoc(doc(db, 'squads', squadId), { [`memberPushTokens.${userId}`]: token });
}
