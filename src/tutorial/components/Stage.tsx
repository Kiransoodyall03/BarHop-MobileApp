import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useThemedStyles } from '../../theme/ThemeContext';
import type { ThemeColors } from '../../theme/colors';
import {
  FRAME_BORDER,
  FRAME_H,
  FRAME_W,
  FRAME_X,
  FRAME_Y,
  MINI_W,
  STAGE_H,
  STAGE_W,
} from '../layout';
import type { TutorialStep } from '../steps';
import Callouts from './Callouts';

interface StageProps {
  step: TutorialStep;
  active: boolean;
  /** Uniform scale that fits the fixed-size stage into the space available. */
  scale: number;
}

/**
 * A step's picture: the mini screen in its phone frame, with the arrows drawn
 * over it. Laid out at a fixed 360 × 440 and scaled as one piece.
 */
export default function Stage({ step, active, scale }: StageProps) {
  const styles = useThemedStyles(createStyles);
  const { Demo } = step;

  return (
    <View
      style={{ width: STAGE_W * scale, height: STAGE_H * scale }}
      pointerEvents="none"
      // The demos are illustrations; the headline and caption carry the meaning.
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <View
        style={[
          styles.stage,
          {
            // Scaling happens about the centre, so offsetting by half the size
            // difference makes the scaled stage fill the box above exactly.
            left: (STAGE_W * scale - STAGE_W) / 2,
            top: (STAGE_H * scale - STAGE_H) / 2,
            transform: [{ scale }, { rotate: `${step.tilt}deg` }],
          },
        ]}
      >
        {step.framed ? (
          <View style={styles.frame}>
            <Demo active={active} />
            <View style={styles.speaker} />
          </View>
        ) : (
          <Demo active={active} />
        )}
        <Callouts callouts={step.callouts} active={active} />
      </View>
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    stage: { position: 'absolute', width: STAGE_W, height: STAGE_H },
    frame: {
      position: 'absolute',
      left: FRAME_X,
      top: FRAME_Y,
      width: FRAME_W,
      height: FRAME_H,
      borderWidth: FRAME_BORDER,
      borderColor: colors.borderStrong,
      borderRadius: 30,
      backgroundColor: colors.background,
      overflow: 'hidden',
    },
    speaker: {
      position: 'absolute',
      top: 7,
      left: (MINI_W - 40) / 2,
      width: 40,
      height: 5,
      borderRadius: 3,
      backgroundColor: colors.borderStrong,
    },
  });
