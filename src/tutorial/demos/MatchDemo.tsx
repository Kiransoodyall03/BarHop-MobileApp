import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useTheme, useThemedStyles } from '../../theme/ThemeContext';
import { darkColors, inkScrim, type ThemeColors } from '../../theme/colors';
import {
  MiniActionButton,
  MiniAvatar,
  MiniPhoto,
  MiniTabBar,
  MiniText,
  MiniVenueCard,
  PEOPLE,
  VENUES,
  type DemoProps,
} from '../components/mini';
import { appear, Keyed, popScale, rise, useLoop, type Track } from '../motion';

const LOOP_MS = 6600;

// Each member's like lands in turn…
const VOTE_AT = [0.08, 0.2, 0.32] as const;
const VOTE_TRACKS = VOTE_AT.map((at) => ({ opacity: appear(at, 0.02), scale: popScale(at) }));

// …and the third one sets the match screen off.
const SCRIM: Track = [[0.42, 0], [0.48, 1], [0.94, 1], [0.98, 0]];
const TITLE_OPACITY: Track = [[0.48, 0], [0.51, 1]];
const TITLE_SCALE: Track = [[0.48, 2.4], [0.55, 0.92], [0.59, 1]];
const SUBTITLE: Track = [[0.56, 0], [0.6, 1]];
const CARD_OPACITY: Track = [[0.56, 0], [0.62, 1]];
const CARD_Y = rise(0.56, 26);
const BUTTON: Track = [[0.66, 0], [0.7, 1]];

/** Step 5 — everyone in the squad swipes right, and it's a match. */
export default function MatchDemo({ active }: DemoProps) {
  const clock = useLoop(active, LOOP_MS, 0.9);
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const venue = VENUES.ember;

  return (
    <View style={StyleSheet.absoluteFill}>
      <View style={styles.deck}>
        <MiniVenueCard venue={venue} style={styles.fill} />
      </View>
      <View style={styles.nopeButton}>
        <MiniActionButton kind="nope" />
      </View>
      <View style={styles.likeButton}>
        <MiniActionButton kind="like" />
      </View>
      <MiniTabBar active="discover" />

      {/* The match screen, as MatchModal draws it. */}
      <Keyed clock={clock} opacity={SCRIM} style={styles.scrim}>
        <Keyed clock={clock} opacity={TITLE_OPACITY} scale={TITLE_SCALE} style={styles.titleWrap}>
          <MiniText style={styles.title}>IT&apos;S A MATCH!</MiniText>
        </Keyed>
        <Keyed clock={clock} opacity={SUBTITLE} style={styles.subtitleWrap}>
          <MiniText style={styles.subtitle}>All 3 of you want {venue.name}.</MiniText>
        </Keyed>
        <Keyed clock={clock} opacity={CARD_OPACITY} y={CARD_Y} style={styles.matchCard}>
          <View style={styles.matchImage}>
            <MiniPhoto tint={venue.tint} icon={venue.icon} />
          </View>
          <View style={styles.matchBody}>
            <MiniText style={styles.matchName} numberOfLines={1}>
              {venue.name}
            </MiniText>
            <View style={styles.addressRow}>
              <Ionicons name="location" size={8} color={colors.textMuted} />
              <MiniText style={styles.matchAddress}>14 Fourth Avenue</MiniText>
            </View>
          </View>
        </Keyed>
        <Keyed clock={clock} opacity={BUTTON} style={styles.keepButton}>
          <LinearGradient
            colors={colors.buttonGradient}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.keepInner}
          >
            <MiniText style={styles.keepText}>Keep Swiping</MiniText>
          </LinearGradient>
        </Keyed>
      </Keyed>

      {/* The squad's votes stay above the scrim so the cause stays in view. */}
      <View style={styles.voters}>
        {PEOPLE.map((person, i) => (
          <View key={person.name} style={styles.voter}>
            <MiniAvatar
              initials={person.initials}
              size={32}
              tint={person.tint}
              style={styles.voterAvatar}
            />
            <Keyed
              clock={clock}
              opacity={VOTE_TRACKS[i].opacity}
              scale={VOTE_TRACKS[i].scale}
              style={styles.vote}
            >
              <Ionicons name="heart" size={8} color={colors.background} />
            </Keyed>
          </View>
        ))}
      </View>
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    fill: { flex: 1 },
    deck: { position: 'absolute', left: 16, top: 70, width: 184, height: 232 },
    nopeButton: { position: 'absolute', left: 61, top: 314 },
    likeButton: { position: 'absolute', left: 121, top: 314 },

    // Avatars centred on x 62, 108, 154 at y 40.
    voters: {
      position: 'absolute',
      top: 24,
      left: 39,
      width: 138,
      height: 34,
      flexDirection: 'row',
      justifyContent: 'space-between',
    },
    voter: { width: 46, alignItems: 'center' },
    voterAvatar: { borderWidth: 1.5, borderColor: colors.background },
    vote: {
      position: 'absolute',
      right: 3,
      bottom: -2,
      width: 15,
      height: 15,
      borderRadius: 8,
      backgroundColor: colors.like,
      borderColor: colors.background,
      borderWidth: 1.5,
      alignItems: 'center',
      justifyContent: 'center',
    },

    scrim: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: inkScrim(0.9),
    },
    titleWrap: { position: 'absolute', top: 76, left: 0, right: 0, alignItems: 'center' },
    // Dark scrim in both themes, as in MatchModal → the dark palette's amber.
    title: { color: darkColors.primaryText, fontSize: 21, fontWeight: '900', letterSpacing: 0.5 },
    subtitleWrap: { position: 'absolute', top: 106, left: 0, right: 0, alignItems: 'center' },
    subtitle: { color: 'rgba(255, 255, 255, 0.85)', fontSize: 8.5 },
    // Spans x 26–190, y 128–278 — the "that's the spot" arrow aims at its right edge.
    matchCard: {
      position: 'absolute',
      left: 26,
      top: 128,
      width: 164,
      height: 150,
      borderRadius: 12,
      overflow: 'hidden',
      backgroundColor: colors.surface,
      borderColor: colors.primary,
      borderWidth: 1,
    },
    matchImage: { height: 96, overflow: 'hidden' },
    matchBody: { paddingHorizontal: 10, paddingTop: 8 },
    matchName: { color: colors.text, fontSize: 12, fontWeight: '800' },
    addressRow: { flexDirection: 'row', alignItems: 'center', gap: 3, marginTop: 4 },
    matchAddress: { color: colors.textMuted, fontSize: 8 },
    keepButton: {
      position: 'absolute',
      left: 26,
      top: 292,
      width: 164,
      height: 30,
      borderRadius: 10,
      overflow: 'hidden',
    },
    keepInner: { flex: 1, alignItems: 'center', justifyContent: 'center' },
    keepText: { color: colors.onPrimary, fontSize: 10, fontWeight: '700' },
  });
