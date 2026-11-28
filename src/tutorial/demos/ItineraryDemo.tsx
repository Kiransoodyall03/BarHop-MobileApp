import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Animated, { useAnimatedProps } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import { useTheme, useThemedStyles } from '../../theme/ThemeContext';
import type { ThemeColors } from '../../theme/colors';
import {
  MiniPhoto,
  MiniTabBar,
  MiniText,
  VENUES,
  type DemoProps,
} from '../components/mini';
import { MINI_W } from '../layout';
import { appear, Keyed, popScale, rise, sample, useLoop, type Track } from '../motion';

const AnimatedPath = Animated.createAnimatedComponent(Path);

const LOOP_MS = 7200;
const MAP_H = 176;

// The route follows the street grid between the three stops.
const STOPS = [
  { x: 48, y: 126, venue: VENUES.ember },
  { x: 112, y: 60, venue: VENUES.tide },
  { x: 170, y: 112, venue: VENUES.juniper },
] as const;
const ROUTE = 'M48 126 L48 88 L112 88 L112 60 L170 60 L170 112';
const LEG_1 = 38 + 64 + 28;
const LEG_2 = 58 + 52;
const ROUTE_LENGTH = LEG_1 + LEG_2;

const STREETS = [
  'M0 88 H216',
  'M0 60 H216',
  'M0 126 H216',
  'M0 152 H216',
  'M0 30 H216',
  'M48 0 V176',
  'M112 0 V176',
  'M170 0 V176',
  'M82 0 V176',
  'M142 0 V176',
  'M16 0 V176',
  'M198 0 V176',
] as const;

// A stop drops in, then the route draws on to the next one.
const STOP_AT = [0.08, 0.3, 0.52] as const;
const STOP_TRACKS = STOP_AT.map((at) => ({
  pin: { opacity: appear(at, 0.02), scale: popScale(at) },
  row: { opacity: appear(at + 0.02), y: rise(at + 0.02) },
}));
const ROUTE_OFFSET: Track = [
  [0.14, ROUTE_LENGTH],
  [0.3, LEG_2],
  [0.36, LEG_2],
  [0.52, 0],
  [0.94, 0],
  [0.98, ROUTE_LENGTH],
];
const ROUTE_OPACITY: Track = [[0.13, 0], [0.14, 1], [0.94, 1], [0.98, 0]];

/** Step 7 — liked spots become numbered stops on a map. */
export default function ItineraryDemo({ active }: DemoProps) {
  const clock = useLoop(active, LOOP_MS, 0.9);
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const routeProps = useAnimatedProps(() => ({
    strokeDashoffset: sample(ROUTE_OFFSET, clock.value),
    strokeOpacity: sample(ROUTE_OPACITY, clock.value),
  }));

  return (
    <View style={StyleSheet.absoluteFill}>
      <View style={styles.map}>
        <Svg width={MINI_W} height={MAP_H}>
          {STREETS.map((d, i) => (
            <Path
              key={d}
              d={d}
              stroke={i < 6 ? colors.borderStrong : colors.border}
              strokeWidth={i < 6 ? 5 : 3}
            />
          ))}
          <AnimatedPath
            d={ROUTE}
            animatedProps={routeProps}
            stroke={colors.primary}
            strokeWidth={3}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray={[ROUTE_LENGTH, ROUTE_LENGTH]}
            fill="none"
          />
        </Svg>
        {STOPS.map((stop, i) => (
          <Keyed
            key={stop.venue.name}
            clock={clock}
            opacity={STOP_TRACKS[i].pin.opacity}
            scale={STOP_TRACKS[i].pin.scale}
            style={[styles.pin, { left: stop.x - 11, top: stop.y - 11 }]}
          >
            <MiniText style={styles.pinText}>{i + 1}</MiniText>
          </Keyed>
        ))}
      </View>

      <View style={styles.listHeader}>
        <View>
          <MiniText style={styles.listTitle}>Tonight&apos;s Plan</MiniText>
          <MiniText style={styles.listCount}>3 stops</MiniText>
        </View>
        <View style={styles.addButton}>
          <Ionicons name="add" size={9} color={colors.onPrimary} />
          <MiniText style={styles.addText}>Add</MiniText>
        </View>
      </View>

      {STOPS.map((stop, i) => (
        <Keyed
          key={stop.venue.name}
          clock={clock}
          opacity={STOP_TRACKS[i].row.opacity}
          y={STOP_TRACKS[i].row.y}
          style={[styles.stopRow, { top: 222 + i * 46 }]}
        >
          <View style={styles.stopNumber}>
            <MiniText style={styles.stopNumberText}>{i + 1}</MiniText>
          </View>
          <View style={styles.thumb}>
            <MiniPhoto tint={stop.venue.tint} icon={stop.venue.icon} artSize={14} />
          </View>
          <View style={styles.stopBody}>
            <MiniText style={styles.stopName} numberOfLines={1}>
              {stop.venue.name}
            </MiniText>
            <MiniText style={styles.stopMeta} numberOfLines={1}>
              {stop.venue.chips[0]}
            </MiniText>
          </View>
        </Keyed>
      ))}

      <MiniTabBar active="itinerary" />
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    map: {
      position: 'absolute',
      left: 0,
      top: 0,
      width: MINI_W,
      height: MAP_H,
      backgroundColor: colors.surfaceLight,
      borderBottomColor: colors.border,
      borderBottomWidth: 1,
      overflow: 'hidden',
    },
    pin: {
      position: 'absolute',
      width: 22,
      height: 22,
      borderRadius: 11,
      backgroundColor: colors.primary,
      borderColor: '#FFFFFF',
      borderWidth: 1.5,
      alignItems: 'center',
      justifyContent: 'center',
    },
    pinText: { color: colors.onPrimary, fontSize: 10, fontWeight: '800' },

    listHeader: {
      position: 'absolute',
      left: 14,
      right: 12,
      top: 186,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    listTitle: { color: colors.text, fontSize: 13, fontWeight: '800' },
    listCount: { color: colors.textMuted, fontSize: 7.5, marginTop: 1 },
    addButton: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 2,
      backgroundColor: colors.primary,
      borderRadius: 999,
      paddingHorizontal: 9,
      paddingVertical: 4,
    },
    addText: { color: colors.onPrimary, fontSize: 8, fontWeight: '700' },

    // Rows span x 12–204; the first is centred on y 242.
    stopRow: {
      position: 'absolute',
      left: 12,
      width: 192,
      height: 40,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: 11,
      paddingHorizontal: 8,
    },
    stopNumber: {
      width: 16,
      height: 16,
      borderRadius: 8,
      backgroundColor: colors.primary,
      alignItems: 'center',
      justifyContent: 'center',
    },
    stopNumberText: { color: colors.onPrimary, fontSize: 8, fontWeight: '800' },
    thumb: { width: 26, height: 26, borderRadius: 6, overflow: 'hidden' },
    stopBody: { flex: 1 },
    stopName: { color: colors.text, fontSize: 10, fontWeight: '700' },
    stopMeta: {
      color: colors.textMuted,
      fontSize: 7.5,
      marginTop: 1,
      textTransform: 'capitalize',
    },
  });
