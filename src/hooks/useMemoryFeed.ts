import { useEffect, useMemo, useRef, useState } from 'react';
import type { Unsubscribe } from 'firebase/firestore';
import {
  listenToFriend,
  listenToLinked,
  listenToMine,
  listenToPublic,
  listenToSquad,
  type Memory,
} from '../services/memoryService';
import { listenToNightLinks, type NightLink } from '../services/nightLinkService';

export interface MemoryFeed {
  public: Memory[];
  friends: Memory[];
  squad: Memory[];
  mine: Memory[];
  linked: Memory[];
}

// shortcut: only the 10 newest night links load, page older ones in if people link more often than that.
const MAX_LINKS = 10;

const subscribers: Record<string, (args: string[], onChange: (m: Memory[]) => void) => Unsubscribe> = {
  public: (_, onChange) => listenToPublic(onChange),
  mine: ([uid], onChange) => listenToMine(uid, onChange),
  friends: ([uid], onChange) => listenToFriend(uid, onChange),
  squad: ([id], onChange) => listenToSquad(id, onChange),
  linked: ([uid, nightKey, visibility], onChange) =>
    listenToLinked(uid, nightKey, visibility as 'public' | 'friends' | 'squad', onChange),
};

/** A photo I may look at: nobody I blocked, and nothing hidden after reports unless it's mine. */
export const isShown = (m: Memory, uid: string | null, blocked: string[]) =>
  m.ownerId === uid || (!m.hidden && !blocked.includes(m.ownerId));

/** Every photo the map can show. Listens only while `active`, and keeps the last result after. */
export function useMemoryFeed({ active, uid, friendUids, squadId, blocked }: {
  active: boolean;
  uid: string | null;
  friendUids: string[];
  squadId: string | null;
  blocked: string[];
}): MemoryFeed {
  const [links, setLinks] = useState<NightLink[]>([]);
  // 'kind:arg:arg' -> that listener's photos.
  const [lists, setLists] = useState<Record<string, Memory[]>>({});
  const subs = useRef<Record<string, Unsubscribe>>({});

  useEffect(() => {
    if (active && uid) return listenToNightLinks(uid, setLinks);
  }, [active, uid]);

  // A string, so a new friends array with the same people doesn't resubscribe.
  const wantedKey = !active || !uid ? '' : [
    'public',
    `mine:${uid}`,
    ...friendUids.map((f) => `friends:${f}`),
    ...(squadId ? [`squad:${squadId}`] : []),
    ...links.slice(0, MAX_LINKS).flatMap((l) => {
      const other = l.users.find((u) => u !== uid);
      return ['public', 'friends', 'squad'].map((v) => `linked:${other}:${l.nightKey}:${v}`);
    }),
  ].join(',');

  useEffect(() => {
    const wanted = new Set(wantedKey ? wantedKey.split(',') : []);
    for (const key of Object.keys(subs.current)) {
      if (wanted.has(key)) continue;
      subs.current[key]();
      delete subs.current[key];
    }
    if (wanted.size === 0) return;
    // Someone unfriended or unlinked takes their photos with them.
    setLists((current) => Object.fromEntries(Object.entries(current).filter(([key]) => wanted.has(key))));
    for (const key of wanted) {
      if (subs.current[key]) continue;
      const [kind, ...args] = key.split(':');
      subs.current[key] = subscribers[kind](args, (photos) => setLists((current) => ({ ...current, [key]: photos })));
    }
  }, [wantedKey]);

  useEffect(() => () => {
    for (const unsubscribe of Object.values(subs.current)) unsubscribe();
    subs.current = {};
  }, []);

  return useMemo(() => {
    const of = (kind: keyof MemoryFeed) =>
      Object.entries(lists)
        .filter(([key]) => key.split(':')[0] === kind)
        .flatMap(([, photos]) => photos)
        .filter((m) => isShown(m, uid, blocked));
    return { public: of('public'), friends: of('friends'), squad: of('squad'), mine: of('mine'), linked: of('linked') };
  }, [lists, uid, blocked]);
}
