// The one 9:16 frame every share uses (MEMORY_MAP_WRAPPED_PLAN.md, step 15):
// photo, bundle, morning-after card and every Wrapped slide. Full-bleed neon,
// one colourway per slide, with geometric edge art drawn in SVG. Never put a
// MapView inside: view-shot can't capture maps on Android.
import React, { forwardRef, useMemo } from 'react';
import { Image, StyleSheet, Text, View, type ImageStyle, type StyleProp } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import Svg, { Rect } from 'react-native-svg';
import QRCode from 'react-native-qrcode-svg';
import BarHopLogo from './BarHopLogo';
import { PLAY_STORE_URL } from '../utils/links';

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

export type ArtVariant = 'stairs' | 'pixels' | 'bands' | 'corners';

export const CARD_WIDTH = 1080;
export const CARD_HEIGHT = 1920;

export interface ShareCardProps {
  colourway: Colourway;
  art: ArtVariant;
  /** False only for Pro users who switched the watermark off. */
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
      <Animated.View entering={FadeIn.duration(700)} style={StyleSheet.absoluteFill} pointerEvents="none">
        <EdgeArt variant={art} c={c} width={width} height={height} />
      </Animated.View>
      <View style={[styles.content, { paddingHorizontal: unit * 9, paddingTop: unit * 20, paddingBottom: unit * 5 }]}>
        {children(c, unit)}
      </View>
      {watermark ? (
        // A chip in the slide's own colour, so the footer reads even where it sits on the art.
        <View style={[styles.footer, { marginBottom: unit * 4, backgroundColor: c.bg, borderRadius: unit * 3, paddingHorizontal: unit * 3, paddingVertical: unit * 2 }]}>
          {/* Black on a white tile whatever the slide colour: scanners need the contrast.
              ecl L keeps the code at 29 squares; 18% of the card gives ~6.7px per
              square in the 1080px share, and the padding is the white quiet zone. */}
          <View style={{ backgroundColor: '#FFFFFF', borderRadius: unit * 1.2, padding: unit * 2 }}>
            <QRCode value={PLAY_STORE_URL} size={unit * 18} color="#000000" backgroundColor="#FFFFFF" ecl="L" />
          </View>
          <View style={{ marginLeft: unit * 3, alignItems: 'flex-start' }}>
            <BarHopLogo width={unit * 24} onDark={c.dark} />
            <Text style={{ color: c.ink, fontSize: unit * 3, fontWeight: '800', marginTop: unit * 1, opacity: 0.85 }}>
              Scan to get BarHop on Google Play
            </Text>
          </View>
        </View>
      ) : null}
    </View>
  );
});
export default ShareCard;

/**
 * Geometric edge art: stepped blocks that frame the content without touching
 * it. Four variants so consecutive slides look different. Pure SVG rectangles.
 */
function EdgeArt({ variant, c, width: w, height: h }: { variant: ArtVariant; c: Colourway; width: number; height: number }) {
  const rects = useMemo(() => {
    // Solid colours only: faded bars mix into grey on the bright backgrounds.
    // Every variant keeps to the outer ~20% so text in the middle stays clear.
    const out: { x: number; y: number; w: number; h: number; fill: string }[] = [];
    const step = w / 16;
    if (variant === 'stairs') {
      // Two diagonal staircases, top-right and bottom-left, built from offset bars.
      for (let i = 0; i < 6; i++) {
        const len = w * (0.5 - i * 0.07);
        out.push({ x: w - len, y: i * step, w: len, h: step, fill: i % 2 ? c.b : c.a });
        out.push({ x: 0, y: h - (i + 1) * step, w: len, h: step, fill: i % 2 ? c.a : c.b });
      }
    } else if (variant === 'pixels') {
      // Pixel columns down both sides that narrow towards the middle.
      const rows = Math.ceil(h / step);
      for (let r = 0; r < rows; r++) {
        const dist = Math.abs(r - rows / 2) / (rows / 2); // 0 at the middle, 1 at the ends
        const cols = Math.max(1, Math.round(1 + dist * 2.5));
        for (let k = 0; k < cols; k++) {
          const fill = (r + k) % 2 ? c.a : c.b;
          out.push({ x: k * step, y: r * step, w: step, h: step, fill });
          out.push({ x: w - (k + 1) * step, y: r * step, w: step, h: step, fill });
        }
      }
    } else if (variant === 'bands') {
      // Zigzag bands across the top and bottom edges.
      for (let band = 0; band < 2; band++) {
        for (let k = 0; k < 16; k++) {
          const lift = (k % 4) * step * 0.4 + band * step;
          const fill = band % 2 ? c.b : c.a;
          out.push({ x: k * step, y: lift, w: step + 1, h: step, fill });
          out.push({ x: k * step, y: h - lift - step, w: step + 1, h: step, fill });
        }
      }
    } else {
      // Nested blocks stepping out of all four corners.
      for (let i = 0; i < 4; i++) {
        const s = step * (3.2 - i * 0.7);
        const fill = i % 2 ? c.b : c.a;
        out.push({ x: 0, y: 0, w: s * 1.5, h: s, fill });
        out.push({ x: w - s * 1.5, y: 0, w: s * 1.5, h: s, fill });
        out.push({ x: 0, y: h - s, w: s * 1.5, h: s, fill });
        out.push({ x: w - s * 1.5, y: h - s, w: s * 1.5, h: s, fill });
      }
    }
    return out;
  }, [variant, c, w, h]);
  return (
    <Svg width={w} height={h}>
      {rects.map((r, i) => (
        <Rect key={i} x={r.x} y={r.y} width={r.w} height={r.h} fill={r.fill} />
      ))}
    </Svg>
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
