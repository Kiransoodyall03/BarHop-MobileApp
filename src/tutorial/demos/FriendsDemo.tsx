import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme, useThemedStyles } from '../../theme/ThemeContext';
import type { ThemeColors } from '../../theme/colors';
import GhostFinger from '../components/GhostFinger';
import {
  MiniAvatar,
  MiniPhoto,
  MiniTabBar,
  MiniText,
  PEOPLE,
  VENUES,
  type DemoProps,
} from '../components/mini';
import { appear, Keyed, rise, useLoop, type Track } from '../motion';

const LOOP_MS = 7200;

// The opt-in switch goes on…
const OFF: Track = [[0.12, 1], [0.17, 0], [0.955, 0], [0.99, 1]];
const ON: Track = [[0.12, 0], [0.17, 1], [0.955, 1], [0.99, 0]];
const KNOB_X: Track = [[0.12, 0], [0.17, 12], [0.955, 12], [0.99, 0]];

// …each friend's row picks up its match count…
const COUNT_AT = [0.24, 0.32] as const;
const COUNT_TRACKS = COUNT_AT.map((at) => ({
  off: [[at, 1], [at + 0.03, 0], [0.955, 0], [0.99, 1]] as Track,
  on: [[at, 0], [at + 0.03, 1], [0.955, 1], [0.99, 0]] as Track,
}));

// …and tapping a friend shows the places you both liked.
const SHARED_OPACITY = appear(0.5, 0.06);
const SHARED_Y = rise(0.5, 18);
const VENUE_TRACKS = [0.6, 0.68].map((at) => ({ opacity: appear(at), y: rise(at, 8) }));

const FINGER_X: Track = [[0.05, 179], [0.36, 179], [0.44, 108]];
const FINGER_Y: Track = [[0.05, 79], [0.36, 79], [0.44, 157]];
const FINGER_OPACITY: Track = [[0.04, 0], [0.07, 1], [0.52, 1], [0.56, 0]];
const FINGER_SCALE: Track = [
  [0.04, 1.4], [0.12, 1], [0.16, 1.3], [0.44, 1.3], [0.48, 1], [0.52, 1.3],
];

const FRIENDS = [PEOPLE[0], PEOPLE[1]] as const;
const COUNTS = ['2 matches', '1 match'] as const;
const SHARED = [VENUES.ember, VENUES.juniper] as const;

/** Step 6 — friends: add by code, opt in, see what you both liked. */
export default function FriendsDemo({ active }: DemoProps) {
  const clock = useLoop(active, LOOP_MS, 0.9);
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  return (
    <View style={StyleSheet.absoluteFill}>
      <MiniText style={styles.title}>Friends</MiniText>
      <View style={styles.addButton}>
        <Ionicons name="person-add" size={8} color={colors.onPrimary} />
        <MiniText style={styles.addText}>Add</MiniText>
      </View>

      <View style={styles.shareCard}>
        <View style={styles.shield}>
          <Keyed clock={clock} opacity={OFF} style={StyleSheet.absoluteFill}>
            <Ionicons name="shield-outline" size={14} color={colors.textMuted} />
          </Keyed>
          <Keyed clock={clock} opacity={ON} style={StyleSheet.absoluteFill}>
            <Ionicons name="shield-checkmark" size={14} color={colors.like} />
          </Keyed>
        </View>
        <View style={styles.shareBody}>
          <MiniText style={styles.shareTitle}>Match with friends</MiniText>
          <View>
            <Keyed clock={clock} opacity={OFF}>
              <MiniText style={styles.shareSubtitle}>
                Turn on to compare your solo likes with friends.
              </MiniText>
            </Keyed>
            <Keyed clock={clock} opacity={ON} style={StyleSheet.absoluteFill}>
              <MiniText style={styles.shareSubtitle}>
                Your solo likes are shared with friends so you can match.
              </MiniText>
            </Keyed>
          </View>
        </View>
        <View style={styles.toggle}>
          <Keyed clock={clock} opacity={ON} style={styles.toggleOn} />
          <Keyed clock={clock} x={KNOB_X} style={styles.knob}>
            <Keyed clock={clock} opacity={ON} style={styles.knobOn} />
          </Keyed>
        </View>
      </View>

      <View style={styles.section}>
        <MiniText style={styles.sectionLabel}>2 FRIENDS</MiniText>
        {FRIENDS.map((friend, i) => (
          <View key={friend.name} style={styles.row}>
            <MiniAvatar initials={friend.initials} size={26} tint={friend.tint} />
            <View style={styles.rowBody}>
              <MiniText style={styles.name}>{friend.name}</MiniText>
              <View>
                <Keyed clock={clock} opacity={COUNT_TRACKS[i].off}>
                  <MiniText style={styles.count}>Matching off</MiniText>
                </Keyed>
                <Keyed clock={clock} opacity={COUNT_TRACKS[i].on} style={StyleSheet.absoluteFill}>
                  <MiniText style={[styles.count, styles.countOn]}>{COUNTS[i]}</MiniText>
                </Keyed>
              </View>
            </View>
            <Ionicons name="chevron-forward" size={10} color={colors.textFaint} />
          </View>
        ))}
      </View>

      <Keyed clock={clock} opacity={SHARED_OPACITY} y={SHARED_Y} style={styles.shared}>
        <MiniText style={styles.sharedIntro}>
          Places you and {FRIENDS[0].name} both swiped right on.
        </MiniText>
        {SHARED.map((venue, i) => (
          <Keyed
            key={venue.name}
            clock={clock}
            opacity={VENUE_TRACKS[i].opacity}
            y={VENUE_TRACKS[i].y}
            style={styles.venueRow}
          >
            <View style={styles.thumb}>
              <MiniPhoto tint={venue.tint} icon={venue.icon} artSize={16} />
            </View>
            <View style={styles.rowBody}>
              <MiniText style={styles.name} numberOfLines={1}>
                {venue.name}
              </MiniText>
              <MiniText style={styles.count} numberOfLines={1}>
                {venue.meta}
              </MiniText>
            </View>
          </Keyed>
        ))}
      </Keyed>

      <MiniTabBar active="friends" />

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
    title: {
      position: 'absolute',
      left: 14,
      top: 22,
      color: colors.text,
      fontSize: 16,
      fontWeight: '800',
    },
    // Spans x 160–204, y 22–42 — the "swap codes" arrow aims at its right edge.
    addButton: {
      position: 'absolute',
      left: 160,
      top: 22,
      width: 44,
      height: 20,
      borderRadius: 10,
      backgroundColor: colors.primary,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 3,
    },
    addText: { color: colors.onPrimary, fontSize: 8, fontWeight: '700' },

    // Spans x 12–204, y 52–106. The switch is centred on (179, 79).
    shareCard: {
      position: 'absolute',
      left: 12,
      top: 52,
      width: 192,
      height: 54,
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: 14,
      flexDirection: 'row',
      alignItems: 'center',
      paddingLeft: 10,
      paddingRight: 8,
      gap: 8,
    },
    shield: { width: 14, height: 14 },
    shareBody: { flex: 1 },
    shareTitle: { color: colors.text, fontSize: 9.5, fontWeight: '700' },
    shareSubtitle: { color: colors.textMuted, fontSize: 7, lineHeight: 9.5, marginTop: 2 },
    toggle: {
      width: 32,
      height: 20,
      borderRadius: 10,
      backgroundColor: colors.surfaceLight,
      borderColor: colors.border,
      borderWidth: 1,
      padding: 2,
    },
    toggleOn: {
      position: 'absolute',
      top: -1,
      left: -1,
      right: -1,
      bottom: -1,
      borderRadius: 10,
      backgroundColor: colors.chipActiveBg,
      borderColor: colors.like,
      borderWidth: 1,
    },
    knob: {
      width: 14,
      height: 14,
      borderRadius: 7,
      backgroundColor: colors.textFaint,
      overflow: 'hidden',
    },
    knobOn: { flex: 1, backgroundColor: colors.like },

    // First friend row is centred on (108, 157).
    section: {
      position: 'absolute',
      left: 12,
      top: 116,
      width: 192,
      height: 104,
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: 14,
      paddingHorizontal: 10,
      paddingTop: 9,
    },
    sectionLabel: {
      color: colors.textMuted,
      fontSize: 7,
      fontWeight: '700',
      letterSpacing: 0.8,
      marginBottom: 3,
    },
    row: { height: 38, flexDirection: 'row', alignItems: 'center', gap: 8 },
    rowBody: { flex: 1 },
    name: { color: colors.text, fontSize: 10, fontWeight: '700' },
    count: { color: colors.textMuted, fontSize: 7.5, marginTop: 1 },
    countOn: { color: colors.like, fontWeight: '700' },

    shared: {
      position: 'absolute',
      left: 12,
      top: 230,
      width: 192,
      height: 130,
      backgroundColor: colors.surface,
      borderColor: colors.primary,
      borderWidth: 1,
      borderRadius: 14,
      paddingHorizontal: 10,
      paddingTop: 10,
    },
    sharedIntro: { color: colors.textMuted, fontSize: 7.5, lineHeight: 10, marginBottom: 4 },
    venueRow: { height: 42, flexDirection: 'row', alignItems: 'center', gap: 8 },
    thumb: { width: 30, height: 30, borderRadius: 7, overflow: 'hidden' },
  });
