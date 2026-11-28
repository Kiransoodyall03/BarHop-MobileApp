import React, { memo, useId, useMemo } from 'react';
import Svg, { Defs, G, LinearGradient, Path, Stop } from 'react-native-svg';
import { FLAME_BACK, FLAME_FRONT, YEAH_FILL_STOPS, type FlamePalette } from './effectColors';
import {
  FLAME_MIRROR,
  FLAME_TONGUE_HEIGHT,
  FLAME_TONGUE_WIDTH,
  NOPE_GLYPH_HEIGHT,
  NOPE_GLYPH_LAYERS,
  NOPE_GLYPH_WIDTH,
  YEAH_GRADIENT,
  YEAH_WORD_HEIGHT,
  YEAH_WORD_LAYERS,
  YEAH_WORD_WIDTH,
  flameTongueLayers,
  type ArtLayer,
} from './artGeometry';

// Static effect art. Every Svg here renders once and never re-renders per
// frame: the animation lives on the Animated.View wrappers around it. Size a
// wrapper at the art's LARGEST on-screen size and only ever scale it down, so
// the rasterised art is never enlarged and blurred.

/** Width / height of NopeGlyph's box (220 / 270). */
export const NOPE_GLYPH_ASPECT = NOPE_GLYPH_WIDTH / NOPE_GLYPH_HEIGHT;
/** Width / height of YeahWord's box (300 / 124). */
export const YEAH_WORD_ASPECT = YEAH_WORD_WIDTH / YEAH_WORD_HEIGHT;
/** Width / height of a flame tongue (100 / 160). */
export const FLAME_TONGUE_ASPECT = FLAME_TONGUE_WIDTH / FLAME_TONGUE_HEIGHT;

const NOPE_VIEWBOX = `0 0 ${NOPE_GLYPH_WIDTH} ${NOPE_GLYPH_HEIGHT}`;
const YEAH_VIEWBOX = `0 0 ${YEAH_WORD_WIDTH} ${YEAH_WORD_HEIGHT}`;
const FLAME_VIEWBOX = `0 0 ${FLAME_TONGUE_WIDTH} ${FLAME_TONGUE_HEIGHT}`;

function ArtPaths({ layers, gradient }: { layers: readonly ArtLayer[]; gradient?: string }) {
  return (
    <>
      {layers.map((layer, i) => (
        <Path
          key={i}
          d={layer.d}
          transform={layer.transform}
          fill={layer.fill ?? 'none'}
          stroke={layer.gradientStroke ? gradient : layer.stroke}
          strokeWidth={layer.strokeWidth}
          strokeOpacity={layer.strokeOpacity}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
    </>
  );
}

/** The NOPE X and word. Fills its parent; keep the parent at NOPE_GLYPH_ASPECT. */
export const NopeGlyph = memo(function NopeGlyph() {
  return (
    <Svg width="100%" height="100%" viewBox={NOPE_VIEWBOX}>
      <ArtPaths layers={NOPE_GLYPH_LAYERS} />
    </Svg>
  );
});

/** The YEAH word. Fills its parent; keep the parent at YEAH_WORD_ASPECT. */
export const YeahWord = memo(function YeahWord() {
  // Per-instance gradient id: the deck and the tutorial can both have one mounted.
  const gradientId = `yeahFill${useId().replace(/[^A-Za-z0-9_-]/g, '')}`;
  return (
    <Svg width="100%" height="100%" viewBox={YEAH_VIEWBOX}>
      <Defs>
        <LinearGradient
          id={gradientId}
          x1={YEAH_GRADIENT.x1}
          y1={YEAH_GRADIENT.y1}
          x2={YEAH_GRADIENT.x2}
          y2={YEAH_GRADIENT.y2}
          gradientUnits="userSpaceOnUse"
        >
          {YEAH_FILL_STOPS.map(([offset, color]) => (
            <Stop key={offset} offset={offset} stopColor={color} />
          ))}
        </LinearGradient>
      </Defs>
      <ArtPaths layers={YEAH_WORD_LAYERS} gradient={`url(#${gradientId})`} />
    </Svg>
  );
});

const FRONT_LAYERS = flameTongueLayers(FLAME_FRONT);
const BACK_LAYERS = flameTongueLayers(FLAME_BACK);

interface FlameTongueArtProps {
  /** Px. Keep width / height near FLAME_TONGUE_ASPECT (the art stretches to fit). */
  width: number;
  height: number;
  /** Flip left-to-right. */
  mirror?: boolean;
  palette: FlamePalette;
}

/** One cartoon flame tongue, flat base at the bottom. */
export const FlameTongueArt = memo(function FlameTongueArt({
  width,
  height,
  mirror = false,
  palette,
}: FlameTongueArtProps) {
  const layers = useMemo(
    () =>
      palette === FLAME_FRONT
        ? FRONT_LAYERS
        : palette === FLAME_BACK
          ? BACK_LAYERS
          : flameTongueLayers(palette),
    [palette]
  );
  return (
    <Svg width={width} height={height} viewBox={FLAME_VIEWBOX} preserveAspectRatio="none">
      <G transform={mirror ? FLAME_MIRROR : undefined}>
        <ArtPaths layers={layers} />
      </G>
    </Svg>
  );
});
