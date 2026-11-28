import React, { memo, useCallback } from 'react';
import {
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { NOPE_GLYPH_ASPECT, NopeGlyph } from './art';
import { NOPE_MAX_SCALE, nopeLook } from './looks';
import type { SwipeFx } from './useSwipeEffects';

/** Art box width at max scale, as a percentage of the deck width (62% at scale 1). */
const BOX_WIDTH = `${Math.round(62 * NOPE_MAX_SCALE * 100) / 100}%` as const;
/**
 * While the card still covers it, the X sits this fraction of the deck width
 * right of centre (so more of it shows through the gap a left swipe opens). It
 * reaches the centre exactly when the card lands, where NopeAbove takes over.
 */
const GLIDE = 0.2;

interface NopeFrameProps {
  artStyle: StyleProp<ViewStyle>;
  onLayout?: (event: LayoutChangeEvent) => void;
}

/** Deck-sized, non-interactive frame that holds the X a little above centre. */
function NopeFrame({ artStyle, onLayout }: NopeFrameProps) {
  return (
    <View
      style={styles.frame}
      onLayout={onLayout}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      collapsable={false}
    >
      <Animated.View style={[styles.box, artStyle]}>
        <NopeGlyph />
      </Animated.View>
    </View>
  );
}

export interface NopeBetweenProps {
  fx: SwipeFx;
  /** The deck's top-card x offset. */
  translateX: SharedValue<number>;
  /** The deck's fly-off distance in px; the glide finishes when the card has travelled it. */
  travel: number;
}

/**
 * The CURRENT NOPE slot. Render it between the next card and the top card:
 * it follows a left drag, then plays the commit burst through the gap the
 * departing card leaves.
 */
export const NopeBetween = memo(function NopeBetween({ fx, translateX, travel }: NopeBetweenProps) {
  const frameWidth = useSharedValue(0);
  const { t, seed, kill } = fx.nope;
  const { leftDrag } = fx;

  const artStyle = useAnimatedStyle(() => {
    const [opacity, scale, rise] = nopeLook(t.value, seed.value, kill.value, leftDrag.value);
    const reveal = travel > 0 ? Math.min(1, Math.max(0, -translateX.value / travel)) : 1;
    return {
      opacity,
      transform: [
        { translateX: GLIDE * frameWidth.value * (1 - reveal) },
        { translateY: rise },
        { scale: scale / NOPE_MAX_SCALE },
      ],
    };
  });

  const onLayout = useCallback(
    (event: LayoutChangeEvent) => {
      frameWidth.value = event.nativeEvent.layout.width;
    },
    [frameWidth]
  );

  return <NopeFrame artStyle={artStyle} onLayout={onLayout} />;
});

export interface NopeAboveProps {
  fx: SwipeFx;
}

/**
 * The LEFTOVER NOPE slot. Render it over the top card: after the hand-off it
 * keeps the burst going over the promoted card and fades away to reveal it.
 */
export const NopeAbove = memo(function NopeAbove({ fx }: NopeAboveProps) {
  const { t, seed, kill } = fx.nopeLeft;

  const artStyle = useAnimatedStyle(() => {
    const [opacity, scale, rise] = nopeLook(t.value, seed.value, kill.value, 0);
    return {
      opacity,
      transform: [{ translateX: 0 }, { translateY: rise }, { scale: scale / NOPE_MAX_SCALE }],
    };
  });

  return <NopeFrame artStyle={artStyle} />;
});

const styles = StyleSheet.create({
  frame: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    // Percentage padding is of the frame's width: lifts the X slightly above centre.
    paddingBottom: '10%',
  },
  box: {
    width: BOX_WIDTH,
    aspectRatio: NOPE_GLYPH_ASPECT,
  },
});
