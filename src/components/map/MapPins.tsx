// The memory map's markers. Fixed colours in both themes: Android turns a
// marker into a bitmap, so a theme switch would not reach one already drawn.
import React, { useEffect, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { Marker } from 'react-native-maps';
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg';
import { LinearGradient } from 'expo-linear-gradient';
import type { Memory } from '../../services/memoryService';
import { LIT_GRADIENT, inkScrim } from '../../theme/colors';
import type { VenuePin } from '../../utils/memoryPins';
import type { VisitVenue } from '../../utils/visits';

/** Android redraws a marker's bitmap only while this is true, so it turns off once the pin is complete. */
function useRedraw(done: boolean, giveUpMs: number) {
  const [drawing, setDrawing] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setDrawing(false), done ? 300 : giveUpMs); // a dead link must not redraw forever
    return () => clearTimeout(timer);
  }, [done, giveUpMs]);
  return drawing;
}

const W = 116;
const H = 122;
const CENTRE_Y = 50; // the photo's centre, which sits on the venue

function Glow({ id, size, strength }: { id: string; size: number; strength: number }) {
  return (
    <Svg width={size} height={size}>
      <Defs>
        <RadialGradient id={id} cx="50%" cy="50%" r="50%">
          <Stop offset="0" stopColor={LIT_GRADIENT[0]} stopOpacity={strength} />
          <Stop offset="0.5" stopColor={LIT_GRADIENT[1]} stopOpacity={strength * 0.55} />
          <Stop offset="1" stopColor={LIT_GRADIENT[1]} stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Circle cx={size / 2} cy={size / 2} r={size / 2} fill={`url(#${id})`} />
    </Svg>
  );
}

/** A venue's photos: a glowing stack when it has one from tonight, a small print when it doesn't. */
export function MemoryPin({ pin: { venue, photos, tonight }, onPress }: { pin: VenuePin<VisitVenue, Memory>; onPress: () => void }) {
  const lit = tonight > 0;
  const prints = photos.slice(0, lit ? 2 : 1);
  const [loaded, setLoaded] = useState(0);
  const redraw = useRedraw(loaded >= prints.length, 15_000);
  const [front, back] = prints;
  const onLoad = () => setLoaded((n) => n + 1);
  return (
    <Marker
      coordinate={{ latitude: venue.latitude, longitude: venue.longitude }}
      anchor={{ x: 0.5, y: lit ? CENTRE_Y / H : 0.5 }}
      centerOffset={{ x: 0, y: lit ? H / 2 - CENTRE_Y : 0 }}
      zIndex={lit ? 10 + Math.min(tonight, 50) : 5}
      tracksViewChanges={redraw}
      onPress={onPress}
      accessibilityLabel={`Photos at ${venue.name}${lit ? `, ${tonight} tonight` : ''}`}
    >
      {lit ? (
        <View style={styles.lit}>
          <View style={styles.glow}><Glow id="lit" size={100} strength={0.95} /></View>
          {back ? (
            <View style={[styles.print, styles.backPrint]}>
              <Image source={{ uri: back.backUrl }} style={styles.photo} resizeMethod="resize" onLoad={onLoad} />
            </View>
          ) : null}
          <LinearGradient colors={LIT_GRADIENT} style={[styles.print, styles.frontPrint]}>
            <Image source={{ uri: front.backUrl }} style={styles.photo} resizeMethod="resize" onLoad={onLoad} />
          </LinearGradient>
          <View style={styles.count}><Text style={styles.countText}>{tonight}</Text></View>
          <View style={styles.name}><Text style={styles.nameText} numberOfLines={1}>{venue.name}</Text></View>
        </View>
      ) : (
        <View style={styles.faded}>
          <Image source={{ uri: front.backUrl }} style={styles.photo} resizeMethod="resize" onLoad={onLoad} />
        </View>
      )}
    </Marker>
  );
}

/** A venue nobody has posted from yet: an ember waiting for its first photo. */
export function EmberPin({ venue, onPress }: { venue: VisitVenue; onPress: () => void }) {
  const redraw = useRedraw(true, 0);
  return (
    <Marker
      coordinate={{ latitude: venue.latitude, longitude: venue.longitude }}
      anchor={{ x: 0.5, y: 0.5 }}
      zIndex={1}
      tracksViewChanges={redraw}
      onPress={onPress}
      accessibilityLabel={`${venue.name}, no photos yet`}
    >
      <View style={styles.ember}>
        <View style={StyleSheet.absoluteFill}><Glow id="ember" size={36} strength={0.4} /></View>
        <View style={styles.emberCore} />
      </View>
    </Marker>
  );
}

const styles = StyleSheet.create({
  lit: { width: W, height: H, alignItems: 'center' },
  glow: { position: 'absolute', top: 0, left: (W - 100) / 2 },
  print: { position: 'absolute', width: 50, height: 60, borderRadius: 12, padding: 3 },
  frontPrint: { top: CENTRE_Y - 30, transform: [{ rotate: '4deg' }] },
  backPrint: { top: CENTRE_Y - 33, left: (W - 50) / 2 - 9, backgroundColor: '#FFFFFF', transform: [{ rotate: '-13deg' }] },
  photo: { flex: 1, borderRadius: 9, backgroundColor: '#262626' },
  count: {
    position: 'absolute',
    top: CENTRE_Y - 38,
    left: W / 2 + 14,
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    paddingHorizontal: 5,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
  },
  countText: { color: '#000000', fontSize: 12, fontWeight: '900' },
  name: { position: 'absolute', bottom: 8, maxWidth: W, backgroundColor: inkScrim(0.82), borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3 },
  nameText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  faded: { width: 38, height: 46, borderRadius: 10, padding: 2, backgroundColor: '#FFFFFF' },
  ember: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  emberCore: { width: 7, height: 7, borderRadius: 3.5, backgroundColor: LIT_GRADIENT[0], opacity: 0.8 },
});
