// The one 9:16 frame every share uses (MEMORY_MAP_WRAPPED_PLAN.md, step 15):
// photo, bundle, morning-after card and every Wrapped slide. Full-bleed neon,
// one colourway per slide, with BarHop's own background art drawn in SVG. Never put a
// MapView inside: view-shot can't capture maps on Android.
import React, { forwardRef } from 'react';
import { Image, StyleSheet, Text, View, type ImageStyle, type StyleProp } from 'react-native';
import Animated, { FadeIn, FadeInDown, FadeInLeft, FadeInRight, FadeInUp } from 'react-native-reanimated';
import Svg, { Circle, Ellipse, Path, Rect } from 'react-native-svg';
import QRCode from 'react-native-qrcode-svg';
import BarHopLogo from './BarHopLogo';
import { STORE_NAME, STORE_URL } from '../utils/links';

export interface Colourway {
  bg: string;
  ink: string; // text on bg
  muted: string; // secondary text on bg
  a: string; // art colour 1
  b: string; // art colour 2
  dark: boolean; // bg is dark: picks the logo ink
}

const cw = (bg: string, ink: string, muted: string, a: string, b: string, dark: boolean): Colourway => ({ bg, ink, muted, a, b, dark });

// Slides cycle through their palette, built only from the BarHop brand colours
// (red-pink #EF1746 leads). Free shares use 'brand'; Pro can pick the others.
// Every ink/bg pair is at least 4.5:1.
export const CARD_THEMES = {
  brand: [
    cw('#EF1746', '#000000', '#000000', '#FF994B', '#F37110', false),
    cw('#000000', '#FFFFFF', '#B5B5B5', '#EF1746', '#FF4388', true),
    cw('#F37110', '#000000', '#262626', '#EF1746', '#FCFCFC', false),
    cw('#262626', '#FFFFFF', '#B9B9B9', '#2EB73E', '#3596BC', true),
    cw('#3564BC', '#FFFFFF', '#EFEFEF', '#FF4388', '#FF994B', true),
    cw('#2EB73E', '#000000', '#262626', '#3564BC', '#000000', false),
  ],
  sunset: [
    cw('#FF4388', '#000000', '#262626', '#F37110', '#FF994B', false),
    cw('#000000', '#FFFFFF', '#B5B5B5', '#F37110', '#FF994B', true),
    cw('#FF994B', '#000000', '#262626', '#EF1746', '#DF2C6C', false),
    cw('#DF2C6C', '#000000', '#000000', '#FF994B', '#FCFCFC', false),
  ],
  night: [
    cw('#000000', '#FFFFFF', '#B5B5B5', '#3564BC', '#3596BC', true),
    cw('#3596BC', '#000000', '#000000', '#3564BC', '#FCFCFC', false),
    cw('#262626', '#FFFFFF', '#B9B9B9', '#2EB73E', '#1D9D3F', true),
    cw('#1D9D3F', '#000000', '#000000', '#262626', '#2EB73E', false),
  ],
} as const;
export type CardThemeName = keyof typeof CARD_THEMES;

export function colourwayFor(theme: CardThemeName, slideIndex: number): Colourway {
  const list = CARD_THEMES[theme];
  return list[((slideIndex % list.length) + list.length) % list.length];
}

export type ArtVariant = 'route' | 'spill' | 'fizz' | 'neon' | 'coasters' | 'skyline';

export const CARD_WIDTH = 1080;
export const CARD_HEIGHT = 1920;

export interface ShareCardProps {
  colourway: Colourway;
  art: ArtVariant;
  /** The BarHop + QR footer. Hidden on screen for Pro; every shared image shows it. */
  watermark: boolean;
  /** On-screen width; the capture always renders at 1080x1920. */
  width: number;
  children: (c: Colourway, unit: number) => React.ReactNode;
}

const ShareCard = forwardRef<View, ShareCardProps>(function ShareCard({ colourway: c, art, watermark, width, children }, ref) {
  const height = (width * 16) / 9;
  const unit = width / 100; // layout in percent of the card's width, so the capture scales cleanly
  return (
    <View ref={ref} collapsable={false} style={[styles.card, { width, height, backgroundColor: c.bg }]}>
      <EdgeArt variant={art} c={c} width={width} height={height} />
      <View style={[styles.content, { paddingHorizontal: unit * 9, paddingTop: unit * 20, paddingBottom: unit * 5 }]}>
        {children(c, unit)}
      </View>
      {/* A chip in the slide's own colour, so the footer reads even where it sits on the art.
          Always laid out, only made invisible, so the slide doesn't jump when a share shows it. */}
      <View
        style={[styles.footer, { opacity: watermark ? 1 : 0, marginBottom: unit * 4, backgroundColor: c.bg, borderRadius: unit * 3, paddingHorizontal: unit * 3, paddingVertical: unit * 2 }]}
        pointerEvents="none"
        accessibilityElementsHidden={!watermark}
        importantForAccessibility={watermark ? 'auto' : 'no-hide-descendants'}
      >
          {/* Black on a white tile whatever the slide colour: scanners need the contrast.
              ecl L keeps the code at 29 squares; 18% of the card gives ~6.7px per
              square in the 1080px share, and the padding is the white quiet zone. */}
          {STORE_URL ? (
            <View style={{ backgroundColor: '#FFFFFF', borderRadius: unit * 1.2, padding: unit * 2 }}>
              <QRCode value={STORE_URL} size={unit * 18} color="#000000" backgroundColor="#FFFFFF" ecl="L" />
            </View>
          ) : null}
          <View style={{ marginLeft: unit * 3, alignItems: 'flex-start' }}>
            <BarHopLogo width={unit * 24} onDark={c.dark} />
            {STORE_URL ? (
              <Text style={{ color: c.ink, fontSize: unit * 3, fontWeight: '800', marginTop: unit * 1, opacity: 0.85 }}>
                Scan to get BarHop on {STORE_NAME}
              </Text>
            ) : null}
          </View>
      </View>
    </View>
  );
});
export default ShareCard;

// ── Background art ────────────────────────────────────────────────────────
// Six BarHop-own looks, drawn on a 110 x 196 grid (the card's 9:16). Keep-out
// zones on that grid: the text sits in x 10-100 below y 22 and above y 160,
// and the footer chip covers x 10-100, y 163-192. So the art lives in the top
// band, the side margins and the bottom corners. Solid colours only: faded
// shapes mix into grey on the bright backgrounds.
const GRID_W = 110;
const GRID_H = 196;

type Layer = { top: React.ReactNode; bottom: React.ReactNode };
type Enter = { top: EntryAnim; bottom: EntryAnim };
type EntryAnim = React.ComponentProps<typeof Animated.View>['entering'];

// Light motion, once, as the slide opens. The shared image is the still frame.
// (FadeInUp starts above and settles down; FadeInDown starts below and rises.)
const ENTER: Record<ArtVariant, Enter> = {
  route: { top: FadeInLeft.duration(900), bottom: FadeInRight.duration(900).delay(200) },
  spill: { top: FadeInUp.duration(1000), bottom: FadeIn.duration(700).delay(500) },
  fizz: { top: FadeIn.duration(700).delay(600), bottom: FadeInDown.duration(1400) },
  neon: { top: FadeIn.duration(1100), bottom: FadeIn.duration(1100).delay(300) },
  coasters: { top: FadeInLeft.duration(800), bottom: FadeInRight.duration(800).delay(150) },
  skyline: { top: FadeIn.duration(900).delay(500), bottom: FadeInDown.duration(1100) },
};

function artLayers(variant: ArtVariant, c: Colourway): Layer {
  const ink = c.ink;
  const pin = (x: number, y: number, fill: string) => <Circle key={`p${x},${y}`} cx={x} cy={y} r={4.6} fill={fill} stroke={ink} strokeWidth={1.8} />;
  const dots = { fill: 'none', stroke: ink, strokeWidth: 2.4, strokeDasharray: '0.1 5', strokeLinecap: 'round' as const };
  const tube = { fill: 'none', strokeWidth: 3, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };

  switch (variant) {
    case 'route': // a bar crawl: dotted hops between venue pins
      return {
        top: (
          <>
            <Path d="M8 12 Q31 0 54 12 T100 14 Q108 26 104 40" {...dots} />
            {[pin(8, 12, c.a), pin(54, 12, c.b), pin(100, 14, c.a), pin(104, 40, c.b)]}
          </>
        ),
        bottom: (
          <>
            <Path d="M5 150 Q0 172 12 188 T60 192 T104 184" {...dots} />
            {[pin(5, 150, c.a), pin(104, 184, c.b)]}
          </>
        ),
      };
    case 'spill': { // drips running down from the top, a puddle at the bottom (the logo's spill)
      const drips: [number, number, number][] = [[6, 44, 3.2], [22, 17, 3], [40, 14, 2.5], [62, 16, 3], [84, 13, 2.5], [104, 36, 3.4]];
      return {
        top: (
          <>
            <Rect x={0} y={0} width={GRID_W} height={10} fill={c.a} />
            {drips.map(([x, len, r]) => (
              <Path key={x} d={`M${x - r} 9 V${len} a${r} ${r} 0 0 0 ${2 * r} 0 V9 Z`} fill={c.a} />
            ))}
            <Ellipse cx={6} cy={53} rx={2.2} ry={3} fill={c.a} />
            <Ellipse cx={104} cy={46} rx={2.4} ry={3.2} fill={c.a} />
          </>
        ),
        bottom: (
          <>
            <Path d="M0 196 V186 Q14 179 28 186 T56 186 T84 186 T110 183 V196 Z" fill={c.b} />
            <Circle cx={7} cy={175} r={2.2} fill={c.b} />
            <Circle cx={103} cy={172} r={2.6} fill={c.b} />
          </>
        ),
      };
    }
    case 'fizz': { // bubbles climbing the side margins, fizz along the top
      const ring = (x: number, y: number, r: number) => <Circle key={`${x},${y}`} cx={x} cy={y} r={r} fill="none" stroke={ink} strokeWidth={Math.min(2.2, r * 0.6)} />;
      return {
        top: (
          <>
            {[[16, 8, 2], [30, 15, 1.4], [48, 6, 2.4], [66, 13, 1.6], [82, 7, 2], [97, 14, 3.2]].map(([x, y, r]) => ring(x, y, r))}
          </>
        ),
        bottom: (
          <>
            <Circle cx={14} cy={194} r={10} fill={c.a} />
            <Circle cx={97} cy={193} r={11} fill={c.b} />
            {[[6, 184, 4.5], [4, 170, 3], [7, 157, 2.4], [5, 143, 2], [6, 127, 1.6], [4, 112, 1.2],
              [104, 180, 4.8], [106, 165, 3], [103, 151, 2.4], [106, 136, 2], [104, 119, 1.5], [105, 104, 1.2]].map(([x, y, r]) => ring(x, y, r))}
          </>
        ),
      };
    }
    case 'neon': // neon-tube doodles: a squiggle, a cocktail glass, sparkles
      return {
        top: (
          <>
            <Path d="M6 14 q6 -8 12 0 t12 0 t12 0" stroke={c.a} {...tube} />
            <Path d="M84 6 h20 l-10 11 z M94 17 v8 m-5 0 h10" stroke={c.b} {...tube} />
            <Circle cx={99} cy={9} r={1.6} fill={ink} />
            <Path d="M5 96 v8 M1 100 h8" stroke={c.b} {...tube} />
            <Path d="M104 66 a4 4 0 1 1 0 8" stroke={c.a} {...tube} />
          </>
        ),
        bottom: (
          <>
            <Path d="M1 196 a10 10 0 0 1 20 0" stroke={c.b} {...tube} />
            <Path d="M84 193 l5 -6 l5 6 l5 -6 l5 6" stroke={c.a} {...tube} />
            <Path d="M105 96 v8 M101 100 h8" stroke={ink} {...tube} />
          </>
        ),
      };
    case 'coasters': // stacked coasters with printed rings, cut off by the edges
      return {
        top: (
          <>
            <Circle cx={4} cy={8} r={22} fill={c.a} />
            <Circle cx={4} cy={8} r={15} fill="none" stroke={ink} strokeWidth={1.8} />
            <Circle cx={4} cy={8} r={8} fill="none" stroke={ink} strokeWidth={1.8} />
            <Circle cx={102} cy={4} r={10} fill={c.b} />
            <Circle cx={102} cy={4} r={5.5} fill="none" stroke={ink} strokeWidth={1.6} />
          </>
        ),
        bottom: (
          <>
            <Circle cx={2} cy={182} r={10} fill={c.a} />
            <Circle cx={84} cy={200} r={13} fill={ink} />
            <Circle cx={106} cy={188} r={24} fill={c.b} />
            <Circle cx={106} cy={188} r={16} fill="none" stroke={ink} strokeWidth={1.8} />
          </>
        ),
      };
    case 'skyline': { // night city: stars and a moon above, towers framing the sides
      const windows = [[2, 136], [5.5, 136], [2, 146], [5.5, 152], [2, 160], [103, 148], [106.5, 148], [103, 158], [106.5, 166], [103, 176]];
      return {
        top: (
          <>
            {[[14, 8, 1.4], [30, 17, 1.1], [48, 6, 1.6], [70, 14, 1.2], [80, 5, 1.1], [6, 40, 1.1], [104, 84, 1.2]].map(([x, y, r]) => (
              <Circle key={`${x},${y}`} cx={x} cy={y} r={r} fill={ink} />
            ))}
            <Circle cx={98} cy={14} r={7} fill={c.a} />
            <Circle cx={101.5} cy={11.5} r={5.6} fill={c.bg} />
          </>
        ),
        bottom: (
          <>
            <Path d="M0 196 V128 H4 V118 H5 V128 H9 V170 H18 V167 H28 V174 H40 V168 H52 V172 H64 V166 H76 V171 H88 V168 H100 V140 H110 V196 Z" fill={c.a} />
            {windows.map(([x, y]) => <Rect key={`${x},${y}`} x={x} y={y} width={1.8} height={2.4} fill={c.b} />)}
          </>
        ),
      };
    }
  }
}

function EdgeArt({ variant, c, width: w, height: h }: { variant: ArtVariant; c: Colourway; width: number; height: number }) {
  const { top, bottom } = artLayers(variant, c);
  const enter = ENTER[variant];
  return (
    <>
      {([['top', top], ['bottom', bottom]] as const).map(([part, shapes]) => (
        <Animated.View key={part} entering={enter[part]} style={StyleSheet.absoluteFill} pointerEvents="none">
          <Svg width={w} height={h} viewBox={`0 0 ${GRID_W} ${GRID_H}`} preserveAspectRatio="none">
            {shapes}
          </Svg>
        </Animated.View>
      ))}
    </>
  );
}

/**
 * An image that always reports when it has settled, loaded or failed, so the
 * Share button can wait for every image without one dead link blocking it.
 */
export function CardImage({
  uri,
  style,
  onSettled,
}: {
  uri: string;
  style: StyleProp<ImageStyle>;
  onSettled: () => void;
}) {
  const [failed, setFailed] = React.useState(false);
  if (failed) return <View style={[style as object, styles.missing]} />;
  return (
    <Image
      source={{ uri }}
      style={style}
      onLoad={onSettled}
      onError={() => {
        setFailed(true);
        onSettled();
      }}
    />
  );
}

const styles = StyleSheet.create({
  card: { overflow: 'hidden' },
  content: { flex: 1, justifyContent: 'center' },
  footer: { flexDirection: 'row', alignItems: 'center', alignSelf: 'center' },
  missing: { backgroundColor: 'rgba(127,127,127,0.35)' },
});
