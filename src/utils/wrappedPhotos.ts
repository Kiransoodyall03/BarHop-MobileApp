// Which of your own photos fill Wrapped's photo pages: the solo page, the crew
// page (a main shot plus 3 to swipe through) and the collage. Pure, so the
// deck-sim run checks it.

export type People = 'solo' | 'crew';

export interface RankablePhoto {
  memoryId: string;
  nightKey: string;
  likeCount: number;
  /** Chosen when posting ("Just me" / "With my crew"); absent on untagged photos. */
  people?: People;
}

export const SWIPE_MAX = 4; // the main image + 3 to swipe through
export const COLLAGE_MAX = 9;
export const COLLAGE_MIN = 3; // fewer isn't a collage

/** First and last nightKey of a period. The annual Wrapped covers 1 Jan to 8 Dec, as publishWrapped does. */
export function periodNightRange(period: string): [string, string] {
  return period.length === 4 ? [`${period}-01-01`, `${period}-12-08`] : [`${period}-01`, `${period}-31`];
}

/** Best first: most likes, then the newest night, then a stable id order. */
export function photoPages<T extends RankablePhoto>(photos: T[]): { solo: T[]; crew: T[]; collage: T[] } {
  const best = [...photos].sort(
    (a, b) => b.likeCount - a.likeCount || b.nightKey.localeCompare(a.nightKey) || a.memoryId.localeCompare(b.memoryId),
  );
  return {
    solo: best.filter((p) => p.people === 'solo').slice(0, SWIPE_MAX),
    crew: best.filter((p) => p.people === 'crew').slice(0, SWIPE_MAX),
    collage: best.length >= COLLAGE_MIN ? best.slice(0, COLLAGE_MAX) : [],
  };
}
