// Reach banner above the deck (plan 1d). Owner: D (DECK UI). Copy is fixed in
// BRIEF 4.8: out-of-range "Nearest BarHop area: {name} · N km" (no km when null),
// stale-location "Showing places near your last known location", location-off
// "Nearest BarHop area: {name}" plus "Use my location" (and "Pick areas" when allowed).

import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme, useThemedStyles } from '../theme/ThemeContext';
import type { ThemeColors } from '../theme/colors';
import type { ReachBanner } from '../deck/types';

export interface DeckBannerProps {
  banner: ReachBanner;
  /** location-off only: the caller requests foreground permission. */
  onUseLocation: () => void;
  /** location-off with canPickAreas only: the caller opens AreaSelector. */
  onPickAreas?: () => void;
}

function bannerText(banner: ReachBanner): string {
  switch (banner.kind) {
    case 'out-of-range':
      return `Nearest BarHop area: ${banner.districtName}${
        banner.km != null ? ` · ${Math.round(banner.km)} km` : ''
      }`;
    case 'stale-location':
      return 'Showing places near your last known location';
    case 'location-off':
      return `Nearest BarHop area: ${banner.districtName}`;
  }
}

export default function DeckBanner({ banner, onUseLocation, onPickAreas }: DeckBannerProps) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  return (
    <View style={styles.banner} accessibilityRole="summary">
      <View style={styles.textRow}>
        <Ionicons
          name={banner.kind === 'location-off' ? 'location-outline' : 'navigate-outline'}
          size={16}
          color={colors.primaryText}
        />
        <Text style={styles.text}>{bannerText(banner)}</Text>
      </View>
      {banner.kind === 'location-off' && (
        <View style={styles.actions}>
          <Pressable
            style={({ pressed }) => [styles.action, pressed && styles.dim]}
            onPress={onUseLocation}
            accessibilityRole="button"
          >
            <Text style={styles.actionText}>Use my location</Text>
          </Pressable>
          {banner.canPickAreas && onPickAreas && (
            <Pressable
              style={({ pressed }) => [styles.action, pressed && styles.dim]}
              onPress={onPickAreas}
              accessibilityRole="button"
            >
              <Text style={styles.actionText}>Pick areas</Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    banner: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: 14,
      paddingHorizontal: 14,
      paddingVertical: 10,
      gap: 8,
    },
    textRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    text: { flex: 1, color: colors.text, fontSize: 13, fontWeight: '600' },
    actions: { flexDirection: 'row', gap: 8 },
    action: {
      borderColor: colors.primary,
      borderWidth: 1,
      borderRadius: 999,
      paddingHorizontal: 12,
      paddingVertical: 6,
    },
    actionText: { color: colors.primaryText, fontSize: 13, fontWeight: '700' },
    dim: { opacity: 0.7 },
  });
