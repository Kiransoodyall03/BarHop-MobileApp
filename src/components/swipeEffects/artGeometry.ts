// Geometry of the static NOPE / YEAH art as plain data (no React Native
// imports), rendered by art.tsx. Units are each Svg's viewBox units.
import {
  NOPE_DEEP,
  NOPE_RED,
  NOPE_SHINE,
  NOPE_WORD,
  OUTLINE,
  YEAH_SHADOW,
  type FlamePalette,
} from './effectColors';

/** One path of the effect art. Layers without a `fill` are stroke-only. */
export interface ArtLayer {
  d: string;
  /** SVG transform string. */
  transform?: string;
  fill?: string;
  stroke?: string;
  /** Stroke with the Svg's gradient instead of `stroke`. */
  gradientStroke?: boolean;
  strokeWidth?: number;
  strokeOpacity?: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

// ---------------------------------------------------------------------------
// Lettering. Letters are thick round-capped strokes in a 44 × 56 cell (origin
// top-left), not SVG <Text>: no font is bundled, Android ignores light text
// weights, and mitred text outlines spike. Each word is drawn in passes
// (shadow, outline, fill) across all of its letters, so neighbouring outlines
// merge into one sticker-like shape.

const CELL_CX = 22;
const CELL_CY = 28;
const LETTERS = {
  N: 'M7 50 V6 L37 50 V6',
  O: 'M22 6 C32 6 38 16 38 28 C38 40 32 50 22 50 C12 50 6 40 6 28 C6 16 12 6 22 6 Z',
  P: 'M8 50 V6 H23 C32 6 37 11 37 18 C37 25 32 30 23 30 H8',
  E: 'M36 6 H8 V50 H36 M8 28 H30',
  Y: 'M6 6 L22 27 L38 6 M22 27 V50',
  A: 'M5 50 L22 6 L39 50 M11.5 34 H32.5',
  H: 'M7 6 V50 M37 6 V50 M7 28 H37',
} as const;

interface Lettering {
  letters: readonly (keyof typeof LETTERS)[];
  /** Cell scale. Stroke widths are in cell units, so they scale with it. */
  k: number;
  /** Left edge of the first cell and the step between cells (viewBox units). */
  x0: number;
  step: number;
  /** Top edge of the cells (viewBox units). */
  y0: number;
  /** Per-letter tilt in degrees, about the cell centre. */
  tilt: readonly number[];
}

interface LetterPass {
  /** Offset in viewBox units, applied outside the cell scale (drop shadows). */
  dx: number;
  dy: number;
  stroke?: string;
  gradientStroke?: boolean;
  strokeWidth: number;
}

function letterLayers(word: Lettering, passes: readonly LetterPass[]): ArtLayer[] {
  const layers: ArtLayer[] = [];
  const scale = word.k === 1 ? '' : ` scale(${word.k})`;
  for (const pass of passes) {
    word.letters.forEach((letter, i) => {
      const x = round2(word.x0 + i * word.step + pass.dx);
      const y = round2(word.y0 + pass.dy);
      layers.push({
        d: LETTERS[letter],
        transform: `translate(${x} ${y})${scale} rotate(${word.tilt[i]} ${CELL_CX} ${CELL_CY})`,
        stroke: pass.stroke,
        gradientStroke: pass.gradientStroke,
        strokeWidth: pass.strokeWidth,
      });
    });
  }
  return layers;
}

// ---------------------------------------------------------------------------
// NOPE: a cartoon X over the word. Both bars are one path, so the translucent
// shadow has no darker patch where they cross, and the red pass covers the
// outline at the crossing (one merged X rather than two sticks).

export const NOPE_GLYPH_WIDTH = 220;
export const NOPE_GLYPH_HEIGHT = 270;

const X_BARS = 'M52 40 L168 156 M168 40 L52 156';
const X_SHINE = 'M63 41 L91 69 M157 41 L137 61';

const NOPE_LETTERING: Lettering = {
  letters: ['N', 'O', 'P', 'E'],
  k: 1,
  x0: 19,
  step: 46,
  y0: 200,
  tilt: [-5, 3, -3, 5],
};

export const NOPE_GLYPH_LAYERS: readonly ArtLayer[] = [
  { d: X_BARS, transform: 'translate(5 7)', stroke: OUTLINE, strokeOpacity: 0.35, strokeWidth: 44 },
  { d: X_BARS, stroke: OUTLINE, strokeWidth: 44 },
  { d: X_BARS, stroke: NOPE_RED, strokeWidth: 28 },
  { d: X_SHINE, stroke: NOPE_SHINE, strokeWidth: 6 },
  ...letterLayers(NOPE_LETTERING, [
    { dx: 4, dy: 5, stroke: NOPE_DEEP, strokeWidth: 18.5 },
    { dx: 0, dy: 0, stroke: OUTLINE, strokeWidth: 18.5 },
    { dx: 0, dy: 0, stroke: NOPE_WORD, strokeWidth: 10 },
  ]),
];

// ---------------------------------------------------------------------------
// YEAH: the word, with a gradient fill and a red drop shadow.

export const YEAH_WORD_WIDTH = 300;
export const YEAH_WORD_HEIGHT = 124;

const YEAH_LETTERING: Lettering = {
  letters: ['Y', 'E', 'A', 'H'],
  k: 1.4,
  x0: 22.6,
  step: 64.4,
  y0: 22.8,
  tilt: [-6, 4, -3, 7],
};

export const YEAH_WORD_LAYERS: readonly ArtLayer[] = letterLayers(YEAH_LETTERING, [
  { dx: 5, dy: 6, stroke: YEAH_SHADOW, strokeWidth: 18.5 },
  { dx: 0, dy: 0, stroke: OUTLINE, strokeWidth: 18.5 },
  { dx: 0, dy: 0, gradientStroke: true, strokeWidth: 10 },
]);

/**
 * Ends of the YEAH fill gradient (gradientUnits="userSpaceOnUse"). It should
 * run from viewBox y 30 (top of the word) to y 100 (just below it), but
 * react-native-svg, like the SVG spec, resolves user space in the coordinate
 * system of the path that uses the gradient, which here is the letter's
 * scaled and tilted cell. So the ends are converted to cell units, and each
 * letter's gradient follows its own tilt.
 */
export const YEAH_GRADIENT = {
  x1: 0,
  y1: round2((30 - YEAH_LETTERING.y0) / YEAH_LETTERING.k),
  x2: 0,
  y2: round2((100 - YEAH_LETTERING.y0) / YEAH_LETTERING.k),
};

// ---------------------------------------------------------------------------
// Flame tongue, 100 × 160 with a flat base along y = 160. The inner layers
// are the same shapes scaled about the middle of the base.

export const FLAME_TONGUE_WIDTH = 100;
export const FLAME_TONGUE_HEIGHT = 160;

const FLAME_OUTER =
  'M6 160C2 134 8 114 20 100C12 88 10 72 16 58C26 70 34 76 40 86C40 60 48 34 60 6C64 32 82 46 88 72C94 98 100 130 94 160Z';
const FLAME_INNER =
  'M22 160C16 134 26 112 38 96C46 84 48 64 56 44C64 66 78 86 80 112C82 136 80 150 78 160Z';

const fromBase = (sx: number, sy: number) =>
  `translate(50 160) scale(${sx} ${sy}) translate(-50 -160)`;

/** Mirrors a tongue left-to-right inside its viewBox. */
export const FLAME_MIRROR = 'translate(100 0) scale(-1 1)';

export function flameTongueLayers(palette: FlamePalette): ArtLayer[] {
  return [
    { d: FLAME_OUTER, fill: palette[0], stroke: OUTLINE, strokeWidth: 4.5 },
    { d: FLAME_OUTER, transform: fromBase(0.74, 0.72), fill: palette[1] },
    { d: FLAME_INNER, transform: fromBase(0.78, 0.62), fill: palette[2] },
    { d: FLAME_INNER, transform: fromBase(0.42, 0.3), fill: palette[3] },
  ];
}
