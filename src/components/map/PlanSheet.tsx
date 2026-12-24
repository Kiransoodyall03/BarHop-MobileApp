// The night's plan, over the map: a bar at the bottom that slides up into the full list.
import React, { useEffect, type PropsWithChildren, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { Easing, ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useThemedStyles } from '../../theme/ThemeContext';
import type { ThemeColors } from '../../theme/colors';

interface PlanSheetProps {
  open: boolean;
  onToggle: () => void;
  closedHeight: number;
  openHeight: number;
  header: ReactNode;
}

export default function PlanSheet({ open, onToggle, closedHeight, openHeight, header, children }: PropsWithChildren<PlanSheetProps>) {
  const styles = useThemedStyles(createStyles);
  const target = open ? openHeight : closedHeight;
  const height = useSharedValue(target);
  useEffect(() => {
    height.value = withTiming(target, { duration: 280, easing: Easing.out(Easing.cubic), reduceMotion: ReduceMotion.System });
  }, [target, height]);
  const size = useAnimatedStyle(() => ({ height: height.value }));
  return (
    <Animated.View style={[styles.sheet, size]}>
      <Pressable
        onPress={onToggle}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={open ? "Close tonight's plan" : "Open tonight's plan"}
      >
        <View style={styles.handle} />
      </Pressable>
      {header}
      {/* Closed, the list is behind the tab bar: keep screen readers out of it. */}
      <View style={styles.body} accessibilityElementsHidden={!open} importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}>
        {children}
      </View>
    </Animated.View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    sheet: {
      backgroundColor: colors.background,
      borderTopLeftRadius: 28,
      borderTopRightRadius: 28,
      borderWidth: 1,
      borderBottomWidth: 0,
      borderColor: colors.border,
      paddingHorizontal: 18,
      overflow: 'hidden',
    },
    handle: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: colors.borderStrong, marginTop: 9, marginBottom: 7 },
    body: { flex: 1 },
  });
