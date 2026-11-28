import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useDerivedValue, type SharedValue } from 'react-native-reanimated';
import BarHopLogo from '../../components/BarHopLogo';
import {
  BOIL_STEPS,
  FlameBed,
  NOPE_GLYPH_ASPECT,
  NOPE_MAX_SCALE,
  NopeGlyph,
  YEAH_MAX_SCALE,
  YEAH_WORD_ASPECT,
  YeahWord,
} from '../../components/swipeEffects';
import { usePreferences } from '../../context/PreferencesContext';
import { useTheme, useThemedStyles } from '../../theme/ThemeContext';
import { darkColors, inkScrim, type ThemeColors } from '../../theme/colors';
import GhostFinger from '../components/GhostFinger';
import {
  MiniActionButton,
  MiniTabBar,
  MiniText,
  MiniVenueCard,
  VENUES,
  type DemoProps,
} from '../components/mini';
import { Keyed, pulse, sample, useLoop, type Track } from '../motion';

const LOOP_MS = 6400;
// Size of styles.deck. The NOPE / YEAH layers are laid out against it.
const DECK_W = 196;
const DECK_H = 250;

// Top card: dragged right, held at the threshold, released. It snaps back to
// the start while invisible, then fades in to restart the loop.
const A_X: Track = [[0.1, 0], [0.3, 76], [0.38, 300], [0.4, 300], [0.401, 0]];
const A_ROTATE: Track = [[0.1, 0], [0.3, 9], [0.38, 22], [0.4, 22], [0.401, 0]];
const A_OPACITY: Track = [[0.36, 1], [0.38, 0], [0.92, 0], [0.985, 1]];
const LIKE_STAMP: Track = [[0.13, 0], [0.24, 1], [0.4, 1], [0.401, 0]];

// Second card: grows into place as the first leaves, then goes left.
const B_X: Track = [[0.54, 0], [0.74, -76], [0.82, -300], [0.84, -300], [0.841, 0]];
const B_ROTATE: Track = [[0.54, 0], [0.74, -9], [0.82, -22], [0.84, -22], [0.841, 0]];
const B_OPACITY: Track = [[0.8, 1], [0.82, 0], [0.985, 0], [0.995, 1]];
const B_SCALE: Track = [[0.1, 0.94], [0.34, 1], [0.84, 1], [0.841, 0.94]];
const B_Y: Track = [[0.1, 10], [0.34, 0], [0.84, 0], [0.841, 10]];
const NOPE_STAMP: Track = [[0.57, 0], [0.68, 1], [0.84, 1], [0.841, 0]];

// Third card: revealed by the second leaving.
const C_SCALE: Track = [[0.54, 0.94], [0.78, 1], [0.985, 1], [0.995, 0.94]];
const C_Y: Track = [[0.54, 10], [0.78, 0], [0.985, 0], [0.995, 10]];

const FINGER_X: Track = [
  [0.06, 132], [0.1, 132], [0.3, 208], [0.34, 222],
  [0.5, 84], [0.54, 84], [0.74, 8], [0.78, -6],
];
const FINGER_Y: Track = [[0.06, 206], [0.3, 198], [0.34, 198], [0.5, 206], [0.74, 198]];
const FINGER_OPACITY: Track = [
  [0.05, 0], [0.08, 1], [0.3, 1], [0.34, 0],
  [0.49, 0], [0.52, 1], [0.74, 1], [0.78, 0],
];
const FINGER_SCALE: Track = [
  [0.05, 1.4], [0.1, 1], [0.3, 1], [0.34, 1.4],
  [0.49, 1.4], [0.54, 1], [0.74, 1], [0.78, 1.4],
];

const LIKE_PULSE = pulse(0.3);
const NOPE_PULSE = pulse(0.74);

// The NOPE / YEAH effects replace the stamps unless swipe animations are
// hidden: the same art as the real deck, driven by this demo's clock. Each art
// box is sized at the art's largest scale and only ever shrunk (never blurred),
// so the scale tracks are divided by that max scale.
const boxScale = (track: Track, max: number): Track =>
  track.map(([time, value]) => [time, value / max] as const);

// YEAH, over card A: the flames grow with the drag and flare as it flies off,
// the word pops, then both fade.
const DEMO_FLAME: Track = [[0.1, 0], [0.3, 0.72], [0.34, 1], [0.38, 0.92], [0.42, 0.95], [0.5, 0]];
const YEAH_WORD_OPACITY: Track = [[0.12, 0], [0.3, 0.65], [0.33, 0.85], [0.42, 0.85], [0.5, 0]];
const YEAH_WORD_SCALE = boxScale(
  [[0.12, 0.86], [0.3, 1], [0.335, 1.24], [0.36, 1.08], [0.42, 1.12], [0.5, YEAH_MAX_SCALE]],
  YEAH_MAX_SCALE
);
const YEAH_WORD_Y: Track = [[0.3, 0], [0.335, -5], [0.42, -7], [0.5, -16]];
/** YEAH word box at its max scale (74% of the deck width at scale 1). */
const YEAH_BOX_W = DECK_W * 0.74 * YEAH_MAX_SCALE;

// NOPE, between cards C and B: shows through the gap as B goes left, gliding
// from right of centre to the centre as B leaves, pops, then fades to reveal C.
const NOPE_ART_OPACITY: Track = [[0.57, 0], [0.74, 0.65], [0.77, 0.85], [0.84, 0.85], [0.92, 0]];
const NOPE_ART_SCALE = boxScale(
  [[0.57, 0.86], [0.74, 1], [0.79, 1.2], [0.81, 1.08], [0.84, 1.1], [0.92, NOPE_MAX_SCALE]],
  NOPE_MAX_SCALE
);
const NOPE_ART_Y: Track = [[0.74, 0], [0.79, -5], [0.84, -6], [0.92, -15]];
const NOPE_ART_X: Track = [[0.57, 24], [0.82, 0]];

/** The NOPE X, drawn between cards C and B. */
function NopeLayer({ clock }: { clock: SharedValue<number> }) {
  return (
    <View style={effectStyles.nopeFrame} pointerEvents="none">
      <Keyed
        clock={clock}
        x={NOPE_ART_X}
        y={NOPE_ART_Y}
        scale={NOPE_ART_SCALE}
        opacity={NOPE_ART_OPACITY}
        style={effectStyles.nopeBox}
      >
        <NopeGlyph />
      </Keyed>
    </View>
  );
}

/** The YEAH flames and word, drawn over card A. */
function YeahLayer({ clock }: { clock: SharedValue<number> }) {
  const level = useDerivedValue(() => sample(DEMO_FLAME, clock.value));
  // BOIL_STEPS flame poses per second, as on the deck.
  const boil = useDerivedValue(
    () => Math.floor(clock.value * (LOOP_MS / 1000) * BOIL_STEPS) % BOIL_STEPS
  );

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <FlameBed
        level={level}
        boil={boil}
        width={DECK_W * 1.06}
        height={DECK_H * 0.52}
        style={effectStyles.flames}
      />
      <Keyed
        clock={clock}
        y={YEAH_WORD_Y}
        scale={YEAH_WORD_SCALE}
        opacity={YEAH_WORD_OPACITY}
        style={effectStyles.yeahBox}
      >
        {/* Keyed replaces a static transform on itself, so the tilt goes on a child. */}
        <View style={effectStyles.yeahTilt}>
          <YeahWord />
        </View>
      </Keyed>
    </View>
  );
}

/** Step 1 — swipe right to like, left to pass. */
export default function SwipeDemo({ active }: DemoProps) {
  const clock = useLoop(active, LOOP_MS, 0.27);
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { hideSwipeAnimations } = usePreferences();

  return (
    <View style={StyleSheet.absoluteFill}>
      <View style={styles.header}>
        <BarHopLogo width={58} />
        <View style={styles.headerButtons}>
          <View style={styles.roundButton}>
            <Ionicons name="map-outline" size={11} color={colors.text} />
          </View>
          <View style={styles.roundButton}>
            <Ionicons name="options-outline" size={11} color={colors.text} />
          </View>
        </View>
      </View>

      <View style={styles.deck}>
        <Keyed clock={clock} scale={C_SCALE} y={C_Y} style={StyleSheet.absoluteFill}>
          <MiniVenueCard venue={VENUES.juniper} style={styles.fill} />
        </Keyed>

        {/* Under B, so the X shows only through the gap B leaves, then over C. */}
        {!hideSwipeAnimations && <NopeLayer clock={clock} />}

        <Keyed
          clock={clock}
          x={B_X}
          y={B_Y}
          rotate={B_ROTATE}
          scale={B_SCALE}
          opacity={B_OPACITY}
          style={StyleSheet.absoluteFill}
        >
          <MiniVenueCard venue={VENUES.tide} style={styles.fill}>
            {hideSwipeAnimations && (
              <Keyed clock={clock} opacity={NOPE_STAMP} style={styles.stampNope}>
                <View style={[styles.stamp, styles.tiltRight, { borderColor: darkColors.nope }]}>
                  <MiniText style={[styles.stampText, { color: darkColors.nope }]}>NOPE</MiniText>
                </View>
              </Keyed>
            )}
          </MiniVenueCard>
        </Keyed>

        <Keyed
          clock={clock}
          x={A_X}
          rotate={A_ROTATE}
          opacity={A_OPACITY}
          style={StyleSheet.absoluteFill}
        >
          <MiniVenueCard venue={VENUES.ember} style={styles.fill}>
            {hideSwipeAnimations && (
              <Keyed clock={clock} opacity={LIKE_STAMP} style={styles.stampLike}>
                <View style={[styles.stamp, styles.tiltLeft, { borderColor: darkColors.like }]}>
                  <MiniText style={[styles.stampText, { color: darkColors.like }]}>LIKE</MiniText>
                </View>
              </Keyed>
            )}
          </MiniVenueCard>
        </Keyed>

        {!hideSwipeAnimations && <YeahLayer clock={clock} />}
      </View>

      <Keyed clock={clock} scale={NOPE_PULSE} style={styles.nopeButton}>
        <MiniActionButton kind="nope" />
      </Keyed>
      <Keyed clock={clock} scale={LIKE_PULSE} style={styles.likeButton}>
        <MiniActionButton kind="like" />
      </Keyed>

      <MiniTabBar active="discover" />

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
    header: {
      position: 'absolute',
      top: 20,
      left: 12,
      right: 12,
      height: 22,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    headerButtons: { flexDirection: 'row', gap: 6 },
    roundButton: {
      width: 22,
      height: 22,
      borderRadius: 11,
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
      alignItems: 'center',
      justifyContent: 'center',
    },
    deck: { position: 'absolute', left: 10, top: 50, width: DECK_W, height: DECK_H },
    stampLike: { position: 'absolute', top: 16, left: 12 },
    stampNope: { position: 'absolute', top: 16, right: 12 },
    stamp: {
      borderWidth: 2.5,
      borderRadius: 5,
      paddingHorizontal: 6,
      paddingVertical: 1,
      backgroundColor: inkScrim(0.8), // same backing as the real deck's stamps
    },
    tiltLeft: { transform: [{ rotate: '-12deg' }] },
    tiltRight: { transform: [{ rotate: '12deg' }] },
    stampText: { fontSize: 17, fontWeight: '800', letterSpacing: 1 },
    // Centres at x 78 and 138, y 331 — the step's arrows aim at these.
    nopeButton: { position: 'absolute', left: 61, top: 314 },
    likeButton: { position: 'absolute', left: 121, top: 314 },
  });

// The effect art looks the same in both themes: it sits on the "photos".
const effectStyles = StyleSheet.create({
  nopeFrame: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    // Percentage padding is of the width: lifts the X a little above centre, as on the deck.
    paddingBottom: '10%',
  },
  // At the art's max scale (62% of the deck width at scale 1).
  nopeBox: { width: DECK_W * 0.62 * NOPE_MAX_SCALE, aspectRatio: NOPE_GLYPH_ASPECT },
  // Along the bottom of the deck, a little wider than it.
  flames: { position: 'absolute', left: -0.03 * DECK_W, bottom: 0 },
  // Centred 34% of the way down the deck.
  yeahBox: {
    position: 'absolute',
    left: (DECK_W - YEAH_BOX_W) / 2,
    top: DECK_H * 0.34 - YEAH_BOX_W / YEAH_WORD_ASPECT / 2,
    width: YEAH_BOX_W,
    aspectRatio: YEAH_WORD_ASPECT,
  },
  yeahTilt: { flex: 1, transform: [{ rotate: '-7deg' }] },
});
