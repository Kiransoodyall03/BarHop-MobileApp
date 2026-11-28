// Timelines for the NOPE / YEAH swipe effects, as pure worklet maths.
//
// A burst runs a slot's `t` from 0 to 1 when a swipe commits (gesture release
// or button press). The card flies off in 240 ms; at that moment the deck
// hands the burst from the "current" slot to the "leftover" slot without
// changing `t`, so the look below is continuous across the hand-off.
//
// Worklet functions here are turned into constants by the worklets Babel
// plugin (no hoisting, closures captured at definition), so every worklet
// must come after the constants and helpers it uses.

/** [time, value] keyframes, in time order. */
export type Track = readonly (readonly [number, number])[];

/** Px of drag before an effect starts to show. Matches the deck pan's activeOffsetX. */
export const DRAG_START = 16;
/** NOPE burst length (ms). */
export const NOPE_MS = 640;
/** YEAH burst length (ms). */
export const YEAH_MS = 760;
/** How quickly a leftover burst fades when a new touch or swipe starts (ms). */
export const LEFTOVER_FADE_MS = 120;
/** Drag-driven opacity tops out here, so the 0.85 commit pop is visible. */
export const DRAG_OPACITY = 0.65;
/** Opacity of the commit pop. */
export const POP_OPACITY = 0.85;
/** The NOPE art is drawn at this scale and only ever scaled down (never blurred). */
export const NOPE_MAX_SCALE = 1.34;
/** The YEAH word is drawn at this scale and only ever scaled down. */
export const YEAH_MAX_SCALE = 1.32;

/**
 * Keyframe sampler with smoothstep easing between keys (worklet). A local copy
 * of the tutorial's `sample` so the deck never imports from src/tutorial.
 */
export function sample(track: Track, time: number): number {
  'worklet';
  const last = track.length - 1;
  if (time <= track[0][0]) return track[0][1];
  if (time >= track[last][0]) return track[last][1];
  let i = 1;
  while (time > track[i][0]) i += 1;
  const t0 = track[i - 1][0];
  const v0 = track[i - 1][1];
  const t1 = track[i][0];
  const v1 = track[i][1];
  if (t1 === t0) return v1;
  const p = (time - t0) / (t1 - t0);
  return v0 + (v1 - v0) * (p * p * (3 - 2 * p));
}

/**
 * `sample()` with the first key's value replaced by `from`, so a burst eases
 * out of wherever the drag left it. Tracks used with this start at time 0.
 */
export function sampleFrom(track: Track, from: number, time: number): number {
  'worklet';
  const t1 = track[1][0];
  const v1 = track[1][1];
  if (time >= t1) return sample(track, time);
  const p = time / t1;
  return from + (v1 - from) * (p * p * (3 - 2 * p));
}

// t = 0 when the swipe commits; the card lands (and hands off) at 240 ms,
// which is t = 0.375 for NOPE and t ≈ 0.32 for YEAH.

/** NOPE: up to 85% by ~120 ms, held, fading from ~360 ms. */
export const NOPE_OPACITY: Track = [[0, 0], [0.19, POP_OPACITY], [0.56, POP_OPACITY], [1, 0]];
/** NOPE: pops to 1.2 as the card clears, settles, then grows while it fades. */
export const NOPE_SCALE: Track = [
  [0, 1], [0.19, 1], [0.36, 1.2], [0.48, 1.08], [0.56, 1.1], [1, NOPE_MAX_SCALE],
];
/** NOPE: px of upward drift. */
export const NOPE_RISE: Track = [[0, 0], [0.36, -10], [0.56, -12], [1, -30]];
/** YEAH word: up to 85% by ~120 ms, held, fading from ~460 ms. */
export const YEAH_OPACITY: Track = [[0, 0], [0.16, POP_OPACITY], [0.6, POP_OPACITY], [1, 0]];
/** YEAH word: pops to 1.24, settles, then grows while it fades. */
export const YEAH_SCALE: Track = [
  [0, 1], [0.16, 1], [0.3, 1.24], [0.4, 1.08], [0.6, 1.12], [1, YEAH_MAX_SCALE],
];
/** YEAH word: px of upward drift. */
export const YEAH_RISE: Track = [[0, 0], [0.3, -10], [0.6, -14], [1, -32]];
/** YEAH flames: flare to full height by ~170 ms, then die down by the end. */
export const FLAME_HEIGHT: Track = [[0, 0], [0.22, 1], [0.36, 0.9], [0.6, 0.95], [1, 0]];

/** Opacity while dragging, from drag progress 0..1 (eases out, tops out at DRAG_OPACITY). */
export const dragOpacity = (p: number) => {
  'worklet';
  return DRAG_OPACITY * p * (2 - p);
};
/** Scale while dragging, from drag progress 0..1. */
export const dragScale = (p: number) => {
  'worklet';
  return 0.86 + 0.14 * p;
};
/** Flame height while dragging, from drag progress 0..1 (up to 0.72 of full height). */
export const dragFlame = (p: number) => {
  'worklet';
  const q = 1 - p;
  return 0.72 * (1 - q * q * q);
};

/**
 * [opacity, scale, riseY] for a NOPE slot. `t` ≥ 1 means no burst, so the
 * drag progress `drag` drives it. Scale is in "real" units; divide by
 * NOPE_MAX_SCALE when applying it to the max-size art box.
 */
export function nopeLook(
  t: number,
  seed: number,
  kill: number,
  drag: number
): [number, number, number] {
  'worklet';
  if (t >= 1) return [dragOpacity(drag), dragScale(drag), 0];
  return [
    sampleFrom(NOPE_OPACITY, dragOpacity(seed), t) * kill,
    sampleFrom(NOPE_SCALE, dragScale(seed), t),
    sample(NOPE_RISE, t),
  ];
}

/** [opacity, scale, riseY] for the YEAH word. Same conventions as `nopeLook`. */
export function yeahLook(
  t: number,
  seed: number,
  kill: number,
  drag: number
): [number, number, number] {
  'worklet';
  if (t >= 1) return [dragOpacity(drag), dragScale(drag), 0];
  return [
    sampleFrom(YEAH_OPACITY, dragOpacity(seed), t) * kill,
    sampleFrom(YEAH_SCALE, dragScale(seed), t),
    sample(YEAH_RISE, t),
  ];
}

/** Flame bed height (0..1) for a YEAH slot. Same conventions as `nopeLook`. */
export function flameLevel(t: number, seed: number, kill: number, drag: number): number {
  'worklet';
  return t >= 1 ? dragFlame(drag) : sampleFrom(FLAME_HEIGHT, dragFlame(seed), t) * kill;
}
