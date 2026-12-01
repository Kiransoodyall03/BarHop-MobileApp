import React from 'react';
import { Image, type ImageStyle, type StyleProp } from 'react-native';
import { useTheme } from '../theme/ThemeContext';

// Two trimmed, transparent variants of the lockup in assets/icon.png. The store
// icon itself can't be used in-app: it's fully opaque white with dark #033947
// ink, so it renders as a white box on the auth gradient and its wordmark
// disappears against the dark surfaces.
//
// Both files are the original artwork (restored 2026-12-01 to match the brand
// theme): the spill runs from brand coral-pink to brand orange, the drink is
// pink, and the ink is dark teal on light and near-white on dark. Copies are
// kept as assets/*.neon-sunset.png; scripts/recolor-logo.py can recolour them
// or --restore them, so re-run it rather than editing the PNGs.
const LOGO_ON_LIGHT = require('../../assets/logo-on-light.png');
const LOGO_ON_DARK = require('../../assets/logo-on-dark.png');

// Intrinsic ratio of the trimmed artwork (1058 × 293). Height is derived from
// width so the lockup can never be squashed by a caller passing both.
const ASPECT_RATIO = 1058 / 293;

interface Props {
  /** Rendered width in dp; height follows the lockup's aspect ratio. */
  width: number;
  style?: StyleProp<ImageStyle>;
  /** Force the ink: share cards pick it from their own theme, not the app's. */
  onDark?: boolean;
}

/** The BarHop wordmark lockup, in whichever ink reads on the current theme. */
export default function BarHopLogo({ width, style, onDark }: Props) {
  const { mode } = useTheme();
  const dark = onDark ?? mode === 'dark';

  return (
    <Image
      source={dark ? LOGO_ON_DARK : LOGO_ON_LIGHT}
      style={[{ width, height: width / ASPECT_RATIO }, style]}
      resizeMode="contain"
      accessible
      accessibilityRole="image"
      accessibilityLabel="BarHop"
    />
  );
}
