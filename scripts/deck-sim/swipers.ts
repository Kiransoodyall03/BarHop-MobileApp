// Seeded simulated swipers: a persona with liked categories decides the verdict
// and how long, and how, it looks at each card first.

import type { SwipeDirection, VenueWithId } from '../../src/types';
import { VENUE_CATEGORIES } from '../../src/types';
import { makeRng, type Rng } from './harness';

export interface CardLook {
  /** Dwell segments in ms; between segments the swiper may pause the app or open the sheet. */
  segments: number[];
  detailOpen: boolean;
  detailMs: number;
  photoTaps: number;
  link: boolean;
  hesitation: boolean;
  caught: boolean;
}

export interface Swiper {
  rng: Rng;
  likes: ReadonlySet<string>;
  likesVenue(venue: VenueWithId): boolean;
  decide(venue: VenueWithId): SwipeDirection;
  look(venue: VenueWithId): CardLook;
}

export function makeSwiper(seed: number, likes?: readonly string[]): Swiper {
  const rng = makeRng(seed);
  const liked = new Set(
    likes ?? rng.shuffle(VENUE_CATEGORIES.filter((c) => c !== 'adult entertainment')).slice(0, rng.int(2, 3))
  );
  const likesVenue = (venue: VenueWithId) =>
    (venue.categories ?? (venue.category ? [venue.category] : [])).some((c) => liked.has(c));
  return {
    rng,
    likes: liked,
    likesVenue,
    decide: (venue) => (rng.chance(likesVenue(venue) ? 0.8 : 0.1) ? 'right' : 'left'),
    look: (venue) => {
      const keen = likesVenue(venue);
      const total = keen ? rng.int(1500, 9000) : rng.int(300, 2500);
      const parts = rng.int(1, 3);
      const segments = Array.from({ length: parts }, () => Math.max(1, Math.round(total / parts)));
      return {
        segments,
        detailOpen: rng.chance(keen ? 0.25 : 0.05),
        detailMs: rng.int(500, 12000),
        photoTaps: rng.chance(0.3) ? rng.int(1, 6) : 0,
        link: rng.chance(keen ? 0.08 : 0.01),
        hesitation: rng.chance(0.06),
        caught: rng.chance(0.03),
      };
    },
  };
}
