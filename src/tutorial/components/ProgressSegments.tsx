import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useThemedStyles } from '../../theme/ThemeContext';
import type { ThemeColors } from '../../theme/colors';
import { STEPS } from '../steps';

/**
 * One bar per step, story-style. A wider gap marks where one feature section
 * ends and the next begins, so the bar doubles as a map of what's left.
 */
export default function ProgressSegments({ index }: { index: number }) {
  const styles = useThemedStyles(createStyles);
  return (
    <View
      style={styles.row}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={`Step ${index + 1} of ${STEPS.length}`}
    >
      {STEPS.map((step, i) => {
        const startsSection = i > 0 && STEPS[i - 1].section !== step.section;
        return (
          <View
            key={step.id}
            style={[
              styles.segment,
              startsSection && styles.sectionStart,
              i <= index && styles.done,
            ]}
          />
        );
      })}
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    row: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 3 },
    segment: {
      flex: 1,
      height: 4,
      borderRadius: 2,
      backgroundColor: colors.surfaceLight,
    },
    sectionStart: { marginLeft: 6 },
    done: { backgroundColor: colors.primary },
  });
