import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import BarHopLogo from '../../components/BarHopLogo';
import { useTheme, useThemedStyles } from '../../theme/ThemeContext';
import type { ThemeColors } from '../../theme/colors';
import GhostFinger from '../components/GhostFinger';
import {
  MiniActionButton,
  MiniTabBar,
  MiniText,
  MiniVenueCard,
  VENUES,
  type DemoProps,
} from '../components/mini';
import { Keyed, popScale, useLoop, type Track } from '../motion';

const LOOP_MS = 7800;

// Filters first: open the sheet, pick a distance, apply — the badge counts it.
const SHEET_Y: Track = [[0.1, 230], [0.18, 0], [0.47, 0], [0.55, 230]];
const OPTION_ON: Track = [[0.3, 0], [0.33, 1], [0.6, 1], [0.61, 0]];
const BADGE_OPACITY: Track = [[0.52, 0], [0.54, 1], [0.955, 1], [0.99, 0]];
const BADGE_SCALE = popScale(0.52);
const NARROWED_CARD: Track = [[0.5, 0], [0.56, 1], [0.955, 1], [0.99, 0]];

// Then the pill: solo → squad. The area button leaves, as it does in the app.
const SOLO: Track = [[0.71, 1], [0.74, 0], [0.955, 0], [0.99, 1]];
const SQUAD: Track = [[0.71, 0], [0.74, 1], [0.955, 1], [0.99, 0]];

const FINGER_X: Track = [
  [0.03, 193], [0.2, 193], [0.27, 108], [0.56, 108], [0.66, 103],
];
const FINGER_Y: Track = [
  [0.03, 33], [0.2, 33], [0.27, 268], [0.36, 268], [0.43, 362], [0.56, 362], [0.66, 33],
];
const FINGER_OPACITY: Track = [[0.02, 0], [0.05, 1], [0.76, 1], [0.8, 0]];
const FINGER_SCALE: Track = [
  [0.02, 1.4], [0.09, 1], [0.13, 1.3], [0.27, 1.3], [0.3, 1], [0.34, 1.3],
  [0.43, 1.3], [0.46, 1], [0.5, 1.3], [0.66, 1.3], [0.7, 1], [0.74, 1.3],
];

const DISTANCES = ['5 km', '10 km', '25 km'] as const;

/** Step 3 — the Discover top bar: filters, and the solo/squad switch. */
export default function HeaderDemo({ active }: DemoProps) {
  const clock = useLoop(active, LOOP_MS, 0.9);
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  return (
    <View style={StyleSheet.absoluteFill}>
      <View style={styles.logo}>
        <BarHopLogo width={48} />
      </View>

      <View style={styles.pill}>
        <Keyed clock={clock} opacity={SOLO} style={styles.pillFace}>
          <Ionicons name="person" size={8} color={colors.text} />
          <MiniText style={styles.pillText}>Solo</MiniText>
          <Ionicons name="chevron-down" size={7} color={colors.text} />
        </Keyed>
        <Keyed clock={clock} opacity={SQUAD} style={styles.pillFace}>
          <Ionicons name="people" size={8} color={colors.text} />
          <MiniText style={styles.pillText}>K7M2QX · 3</MiniText>
          <Ionicons name="chevron-down" size={7} color={colors.text} />
        </Keyed>
      </View>

      <Keyed clock={clock} opacity={SOLO} style={[styles.roundButton, styles.areaButton]}>
        <Ionicons name="map-outline" size={12} color={colors.text} />
      </Keyed>

      <View style={[styles.roundButton, styles.filterButton]}>
        <Ionicons name="options-outline" size={12} color={colors.text} />
        <Keyed clock={clock} opacity={BADGE_OPACITY} scale={BADGE_SCALE} style={styles.badge}>
          <MiniText style={styles.badgeText}>1</MiniText>
        </Keyed>
      </View>

      <View style={styles.deck}>
        <MiniVenueCard venue={VENUES.ember} style={styles.fill} />
        <Keyed clock={clock} opacity={NARROWED_CARD} style={StyleSheet.absoluteFill}>
          <MiniVenueCard venue={VENUES.juniper} style={styles.fill} />
        </Keyed>
      </View>

      <View style={styles.nopeButton}>
        <MiniActionButton kind="nope" />
      </View>
      <View style={styles.likeButton}>
        <MiniActionButton kind="like" />
      </View>

      <MiniTabBar active="discover" />

      <Keyed clock={clock} y={SHEET_Y} style={styles.sheet}>
        <View style={styles.grabber} />
        <MiniText style={styles.sheetTitle}>Filters</MiniText>
        <MiniText style={styles.sheetLabel}>DISTANCE</MiniText>
        <View style={styles.options}>
          {DISTANCES.map((distance, i) => (
            <View key={distance} style={styles.option}>
              {i === 1 ? (
                <Keyed clock={clock} opacity={OPTION_ON} style={styles.optionOn} />
              ) : null}
              <MiniText style={styles.optionText}>{distance}</MiniText>
            </View>
          ))}
        </View>
        <View style={styles.apply}>
          <MiniText style={styles.applyText}>Apply</MiniText>
        </View>
      </Keyed>

      <GhostFinger
        clock={clock}
        x={FINGER_X}
        y={FINGER_Y}
        opacity={FINGER_OPACITY}
        scale={FINGER_SCALE}
      />
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    fill: { flex: 1 },
    logo: { position: 'absolute', left: 10, top: 26 },
    // Spans x 64–142, y 21–45 (centre 103, 33).
    pill: {
      position: 'absolute',
      left: 64,
      top: 21,
      width: 78,
      height: 24,
      borderRadius: 12,
      backgroundColor: colors.chipActiveBg,
      borderColor: colors.primary,
      borderWidth: 1,
    },
    pillFace: {
      ...StyleSheet.absoluteFillObject,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 3,
    },
    pillText: { color: colors.text, fontSize: 8, fontWeight: '700' },
    roundButton: {
      position: 'absolute',
      top: 20,
      width: 26,
      height: 26,
      borderRadius: 13,
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
      alignItems: 'center',
      justifyContent: 'center',
    },
    areaButton: { left: 148 },
    // Centre (193, 33).
    filterButton: { left: 180 },
    badge: {
      position: 'absolute',
      top: -4,
      right: -4,
      minWidth: 12,
      height: 12,
      borderRadius: 6,
      backgroundColor: colors.primary,
      alignItems: 'center',
      justifyContent: 'center',
    },
    badgeText: { color: colors.onPrimary, fontSize: 7.5, fontWeight: '800' },
    deck: { position: 'absolute', left: 10, top: 56, width: 196, height: 244 },
    nopeButton: { position: 'absolute', left: 61, top: 314 },
    likeButton: { position: 'absolute', left: 121, top: 314 },

    sheet: {
      position: 'absolute',
      left: 0,
      right: 0,
      top: 190,
      bottom: 0,
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
      borderTopLeftRadius: 18,
      borderTopRightRadius: 18,
      paddingHorizontal: 16,
      paddingTop: 8,
    },
    grabber: {
      alignSelf: 'center',
      width: 30,
      height: 3,
      borderRadius: 2,
      backgroundColor: colors.borderStrong,
      marginBottom: 10,
    },
    sheetTitle: { color: colors.text, fontSize: 14, fontWeight: '800' },
    sheetLabel: {
      color: colors.textMuted,
      fontSize: 7,
      fontWeight: '700',
      letterSpacing: 1,
      marginTop: 12,
    },
    // Options sit at sheet-local y 65–91, so "10 km" is centred on mini (108, 268).
    options: { flexDirection: 'row', gap: 6, marginTop: 8 },
    option: {
      flex: 1,
      height: 26,
      borderRadius: 13,
      borderColor: colors.border,
      borderWidth: 1,
      backgroundColor: colors.surfaceLight,
      alignItems: 'center',
      justifyContent: 'center',
      overflow: 'hidden',
    },
    optionOn: {
      ...StyleSheet.absoluteFillObject,
      borderRadius: 13,
      backgroundColor: colors.chipActiveBg,
      borderColor: colors.primary,
      borderWidth: 1,
    },
    optionText: { color: colors.text, fontSize: 9, fontWeight: '700' },
    // Pinned so its centre lands on mini (108, 362).
    apply: {
      position: 'absolute',
      left: 16,
      right: 16,
      top: 156,
      height: 32,
      borderRadius: 10,
      backgroundColor: colors.primary,
      alignItems: 'center',
      justifyContent: 'center',
    },
    applyText: { color: colors.onPrimary, fontSize: 10, fontWeight: '700' },
  });
