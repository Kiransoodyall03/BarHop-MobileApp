import React, { memo } from 'react';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { FLAME_TONGUE_ASPECT, FlameTongueArt } from './art';
import { FLAME_BACK, FLAME_FRONT } from './effectColors';
import { BOIL_STEPS } from './useSwipeEffects';

interface TongueSpec {
  /** Centre x, as a fraction of the bed width. */
  cx: number;
  /** Height, as a fraction of the bed height. */
  r: number;
  mirror: boolean;
  /** Peak sway in degrees. */
  sway: number;
  /** Wobble cycles per boil loop (one loop = BOIL_STEPS poses). */
  rate: number;
  /** Wobble phase offset, as a fraction of a cycle. */
  phase: number;
  /** Back row (drawn first, deeper palette) or front row. */
  back: boolean;
}

// Back row first so the front row is drawn over it. The bases overlap, so the
// bed has no gaps at any height.
const TONGUES: readonly TongueSpec[] = [
  { cx: 0.08, r: 0.8, mirror: false, sway: 3, rate: 1, phase: 0, back: true },
  { cx: 0.34, r: 1, mirror: true, sway: 2.5, rate: 2, phase: 0.35, back: true },
  { cx: 0.63, r: 0.92, mirror: false, sway: 3, rate: 1, phase: 0.62, back: true },
  { cx: 0.92, r: 0.84, mirror: true, sway: 3.5, rate: 2, phase: 0.15, back: true },
  { cx: 0.2, r: 0.6, mirror: true, sway: 4, rate: 3, phase: 0.5, back: false },
  { cx: 0.5, r: 0.7, mirror: false, sway: 3.5, rate: 2, phase: 0.8, back: false },
  { cx: 0.8, r: 0.58, mirror: true, sway: 4, rate: 3, phase: 0.25, back: false },
];

interface TongueProps {
  spec: TongueSpec;
  bedWidth: number;
  bedHeight: number;
  boil: SharedValue<number>;
}

const Tongue = memo(function Tongue({ spec, bedWidth, bedHeight, boil }: TongueProps) {
  const { cx, r, mirror, sway, rate, phase, back } = spec;
  // Whole pixels, so the Svg (which rounds its own size) matches its wrapper.
  const height = Math.max(1, Math.round(r * bedHeight));
  const width = Math.max(1, Math.round(FLAME_TONGUE_ASPECT * height));

  // Reads `boil` only, so it updates at the boil rate (12×/s), not every frame.
  const wobble = useAnimatedStyle(() => {
    const a = 2 * Math.PI * ((rate * boil.value) / BOIL_STEPS + phase);
    return {
      // Rotate THEN scale, about the base (static transformOrigin). No skew:
      // Android drops it. The ±5% here is the only time the art is enlarged.
      transform: [
        { rotate: `${sway * Math.sin(a)}deg` },
        { scaleX: 1 - 0.035 * Math.sin(2 * a + 1) },
        { scaleY: 1 + 0.05 * Math.sin(a + 2.1) },
      ],
    };
  });

  return (
    <Animated.View
      style={[styles.tongue, { left: cx * bedWidth - width / 2, width, height }, wobble]}
    >
      <FlameTongueArt
        width={width}
        height={height}
        mirror={mirror}
        palette={back ? FLAME_BACK : FLAME_FRONT}
      />
    </Animated.View>
  );
});

export interface FlameBedProps {
  /** Flame height: 0 = hidden, 1 = full height. */
  level: SharedValue<number>;
  /** Boil pose, an integer 0..BOIL_STEPS-1 (e.g. SwipeFx.boil). */
  boil: SharedValue<number>;
  /** Bed width in px at full height. */
  width: number;
  /** Bed height in px at full height. */
  height: number;
  /** Positioning only (e.g. absolute + left + bottom). The bed animates its own transform and opacity. */
  style?: StyleProp<ViewStyle>;
}

/**
 * A row of seven cartoon flame tongues that grows up from its bottom edge as
 * `level` rises. Tongues are drawn at full size and only scaled down. Works
 * standalone: the deck and the tutorial drive it from their own clocks.
 */
export const FlameBed = memo(function FlameBed({
  level,
  boil,
  width,
  height,
  style,
}: FlameBedProps) {
  const bedStyle = useAnimatedStyle(() => {
    const h = Math.min(1, Math.max(0, level.value));
    return {
      opacity: Math.min(1, h * 12),
      // Never a scale of exactly 0; opacity hides it instead.
      transform: [{ scaleX: 0.72 + 0.28 * h }, { scaleY: Math.max(0.01, h) }],
    };
  });

  return (
    <Animated.View
      style={[styles.bed, style, { width, height }, bedStyle]}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {TONGUES.map((spec, i) => (
        <Tongue key={i} spec={spec} bedWidth={width} bedHeight={height} boil={boil} />
      ))}
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  bed: {
    transformOrigin: '50% 100%',
  },
  tongue: {
    position: 'absolute',
    bottom: 0,
    transformOrigin: '50% 100%',
  },
});
