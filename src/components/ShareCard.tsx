// The one 9:16 frame every share uses (MEMORY_MAP_WRAPPED_PLAN.md, step 15):
// photo, bundle, morning-after card and every Wrapped slide. Full-bleed neon,
// one colourway per slide, with geometric edge art drawn in SVG. Never put a
// MapView inside: view-shot can't capture maps on Android.
import React, { forwardRef, useMemo } from 'react';
import { Image, StyleSheet, Text, View, type ImageStyle, type StyleProp } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import Svg, { Rect } from 'react-native-svg';
import BarHopLogo from './BarHopLogo';

export interface Colourway {
  bg: string;
  ink: string; // text on bg
  muted: string; // secondary text on bg
  a: string; // art colour 1
  b: string; // art colour 2
  dark: boolean; // bg is dark: picks the logo ink
}

const cw = (bg: string, ink: string, muted: string, a: string, b: string, dark: boolean): Colourway => ({ bg, ink, muted, a, b, dark });

// Slides cycle through their palette. Free shares use 'neon'; Pro can pick the others.
export const CARD_THEMES = {
  neon: [
    cw('#0A0A0A', '#FFFFFF', '#D9D9D9', '#FF2D95', '#FF8A00', true),
    cw('#FFE600', '#0A0A0A', '#2B2B2B', '#2F5BFF', '#00D9FF', false),
    cw('#0A0A0A', '#FFFFFF', '#D9D9D9', '#00E0FF', '#7B3DFF', true),
    cw('#FF2B1C', '#0A0A0A', '#2B0A06', '#2DF06E', '#078A36', false),
    cw('#29B6FF', '#0A0A0A', '#0D2740', '#FF2D95', '#FFE600', false),
    cw('#FF2D95', '#0A0A0A', '#3D0A24', '#FFE600', '#FF8A00', false),
  ],
  acid: [
    cw('#0A0A0A', '#FFFFFF', '#D9D9D9', '#B6FF00', '#00FFB2', true),
    cw('#B6FF00', '#0A0A0A', '#22330A', '#7B3DFF', '#FF2D95', false),
    cw('#7B3DFF', '#FFFFFF', '#E6DAFF', '#B6FF00', '#00FFB2', true),
    cw('#00FFB2', '#0A0A0A', '#063B2C', '#FF2D95', '#7B3DFF', false),
  ],
  ice: [
    cw('#05103A', '#FFFFFF', '#C9D6FF', '#00E0FF', '#FFFFFF', true),
    cw('#E8F7FF', '#05103A', '#2A3B66', '#2F5BFF', '#00E0FF', false),
    cw('#2F5BFF', '#FFFFFF', '#DCE6FF', '#00E0FF', '#E8F7FF', true),
    cw('#00E0FF', '#05103A', '#06324A', '#2F5BFF', '#FFFFFF', false),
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
      <View style={[styles.content, { paddingHorizontal: unit * 9, paddingTop: unit * 24, paddingBottom: unit * 6 }]}>
        {children(c, unit)}
      </View>
      {watermark ? (
        // A chip in the slide's own colour, so the footer reads even where it sits on the art.
        <View style={[styles.footer, { marginBottom: unit * 4, backgroundColor: c.bg, borderRadius: unit * 3, paddingHorizontal: unit * 4, paddingVertical: unit * 2 }]}>
          <BarHopLogo width={unit * 24} onDark={c.dark} />
          <Text style={{ color: c.ink, fontSize: unit * 3, fontWeight: '800', marginTop: unit * 1, opacity: 0.85 }}>
            Get BarHop on Google Play
          </Text>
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
  footer: { alignItems: 'center', alignSelf: 'center' },
  missing: { backgroundColor: 'rgba(127,127,127,0.35)' },
});
