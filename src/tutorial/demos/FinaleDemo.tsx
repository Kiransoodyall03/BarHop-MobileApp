import React from 'react';
import { StyleSheet, View } from 'react-native';
import BarHopLogo from '../../components/BarHopLogo';
import { darkColors, inkScrim } from '../../theme/colors';
import { MiniText, MiniVenueCard, VENUES, type DemoProps } from '../components/mini';
import { STAGE_H, STAGE_W } from '../layout';
import { Keyed, popScale, useLoop, type Track } from '../motion';

const LOOP_MS = 8000;
const CARD_W = 150;
const CARD_H = 214;

// Three cards fan out from one stack, hold, then gather back in.
const LEFT_X: Track = [[0.04, 0], [0.16, -76], [0.88, -76], [0.97, 0]];
const LEFT_ROTATE: Track = [[0.04, 0], [0.16, -13], [0.88, -13], [0.97, 0]];
const RIGHT_X: Track = [[0.04, 0], [0.16, 76], [0.88, 76], [0.97, 0]];
const RIGHT_ROTATE: Track = [[0.04, 0], [0.16, 13], [0.88, 13], [0.97, 0]];
const SIDE_Y: Track = [[0.04, 0], [0.16, 14], [0.88, 14], [0.97, 0]];
const STAMP_OPACITY: Track = [[0.26, 0], [0.29, 1], [0.84, 1], [0.88, 0]];
const STAMP_SCALE = popScale(0.26);

/** Closing step — no phone frame, just the deck fanned out under the logo. */
export default function FinaleDemo({ active }: DemoProps) {
  const clock = useLoop(active, LOOP_MS, 0.5);

  return (
    <View style={StyleSheet.absoluteFill}>
      <View style={styles.logo}>
        <BarHopLogo width={172} />
      </View>

      <Keyed clock={clock} x={LEFT_X} y={SIDE_Y} rotate={LEFT_ROTATE} style={styles.card}>
        <MiniVenueCard venue={VENUES.tide} style={styles.fill} />
      </Keyed>
      <Keyed clock={clock} x={RIGHT_X} y={SIDE_Y} rotate={RIGHT_ROTATE} style={styles.card}>
        <MiniVenueCard venue={VENUES.juniper} style={styles.fill} />
      </Keyed>
      <View style={styles.card}>
        <MiniVenueCard venue={VENUES.ember} style={styles.fill}>
          <Keyed
            clock={clock}
            opacity={STAMP_OPACITY}
            scale={STAMP_SCALE}
            style={styles.stampSlot}
          >
            <View style={[styles.stamp, { borderColor: darkColors.like }]}>
              <MiniText style={[styles.stampText, { color: darkColors.like }]}>LIKE</MiniText>
            </View>
          </Keyed>
        </MiniVenueCard>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  logo: { position: 'absolute', top: 44, left: 0, right: 0, alignItems: 'center' },
  card: {
    position: 'absolute',
    left: (STAGE_W - CARD_W) / 2,
    top: STAGE_H - CARD_H - 62,
    width: CARD_W,
    height: CARD_H,
  },
  stampSlot: { position: 'absolute', top: 16, left: 12 },
  stamp: {
    borderWidth: 2.5,
    borderRadius: 5,
    paddingHorizontal: 6,
    paddingVertical: 1,
    backgroundColor: inkScrim(0.8), // same backing as the real deck's stamps
    transform: [{ rotate: '-12deg' }],
  },
  stampText: { fontSize: 17, fontWeight: '800', letterSpacing: 1 },
});
