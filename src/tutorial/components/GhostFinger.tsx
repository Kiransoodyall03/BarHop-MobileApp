import React from 'react';
import { StyleSheet, View } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';
import { Keyed, type Track } from '../motion';
import { inkScrim } from '../../theme/colors';

const SIZE = 30;

interface GhostFingerProps {
  clock: SharedValue<number>;
  /** Centre of the fingertip, in the parent's coordinates. */
  x: Track;
  y: Track;
  opacity: Track;
  /** 1 = touching; larger = hovering above the screen. */
  scale?: Track;
}

/**
 * The fingertip that acts gestures out. White with a dark rim so it reads on
 * venue imagery and on either theme's surfaces.
 */
export default function GhostFinger({ clock, x, y, opacity, scale }: GhostFingerProps) {
  return (
    <Keyed clock={clock} x={x} y={y} opacity={opacity} scale={scale} style={styles.anchor}>
      <View style={styles.rim}>
        <View style={styles.tip} />
      </View>
    </Keyed>
  );
}

const styles = StyleSheet.create({
  // Offset by half its size so the translate tracks position the centre.
  anchor: {
    position: 'absolute',
    left: -SIZE / 2,
    top: -SIZE / 2,
    width: SIZE,
    height: SIZE,
    zIndex: 30,
  },
  rim: {
    flex: 1,
    borderRadius: SIZE / 2,
    borderWidth: 1,
    borderColor: inkScrim(0.45),
  },
  tip: {
    flex: 1,
    borderRadius: SIZE / 2,
    borderWidth: 2,
    borderColor: '#FFFFFF',
    backgroundColor: 'rgba(255, 255, 255, 0.38)',
  },
});
