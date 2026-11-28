import React, { useEffect, type PropsWithChildren } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

// Every demo is driven by ONE clock that runs 0 → 1 and repeats. Each moving
// part is described as a keyframe track against that clock, so a whole demo is
// choreographed declaratively and stays in sync without JS timers.

/** [time on the 0–1 loop clock, value] pairs, in time order. */
export type Track = readonly (readonly [number, number])[];

/** Value of a track at `time`, easing in and out of every keyframe. */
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
 * How long a step that has just stopped being current keeps its last frame
 * before rewinding. Long enough for the page to finish sliding off screen, so
 * nothing visibly snaps back while it is still in view.
 */
export const PARK_DELAY_MS = 500;

/**
 * The loop clock for a demo. Runs only while its step is the current one. With
 * Reduce Motion on it holds a single representative frame (`stillAt`) instead
 * of animating.
 */
export function useLoop(active: boolean, durationMs: number, stillAt = 0.9): SharedValue<number> {
  const clock = useSharedValue(0);
  const reduced = useReducedMotion();

  useEffect(() => {
    cancelAnimation(clock);
    if (reduced) {
      clock.value = stillAt;
      return;
    }
    if (!active) {
      const timer = setTimeout(() => {
        clock.value = 0;
      }, PARK_DELAY_MS);
      return () => clearTimeout(timer);
    }
    clock.value = 0;
    clock.value = withRepeat(
      withTiming(1, { duration: durationMs, easing: Easing.linear }),
      -1,
      false
    );
    return () => cancelAnimation(clock);
  }, [active, clock, durationMs, reduced, stillAt]);

  return clock;
}

interface KeyedProps extends PropsWithChildren {
  clock: SharedValue<number>;
  opacity?: Track;
  x?: Track;
  y?: Track;
  scale?: Track;
  /** Degrees. */
  rotate?: Track;
  style?: StyleProp<ViewStyle>;
}

/**
 * A view animated by keyframe tracks. Any transform track replaces a static
 * `transform` in `style`, so put fixed rotations on a child instead.
 */
export function Keyed({ clock, opacity, x, y, scale, rotate, style, children }: KeyedProps) {
  const moves = !!(x || y || scale || rotate);

  const animated = useAnimatedStyle(() => {
    const time = clock.value;
    const alpha = opacity ? sample(opacity, time) : 1;
    if (!moves) return { opacity: alpha };
    return {
      opacity: alpha,
      transform: [
        { translateX: x ? sample(x, time) : 0 },
        { translateY: y ? sample(y, time) : 0 },
        { scale: scale ? sample(scale, time) : 1 },
        { rotate: `${rotate ? sample(rotate, time) : 0}deg` },
      ],
    };
  });

  return <Animated.View style={[style, animated]}>{children}</Animated.View>;
}

/** Fades in at `at`, holds, then fades out just before the loop restarts. */
export function appear(at: number, fade = 0.04, until = 0.94): Track {
  return [
    [at, 0],
    [at + fade, 1],
    [until, 1],
    [until + 0.04, 0],
  ];
}

/** Scale track for something that lands with a small overshoot. */
export function popScale(at: number): Track {
  return [
    [at, 0.5],
    [at + 0.035, 1.14],
    [at + 0.07, 1],
  ];
}

/** Slides up into place from `distance` px below. */
export function rise(at: number, distance = 12): Track {
  return [
    [at, distance],
    [at + 0.06, 0],
  ];
}

/** One quick press-and-release swell. */
export function pulse(at: number, peak = 1.28): Track {
  return [
    [at, 1],
    [at + 0.035, peak],
    [at + 0.1, 1],
  ];
}
