// Fixed colours for the NOPE / YEAH swipe effects. They are the same in both
// themes on purpose: the art is drawn over venue photos, never over a themed
// surface, so it follows the photo-chrome rule (like the card scrim and the
// verified badge) instead of using theme tokens.

/** Cartoon outline shared by every piece of effect art. */
export const OUTLINE = '#2A0D07';

/** NOPE: the X. */
export const NOPE_RED = '#FF3B4E';
/** NOPE: the word's drop shadow. */
export const NOPE_DEEP = '#B3122A';
/** NOPE: the highlight streaks on the X. */
export const NOPE_SHINE = '#FFB3BC';
/** NOPE: the word's fill. */
export const NOPE_WORD = '#FFFFFF';

/** YEAH: the word's fill gradient as [offset, colour] stops, top to bottom. */
export const YEAH_FILL_STOPS = [
  [0, '#FFF7CF'],
  [0.55, '#FFD23F'],
  [1, '#FF8A1E'],
] as const;
/** YEAH: the word's drop shadow. */
export const YEAH_SHADOW = '#D7261E';

/** A flame tongue's four colours, outermost first: outer, mid, inner, core. */
export type FlamePalette = readonly [string, string, string, string];
/** Front row of flames: the hotter palette, so it reads in front of the back row. */
export const FLAME_FRONT = ['#E8361C', '#FF8C1A', '#FFD43B', '#FFF5C4'] as const satisfies FlamePalette;
/** Back row of flames. */
export const FLAME_BACK = ['#C42417', '#F2661A', '#FFB52E', '#FFE38A'] as const satisfies FlamePalette;
