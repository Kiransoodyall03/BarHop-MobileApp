// "Tune my deck" (Pro) bottom sheet, same pattern as SquadSwitcherSheet.
// Owner: D (DECK UI). Lists `modes` plus "Balanced" and the note
// "Your next two cards stay put".

import React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme, useThemedStyles } from '../theme/ThemeContext';
import { inkScrim, type ThemeColors } from '../theme/colors';
import type { VibeMode, VibeModeMeta } from '../deck/types';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

export interface TuneDeckSheetProps {
  visible: boolean;
  /** Current effective vibe; null = Balanced. */
  value: VibeMode | null;
  /** Enabled modes only (VIBE_MODES filtered by deckConfig.modes), in display order. */
  modes: readonly VibeModeMeta[];
  /** null = Balanced. The caller handles the LGBTQ+ consent prompt before applying 'lgbtq'. */
  onSelect: (mode: VibeMode | null) => void;
  onClose: () => void;
}

export default function TuneDeckSheet({ visible, value, modes, onSelect, onClose }: TuneDeckSheetProps) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  function choose(mode: VibeMode | null) {
    onSelect(mode);
    onClose();
  }

  const rows: { id: VibeMode | null; label: string; icon: string }[] = [
    { id: null, label: 'Balanced', icon: 'options-outline' },
    ...modes,
  ];

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={styles.sheet}>
          <View style={styles.header}>
            <Text style={styles.title}>Tune my deck</Text>
            <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close">
              <Ionicons name="close" size={22} color={colors.textMuted} />
            </Pressable>
          </View>

          <ScrollView showsVerticalScrollIndicator={false}>
            {rows.map((row) => {
              const active = row.id === value;
              return (
                <Pressable
                  key={row.id ?? 'balanced'}
                  style={({ pressed }) => [styles.row, active && styles.rowActive, pressed && styles.dim]}
                  onPress={() => choose(row.id)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                >
                  <Ionicons name={row.icon as IconName} size={20} color={colors.primaryText} />
                  <Text style={styles.rowTitle}>{row.label}</Text>
                  {active && <Ionicons name="checkmark-circle" size={20} color={colors.primaryText} />}
                </Pressable>
              );
            })}
          </ScrollView>

          <Text style={styles.footnote}>
            Your next two cards stay put. Your pick lasts until 5am.
          </Text>
        </View>
      </View>
    </Modal>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: inkScrim(0.55),
      justifyContent: 'flex-end',
    },
    sheet: {
      maxHeight: '72%',
      backgroundColor: colors.background,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 20,
      paddingBottom: 30,
    },
    header: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 12,
    },
    title: { color: colors.text, fontSize: 20, fontWeight: '800' },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: 14,
      padding: 14,
      marginBottom: 10,
    },
    rowActive: { borderColor: colors.primary, backgroundColor: colors.chipActiveBg },
    dim: { opacity: 0.7 },
    rowTitle: { flex: 1, color: colors.text, fontSize: 16, fontWeight: '700' },
    footnote: {
      color: colors.textFaint,
      fontSize: 12,
      lineHeight: 17,
      marginTop: 4,
    },
  });
