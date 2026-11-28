// Engine vocabulary: vibe modes, mode weights, night-arc table, next-stop
// successors. PURE. Owner: A (ENGINE). Only VIBE_MODES is a cross-owner contract.

import type { HourBand, VibeMode, VibeModeMeta } from './types';

/** "Tune my deck" modes in display order. Balanced (null) is rendered by the sheet, not listed here. */
export const VIBE_MODES: readonly VibeModeMeta[] = [
  { id: 'chill', label: 'Chill drinks', icon: 'wine-outline' },
  { id: 'dinner', label: 'Dinner first', icon: 'restaurant-outline' },
  { id: 'bigNight', label: 'Big night', icon: 'flash-outline' },
  { id: 'date', label: 'Date night', icon: 'heart-outline' },
  { id: 'boys', label: "Boys' night", icon: 'beer-outline' },
  { id: 'girls', label: "Girls' night", icon: 'sparkles-outline' },
  { id: 'sunrise', label: 'Until Sunrise', icon: 'sunny-outline' },
  { id: 'lgbtq', label: 'LGBTQ+', icon: 'color-palette-outline' },
];

export const ADULT_CATEGORY = 'adult entertainment';

export const BAND_INDEX: Record<HourBand, number> = {
  day: 0,
  sundowner: 1,
  evening: 2,
  late: 3,
  afterhours: 4,
};

/** Night arc per category: [day, sundowner, evening, late, afterhours]. */
export const ARC: Record<string, readonly number[]> = {
  restaurant: [0.7, 0.7, 0.9, 0.2, 0.05],
  club: [0.05, 0.15, 0.35, 0.85, 0.8],
  rooftop: [0.45, 0.9, 0.7, 0.4, 0.1],
  bar: [0.3, 0.7, 0.85, 0.7, 0.3],
  pub: [0.5, 0.75, 0.8, 0.5, 0.15],
  lounge: [0.25, 0.65, 0.85, 0.65, 0.3],
  'cocktail bar': [0.2, 0.7, 0.9, 0.7, 0.25],
  'wine bar': [0.35, 0.85, 0.85, 0.4, 0.05],
  'live music': [0.15, 0.4, 0.85, 0.75, 0.3],
  'sports bar': [0.55, 0.7, 0.8, 0.5, 0.1],
  [ADULT_CATEGORY]: [0.02, 0.1, 0.4, 0.85, 0.7],
};

/** Weekend lift per band (multiplier, capped at 1): nights run later Thu–Sat. */
export const WEEKEND_LIFT: readonly number[] = [1, 1, 1.05, 1.15, 1.2];

/** Mode fit per category. No mode lifts adult entertainment (also enforced in factors). */
export const MODE_WEIGHTS: Record<Exclude<VibeMode, 'lgbtq'>, Record<string, number>> = {
  chill: { lounge: 1, 'wine bar': 1, rooftop: 1, pub: 1, club: -0.8 },
  dinner: { restaurant: 1, 'wine bar': 0.6, rooftop: 0.4 },
  bigNight: { club: 1, bar: 0.6, 'live music': 0.5 },
  date: { 'cocktail bar': 1, 'wine bar': 1, rooftop: 0.8, restaurant: 0.7, 'sports bar': -0.7 },
  boys: { 'sports bar': 1, pub: 0.8, bar: 0.6 },
  girls: { 'cocktail bar': 1, rooftop: 0.8, lounge: 0.7, club: 0.5 },
  sunrise: { club: 1 },
};

/** Late-close bonus: closesAtMin is minutes after the night's noon (840 = 02:00, 960 = 04:00). */
export const LATE_CLOSE_BONUS: Partial<Record<VibeMode, { atMin: number; bonus: number }>> = {
  bigNight: { atMin: 840, bonus: 0.3 },
  sunrise: { atMin: 960, bonus: 0.6 },
};

/** Natural next stops after a venue of each category. Never adult entertainment. */
export const SUCCESSORS: Record<string, readonly string[]> = {
  restaurant: ['cocktail bar', 'wine bar', 'rooftop', 'lounge'],
  bar: ['club', 'live music'],
  pub: ['bar', 'sports bar', 'live music'],
  'sports bar': ['pub', 'bar', 'club'],
  'cocktail bar': ['club', 'lounge', 'rooftop', 'live music'],
  'wine bar': ['cocktail bar', 'lounge', 'restaurant'],
  rooftop: ['cocktail bar', 'club', 'lounge'],
  lounge: ['club', 'cocktail bar'],
  'live music': ['bar', 'club', 'cocktail bar'],
  club: ['club', 'bar', 'lounge'],
};

/** Plural display names for the taste chip ("Because you like rooftops"). */
export const CATEGORY_PLURALS: Record<string, string> = {
  bar: 'bars',
  club: 'clubs',
  lounge: 'lounges',
  pub: 'pubs',
  'cocktail bar': 'cocktail bars',
  'wine bar': 'wine bars',
  rooftop: 'rooftops',
  'live music': 'live music',
  restaurant: 'restaurants',
  'sports bar': 'sports bars',
};
