import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme, useThemedStyles } from '../../theme/ThemeContext';
import type { ThemeColors } from '../../theme/colors';
import GhostFinger from '../components/GhostFinger';
import {
  MiniPhoto,
  MiniTabBar,
  MiniText,
  MiniVenueCard,
  VENUES,
  type DemoProps,
  type IconName,
} from '../components/mini';
import { Keyed, useLoop, type Track } from '../motion';

const LOOP_MS = 7200;

// Two taps on the right of the card step through the photos…
const PHOTO_2: Track = [[0.12, 0], [0.15, 1], [0.955, 1], [0.99, 0]];
const PHOTO_3: Track = [[0.26, 0], [0.29, 1], [0.955, 1], [0.99, 0]];
const SEGMENT_1: Track = [[0.12, 1], [0.14, 0], [0.96, 0], [0.99, 1]];
const SEGMENT_2: Track = [[0.12, 0], [0.14, 1], [0.26, 1], [0.28, 0]];
const SEGMENT_3: Track = [[0.26, 0], [0.28, 1], [0.96, 1], [0.99, 0]];
const RIPPLE_SCALE: Track = [[0.12, 0.4], [0.19, 1.5], [0.2, 0.4], [0.26, 0.4], [0.33, 1.5]];
const RIPPLE_OPACITY: Track = [
  [0.115, 0], [0.12, 0.9], [0.19, 0],
  [0.255, 0], [0.26, 0.9], [0.33, 0],
];

// …then a flick up from the bottom opens the details sheet.
const SHEET_Y: Track = [[0.52, 270], [0.62, 0], [0.9, 0], [0.96, 270]];

const FINGER_X: Track = [[0.05, 160], [0.36, 160], [0.46, 108]];
const FINGER_Y: Track = [[0.05, 180], [0.36, 180], [0.46, 310], [0.5, 310], [0.58, 196]];
const FINGER_OPACITY: Track = [[0.04, 0], [0.07, 1], [0.58, 1], [0.62, 0]];
const FINGER_SCALE: Track = [
  [0.04, 1.4], [0.12, 1], [0.16, 1.3], [0.24, 1.3], [0.26, 1],
  [0.3, 1.3], [0.46, 1.3], [0.5, 1], [0.58, 1], [0.62, 1.4],
];

const DETAILS: readonly { icon: IconName; text: string }[] = [
  { icon: 'time-outline', text: 'Open today · 16:00 – 02:00' },
  { icon: 'location-outline', text: '14 Fourth Avenue' },
  { icon: 'logo-instagram', text: 'Instagram' },
];

/** Step 2 — tap for more photos, flick up for the details. */
export default function CardTricksDemo({ active }: DemoProps) {
  const clock = useLoop(active, LOOP_MS, 0.75);
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const venue = VENUES.tide;

  return (
    <View style={StyleSheet.absoluteFill}>
      <MiniVenueCard
        venue={venue}
        segments={false}
        style={styles.card}
        photos={
          <>
            <Keyed clock={clock} opacity={PHOTO_2} style={StyleSheet.absoluteFill}>
              <MiniPhoto tint="#3A2F5C" icon="people" />
            </Keyed>
            <Keyed clock={clock} opacity={PHOTO_3} style={StyleSheet.absoluteFill}>
              <MiniPhoto tint="#7A4A1C" icon="restaurant" />
            </Keyed>
          </>
        }
      >
        <View style={styles.segments}>
          {[SEGMENT_1, SEGMENT_2, SEGMENT_3].map((track, i) => (
            <View key={i} style={styles.segment}>
              <Keyed clock={clock} opacity={track} style={styles.segmentOn} />
            </View>
          ))}
        </View>
        <Keyed
          clock={clock}
          scale={RIPPLE_SCALE}
          opacity={RIPPLE_OPACITY}
          style={styles.ripple}
        />
      </MiniVenueCard>

      <MiniTabBar active="discover" />

      <Keyed clock={clock} y={SHEET_Y} style={styles.sheet}>
        <View style={styles.grabber} />
        <MiniText style={styles.aboutLabel}>ABOUT THIS PLACE</MiniText>
        <MiniText style={styles.sheetName}>{venue.name}</MiniText>
        <View style={styles.chipRow}>
          {venue.chips.map((chip) => (
            <View key={chip} style={styles.chip}>
              <MiniText style={styles.chipText}>{chip}</MiniText>
            </View>
          ))}
        </View>
        {DETAILS.map((row) => (
          <View key={row.text} style={styles.detailRow}>
            <Ionicons name={row.icon} size={12} color={colors.primaryText} />
            <MiniText style={styles.detailText}>{row.text}</MiniText>
          </View>
        ))}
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
    card: { position: 'absolute', left: 10, top: 22, width: 196, height: 336 },
    segments: {
      position: 'absolute',
      top: 8,
      left: 8,
      right: 8,
      flexDirection: 'row',
      gap: 3,
    },
    segment: {
      flex: 1,
      height: 2,
      borderRadius: 1,
      backgroundColor: 'rgba(255, 255, 255, 0.35)',
    },
    segmentOn: { flex: 1, borderRadius: 1, backgroundColor: '#FFFFFF' },
    // Centred on the tap point: card-local (150, 158) = mini (160, 180).
    ripple: {
      position: 'absolute',
      left: 132,
      top: 140,
      width: 36,
      height: 36,
      borderRadius: 18,
      borderWidth: 2,
      borderColor: '#FFFFFF',
    },
    sheet: {
      position: 'absolute',
      left: 0,
      right: 0,
      top: 146,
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
      marginBottom: 12,
    },
    aboutLabel: {
      color: colors.primaryText,
      fontSize: 7,
      fontWeight: '700',
      letterSpacing: 1,
    },
    sheetName: { color: colors.text, fontSize: 15, fontWeight: '800', marginTop: 3 },
    chipRow: { flexDirection: 'row', gap: 4, marginTop: 7, marginBottom: 8 },
    chip: {
      backgroundColor: colors.chipActiveBg,
      borderColor: colors.primary,
      borderWidth: 1,
      borderRadius: 999,
      paddingHorizontal: 7,
      paddingVertical: 2,
    },
    chipText: {
      color: colors.text,
      fontSize: 7.5,
      fontWeight: '600',
      textTransform: 'capitalize',
    },
    detailRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
      paddingVertical: 8,
      borderTopColor: colors.border,
      borderTopWidth: 1,
    },
    detailText: { color: colors.text, fontSize: 9, fontWeight: '600' },
  });
