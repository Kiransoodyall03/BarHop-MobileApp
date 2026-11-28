import React, { memo, useCallback, useMemo, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Animated, { useAnimatedStyle, useDerivedValue } from 'react-native-reanimated';
import { YEAH_WORD_ASPECT, YeahWord } from './art';
import { FlameBed } from './FlameBed';
import { YEAH_MAX_SCALE, flameLevel, yeahLook } from './looks';
import type { SwipeFx } from './useSwipeEffects';

// Layout as fractions of the deck size.
/** Flame bed width, of the deck width (a little wider than the card). */
const BED_WIDTH = 1.06;
/** Flame bed height at full flame, of the deck height. */
const BED_HEIGHT = 0.52;
/** Flame bed left edge, of the deck width. */
const BED_LEFT = -0.03;
/** Word box width at max scale, of the deck width (74% at scale 1). */
const WORD_WIDTH = 0.74 * YEAH_MAX_SCALE;
/** Word centre, of the deck height. */
const WORD_CENTRE_Y = 0.34;
const WORD_TILT = '-7deg';

export interface YeahEffectProps {
  fx: SwipeFx;
}

/**
 * YEAH word plus a bed of cartoon flames that grows from the bottom of the
 * deck as the drag goes right, then flares and dies down on commit. Render it
 * over everything in the deck. It shows both YEAH slots: the current one
 * (drag and burst) and the leftover (after the hand-off).
 */
export const YeahEffect = memo(function YeahEffect({ fx }: YeahEffectProps) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
  }, []);

  const { t: ct, seed: cs } = fx.yeah;
  const { t: lt, seed: ls, kill: lk } = fx.yeahLeft;
  const { rightDrag, boil } = fx;

  // Flames: whichever slot is higher, so a leftover meeting a new drag never dips.
  const level = useDerivedValue(() =>
    Math.max(
      flameLevel(ct.value, cs.value, 1, rightDrag.value),
      flameLevel(lt.value, ls.value, lk.value, 0)
    )
  );

  // Word: both slots blended by opacity, so a leftover meeting a new drag never jumps.
  const wordStyle = useAnimatedStyle(() => {
    const [o1, s1, r1] = yeahLook(ct.value, cs.value, 1, rightDrag.value);
    const [o2, s2, r2] = yeahLook(lt.value, ls.value, lk.value, 0);
    const w = o1 + o2;
    return {
      opacity: Math.max(o1, o2),
      transform: [
        { translateY: w > 0 ? (o1 * r1 + o2 * r2) / w : 0 },
        { rotate: WORD_TILT },
        { scale: (w > 0 ? (o1 * s1 + o2 * s2) / w : 1) / YEAH_MAX_SCALE },
      ],
    };
  });

  const { width, height } = size;
  const bedPosition = useMemo(() => [styles.bed, { left: BED_LEFT * width }], [width]);
  const wordWidth = WORD_WIDTH * width;
  const wordHeight = wordWidth / YEAH_WORD_ASPECT;

  return (
    <View
      style={StyleSheet.absoluteFill}
      onLayout={onLayout}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      collapsable={false}
    >
      {width > 0 && height > 0 && (
        <>
          <FlameBed
            level={level}
            boil={boil}
            width={BED_WIDTH * width}
            height={BED_HEIGHT * height}
            style={bedPosition}
          />
          <Animated.View
            style={[
              styles.word,
              {
                left: (width - wordWidth) / 2,
                top: WORD_CENTRE_Y * height - wordHeight / 2,
                width: wordWidth,
                height: wordHeight,
              },
              wordStyle,
            ]}
          >
            <YeahWord />
          </Animated.View>
        </>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  bed: {
    position: 'absolute',
    bottom: 0,
  },
  word: {
    position: 'absolute',
  },
});
