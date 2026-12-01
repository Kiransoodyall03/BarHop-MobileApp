import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme, useThemedStyles } from '../../theme/ThemeContext';
import type { ThemeColors } from '../../theme/colors';
import GhostFinger from '../components/GhostFinger';
import {
  MiniAvatar,
  MiniTabBar,
  MiniText,
  PEOPLE,
  type DemoProps,
} from '../components/mini';
import { appear, Keyed, popScale, pulse, rise, useLoop, type Track } from '../motion';

const LOOP_MS = 7000;

const PIN = ['K', '7', 'M', '2', 'Q', 'X'] as const;
// The PIN lands one character at a time…
const PIN_TRACKS = PIN.map((_, i) => ({
  opacity: appear(0.06 + i * 0.03, 0.02),
  scale: popScale(0.06 + i * 0.03),
}));
// …then the crew joins, one row at a time.
const MEMBER_AT = [0.3, 0.44, 0.56] as const;
const MEMBER_TRACKS = MEMBER_AT.map((at) => ({ opacity: appear(at), y: rise(at) }));

const START_PULSE = pulse(0.76, 1.06);
const FINGER_X: Track = [[0.66, 108], [1, 108]];
const FINGER_Y: Track = [[0.66, 300], [0.72, 286]];
const FINGER_OPACITY: Track = [[0.66, 0], [0.7, 1], [0.84, 1], [0.88, 0]];
const FINGER_SCALE: Track = [[0.66, 1.4], [0.76, 1], [0.8, 1.3]];

/** Step 4 — the squad lobby: a PIN to share, and who's in. */
export default function SquadLobbyDemo({ active }: DemoProps) {
  const clock = useLoop(active, LOOP_MS, 0.9);
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  return (
    <View style={StyleSheet.absoluteFill}>
      <MiniText style={styles.label}>SQUAD PIN</MiniText>
      <View style={styles.pinRow}>
        {PIN.map((char, i) => (
          <Keyed
            key={i}
            clock={clock}
            opacity={PIN_TRACKS[i].opacity}
            scale={PIN_TRACKS[i].scale}
            style={styles.pinCell}
          >
            <MiniText style={styles.pinChar}>{char}</MiniText>
          </Keyed>
        ))}
      </View>
      <MiniText style={styles.hint}>Share this PIN with your crew to let them in.</MiniText>

      <View style={styles.memberCard}>
        <MiniText style={styles.memberHeading}>IN THE SQUAD</MiniText>
        {PEOPLE.map((person, i) => (
          <Keyed
            key={person.name}
            clock={clock}
            opacity={MEMBER_TRACKS[i].opacity}
            y={MEMBER_TRACKS[i].y}
            style={styles.memberRow}
          >
            <MiniAvatar initials={person.initials} size={24} tint={person.tint} />
            <MiniText style={styles.memberName} numberOfLines={1}>
              {person.name}
              {i === 0 ? ' (you)' : ''}
            </MiniText>
            {i === 0 ? (
              <View style={styles.hostBadge}>
                <MiniText style={styles.hostBadgeText}>HOST</MiniText>
              </View>
            ) : null}
          </Keyed>
        ))}
      </View>

      <Keyed clock={clock} scale={START_PULSE} style={styles.startButton}>
        <Ionicons name="flame" size={12} color={colors.onPrimary} />
        <MiniText style={styles.startText}>Start Swiping</MiniText>
      </Keyed>

      <MiniText style={styles.leave}>Leave Squad</MiniText>

      <MiniTabBar active="squad" />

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
    label: {
      position: 'absolute',
      top: 26,
      left: 0,
      right: 0,
      textAlign: 'center',
      color: colors.primaryText,
      fontSize: 8,
      fontWeight: '700',
      letterSpacing: 1.5,
    },
    // Spans x 30–186, y 40–76 — the "share the PIN" arrow aims at its left end.
    pinRow: {
      position: 'absolute',
      top: 40,
      left: 30,
      width: 156,
      height: 36,
      flexDirection: 'row',
    },
    pinCell: { flex: 1, alignItems: 'center', justifyContent: 'center' },
    pinChar: { color: colors.text, fontSize: 27, fontWeight: '800' },
    hint: {
      position: 'absolute',
      top: 80,
      left: 0,
      right: 0,
      textAlign: 'center',
      color: colors.textMuted,
      fontSize: 7.5,
    },
    memberCard: {
      position: 'absolute',
      left: 12,
      top: 102,
      width: 192,
      height: 152,
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: 14,
      paddingHorizontal: 12,
      paddingTop: 11,
    },
    memberHeading: {
      color: colors.textMuted,
      fontSize: 7,
      fontWeight: '700',
      letterSpacing: 0.8,
      marginBottom: 5,
    },
    memberRow: {
      height: 38,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    memberName: { color: colors.text, fontSize: 10.5, fontWeight: '600', flex: 1 },
    hostBadge: {
      backgroundColor: colors.chipActiveBg,
      borderColor: colors.primary,
      borderWidth: 1,
      borderRadius: 999,
      paddingHorizontal: 6,
      paddingVertical: 1.5,
    },
    hostBadgeText: {
      color: colors.primaryText,
      fontSize: 6.5,
      fontWeight: '800',
      letterSpacing: 0.8,
    },
    // Spans x 12–204, y 268–304 (centre 108, 286).
    startButton: {
      position: 'absolute',
      left: 12,
      top: 268,
      width: 192,
      height: 36,
      borderRadius: 11,
      backgroundColor: colors.primary,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
    },
    startText: { color: colors.onPrimary, fontSize: 11, fontWeight: '700' },
    leave: {
      position: 'absolute',
      top: 320,
      left: 0,
      right: 0,
      textAlign: 'center',
      color: colors.nope,
      fontSize: 9,
      fontWeight: '700',
    },
  });
