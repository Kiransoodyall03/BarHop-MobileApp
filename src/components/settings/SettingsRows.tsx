// The card, row and switch that the Profile page and its settings pages are built from.
import React, { type PropsWithChildren, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useBottomTabBarHeight } from '@react-navigation/bottom-tabs';
import { Ionicons } from '@expo/vector-icons';
import { useTheme, useThemedStyles } from '../../theme/ThemeContext';
import type { ThemeColors } from '../../theme/colors';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

export const useSettingsStyles = () => useThemedStyles(createStyles);

/** A settings page's scroll area. Its title and back button come from the ProfileStack header. */
export function SettingsPage({ children }: PropsWithChildren) {
  const styles = useSettingsStyles();
  const tabBarHeight = useBottomTabBarHeight();
  return (
    <ScrollView style={styles.page} contentContainerStyle={{ paddingTop: 12, paddingBottom: tabBarHeight + 24 }}>
      {children}
    </ScrollView>
  );
}

/** A card of rows, with a divider between them. Empty children are skipped. */
export function SettingsSection({ children }: PropsWithChildren) {
  const styles = useSettingsStyles();
  const rows = React.Children.toArray(children);
  if (rows.length === 0) return null;
  return (
    <View style={styles.section}>
      {rows.map((row, i) => (
        <React.Fragment key={(row as React.ReactElement).key ?? i}>
          {i > 0 && <View style={styles.divider} />}
          {row}
        </React.Fragment>
      ))}
    </View>
  );
}

interface RowProps {
  icon: IconName;
  iconColor?: string;
  title: string;
  subtitle?: string;
  /** Log out, delete: red title and icon. */
  danger?: boolean;
  disabled?: boolean;
  onPress?: () => void;
  /** Right-hand side. Defaults to a chevron; null for none. */
  right?: ReactNode;
}

export function SettingsRow({ icon, iconColor, title, subtitle, danger, disabled, onPress, right }: RowProps) {
  const styles = useSettingsStyles();
  const { colors } = useTheme();
  return (
    <Pressable style={styles.row} onPress={onPress} disabled={disabled || !onPress} accessibilityRole={onPress ? 'button' : undefined}>
      <Ionicons name={icon} size={22} color={iconColor ?? (danger ? colors.nope : colors.primaryText)} />
      <View style={styles.rowBody}>
        <Text style={[styles.rowTitle, danger && { color: colors.nope }]}>{title}</Text>
        {subtitle ? <Text style={styles.rowSubtitle}>{subtitle}</Text> : null}
      </View>
      {right === undefined ? <Ionicons name="chevron-forward" size={18} color={colors.textFaint} /> : right}
    </Pressable>
  );
}

export function SwitchRow({ icon, title, subtitle, on, onPress }: { icon: IconName; title: string; subtitle: string; on: boolean; onPress: () => void }) {
  const styles = useSettingsStyles();
  const { colors } = useTheme();
  return (
    <Pressable
      style={styles.row}
      onPress={onPress}
      accessibilityRole="switch"
      accessibilityState={{ checked: on }}
      accessibilityLabel={title}
      accessibilityHint={subtitle}
    >
      <Ionicons name={icon} size={22} color={colors.primaryText} />
      <View style={styles.rowBody}>
        <Text style={styles.rowTitle}>{title}</Text>
        <Text style={styles.rowSubtitle}>{subtitle}</Text>
      </View>
      <View style={[styles.toggle, on && styles.toggleOn]}>
        <View style={[styles.knob, on && styles.knobOn]} />
      </View>
    </Pressable>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    page: { flex: 1, backgroundColor: colors.background },
    section: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: 18,
      marginHorizontal: 20,
      marginBottom: 18,
      overflow: 'hidden',
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
      paddingHorizontal: 18,
      paddingVertical: 16,
    },
    rowBody: { flex: 1 },
    rowTitle: { color: colors.text, fontSize: 16, fontWeight: '600' },
    rowSubtitle: { color: colors.textMuted, fontSize: 13, marginTop: 3 },
    divider: { height: 1, backgroundColor: colors.border, marginLeft: 54 },

    // Same pill-and-knob switch as FriendsScreen's "Match with friends".
    toggle: {
      width: 44,
      height: 26,
      borderRadius: 13,
      backgroundColor: colors.surfaceLight,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 2,
      justifyContent: 'center',
    },
    toggleOn: { backgroundColor: colors.chipActiveBg, borderColor: colors.like },
    knob: { width: 20, height: 20, borderRadius: 10, backgroundColor: colors.textFaint },
    knobOn: { backgroundColor: colors.like, alignSelf: 'flex-end' },
  });
