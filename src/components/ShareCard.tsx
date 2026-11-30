// The one 9:16 frame every share uses (MEMORY_MAP_WRAPPED_PLAN.md, step 15):
// single photo, bundle collage, morning-after card and each Wrapped slide.
// Never put a MapView inside: view-shot can't capture maps on Android.
import React, { forwardRef } from 'react';
import { Image, StyleSheet, Text, View, type ImageStyle, type StyleProp } from 'react-native';
import BarHopLogo from './BarHopLogo';
import { darkColors, lightColors } from '../theme/colors';

// Pro picks one of these; free shares always use 'sodium'.
export const CARD_THEMES = {
  sodium: { bg: darkColors.background, panel: darkColors.surface, text: darkColors.text, muted: darkColors.textMuted, accent: darkColors.primary, dark: true },
  cobalt: { bg: '#0B1430', panel: '#14214A', text: darkColors.text, muted: '#B9C6E6', accent: darkColors.accent, dark: true },
  parchment: { bg: lightColors.background, panel: lightColors.surface, text: lightColors.text, muted: lightColors.textMuted, accent: lightColors.primary, dark: false },
} as const;
export type CardThemeName = keyof typeof CARD_THEMES;
export type CardTheme = (typeof CARD_THEMES)[CardThemeName];

export const CARD_WIDTH = 1080;
export const CARD_HEIGHT = 1920;

export interface ShareCardProps {
  theme: CardThemeName;
  /** False only for Pro users who switched the watermark off. */
  watermark: boolean;
  /** On-screen width; the capture always renders at 1080x1920. */
  width: number;
  children: (t: CardTheme, unit: number) => React.ReactNode;
}

const ShareCard = forwardRef<View, ShareCardProps>(function ShareCard({ theme, watermark, width, children }, ref) {
  const t = CARD_THEMES[theme];
  const unit = width / 100; // layout in percent of the card's width, so the capture scales cleanly
  return (
    <View ref={ref} collapsable={false} style={[styles.card, { width, height: (width * 16) / 9, backgroundColor: t.bg, padding: unit * 6 }]}>
      <View style={styles.content}>{children(t, unit)}</View>
      {watermark ? (
        <View style={styles.footer}>
          <BarHopLogo width={unit * 30} onDark={t.dark} />
          <Text style={{ color: t.muted, fontSize: unit * 3.4, fontWeight: '700', marginTop: unit * 1.5 }}>
            Get BarHop on Google Play
          </Text>
        </View>
      ) : null}
    </View>
  );
});
export default ShareCard;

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
  card: { overflow: 'hidden', justifyContent: 'space-between' },
  content: { flex: 1 },
  footer: { alignItems: 'center' },
  missing: { backgroundColor: 'rgba(127,127,127,0.25)' },
});
