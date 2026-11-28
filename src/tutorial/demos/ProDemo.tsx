import React, { type PropsWithChildren } from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme, useThemedStyles } from '../../theme/ThemeContext';
import { darkColors, inkScrim, type ThemeColors } from '../../theme/colors';
import {
  MiniActionButton,
  MiniPhoto,
  MiniText,
  VENUES,
  type DemoProps,
} from '../components/mini';
import { Keyed, popScale, pulse, useLoop, type Track } from '../motion';

const LOOP_MS = 7200;

// Rewind: the card you just swiped comes back.
const REWIND_PULSE = pulse(0.05, 1.22);
const CARD_X: Track = [[0.08, -96], [0.22, 0], [0.955, 0], [0.99, -96]];
const CARD_ROTATE: Track = [[0.08, -20], [0.22, 0], [0.955, 0], [0.99, -20]];
const CARD_OPACITY: Track = [[0.08, 0], [0.11, 1], [0.955, 1], [0.99, 0]];

// Areas: two neighbourhoods get picked.
const AREAS = ['Rosebank', 'Melville', 'Sandton'] as const;
const AREA_ON: readonly (Track | null)[] = [
  [[0.36, 0], [0.39, 1], [0.955, 1], [0.99, 0]],
  null,
  [[0.46, 0], [0.49, 1], [0.955, 1], [0.99, 0]],
];

// Vibe Check: the live reading lands on the card.
const VIBE_OPACITY: Track = [[0.66, 0], [0.69, 1], [0.955, 1], [0.99, 0]];
const VIBE_SCALE = popScale(0.66);

// Tune my deck: a mode gets picked.
const MODES = [
  { label: 'Date night', icon: 'heart-outline', on: null },
  { label: 'Big night', icon: 'flash-outline', on: [[0.78, 0], [0.81, 1], [0.955, 1], [0.99, 0]] },
] as const satisfies readonly { label: string; icon: string; on: Track | null }[];

function Tile({
  top,
  title,
  sub,
  children,
}: PropsWithChildren<{ top: number; title: string; sub: string }>) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={[styles.tile, { top }]}>
      <View style={styles.art}>{children}</View>
      <MiniText style={styles.tileTitle}>{title}</MiniText>
      <MiniText style={styles.tileSub}>{sub}</MiniText>
      <View style={styles.proTag}>
        <MiniText style={styles.proText}>PRO</MiniText>
      </View>
    </View>
  );
}

/** Step 8 — what Pro adds. Information only; nothing here sells. */
export default function ProDemo({ active }: DemoProps) {
  const clock = useLoop(active, LOOP_MS, 0.9);
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  return (
    <View style={StyleSheet.absoluteFill}>
      <Tile top={12} title="Rewind" sub="Bring back a swipe you didn't mean.">
        <Keyed
          clock={clock}
          x={CARD_X}
          rotate={CARD_ROTATE}
          opacity={CARD_OPACITY}
          style={styles.rewoundCard}
        >
          <MiniPhoto tint={VENUES.tide.tint} icon={VENUES.tide.icon} artSize={22} />
        </Keyed>
        <Keyed clock={clock} scale={REWIND_PULSE} style={styles.rewindButton}>
          <MiniActionButton kind="rewind" size={30} />
        </Keyed>
      </Tile>

      <Tile top={106} title="Pick your areas" sub="Choose the neighbourhoods you swipe in.">
        <View style={styles.areaRow}>
          {AREAS.map((area, i) => {
            const on = AREA_ON[i];
            return (
              <View key={area} style={styles.area}>
                {on ? <Keyed clock={clock} opacity={on} style={styles.areaOn} /> : null}
                <Ionicons name="location-outline" size={9} color={colors.text} />
                <MiniText style={styles.areaText}>{area}</MiniText>
              </View>
            );
          })}
        </View>
      </Tile>

      <Tile top={200} title="Vibe Check" sub="See how busy a spot is right now.">
        <View style={styles.vibeCard}>
          <MiniPhoto tint={VENUES.ember.tint} icon={VENUES.ember.icon} artSize={26} />
          <Keyed clock={clock} opacity={VIBE_OPACITY} scale={VIBE_SCALE} style={styles.vibeBadge}>
            <View style={[styles.vibeDot, { backgroundColor: darkColors.accent }]} />
            <MiniText style={styles.vibeText}>Lively</MiniText>
          </Keyed>
        </View>
      </Tile>

      <Tile top={294} title="Tune my deck" sub="Set the deck to tonight's vibe.">
        <View style={styles.areaRow}>
          {MODES.map((mode) => (
            <View key={mode.label} style={styles.area}>
              {mode.on ? <Keyed clock={clock} opacity={mode.on} style={styles.areaOn} /> : null}
              <Ionicons name={mode.icon} size={9} color={colors.text} />
              <MiniText style={styles.areaText}>{mode.label}</MiniText>
            </View>
          ))}
        </View>
      </Tile>
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    // Tiles span x 12–204 and are 86 tall, at y 12, 106, 200 and 294.
    tile: {
      position: 'absolute',
      left: 12,
      width: 192,
      height: 86,
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: 14,
      paddingHorizontal: 12,
      paddingTop: 10,
      overflow: 'hidden',
    },
    art: { height: 44, justifyContent: 'center' },
    tileTitle: { color: colors.text, fontSize: 11.5, fontWeight: '800', marginTop: 6 },
    tileSub: { color: colors.textMuted, fontSize: 7.5, marginTop: 2 },
    // Spans tile-local x 153–181, y 9–22: the first one is the arrow's target.
    proTag: {
      position: 'absolute',
      top: 9,
      right: 9,
      backgroundColor: colors.accent,
      borderRadius: 4,
      paddingHorizontal: 6,
      paddingVertical: 2,
    },
    proText: { color: colors.onAccent, fontSize: 7.5, fontWeight: '800', letterSpacing: 1 },

    rewoundCard: {
      position: 'absolute',
      left: 4,
      top: 2,
      width: 42,
      height: 44,
      borderRadius: 8,
      overflow: 'hidden',
    },
    rewindButton: { position: 'absolute', left: 62, top: 7 },

    areaRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 5 },
    area: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      height: 22,
      paddingHorizontal: 8,
      borderRadius: 11,
      backgroundColor: colors.surfaceLight,
      borderColor: colors.border,
      borderWidth: 1,
      overflow: 'hidden',
    },
    areaOn: {
      ...StyleSheet.absoluteFillObject,
      borderRadius: 11,
      backgroundColor: colors.chipActiveBg,
      borderColor: colors.primary,
      borderWidth: 1,
    },
    areaText: { color: colors.text, fontSize: 8, fontWeight: '700' },

    vibeCard: { width: 112, height: 44, borderRadius: 9, overflow: 'hidden' },
    // Fixed dark chrome on a photo, as VibeCheckBadge draws it.
    vibeBadge: {
      position: 'absolute',
      top: 6,
      right: 6,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      backgroundColor: inkScrim(0.72),
      borderColor: 'rgba(255, 255, 255, 0.35)',
      borderWidth: 1,
      borderRadius: 999,
      paddingHorizontal: 6,
      paddingVertical: 2.5,
    },
    vibeDot: { width: 5, height: 5, borderRadius: 3 },
    vibeText: { color: '#FFFFFF', fontSize: 8, fontWeight: '800' },
  });
