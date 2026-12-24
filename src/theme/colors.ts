// BarHop brand theme (2026-12-01): red-pink #EF1746 leads, with the brand
// oranges, greens, blues and neutrals from the business palette.
// Fills (`primary`: buttons, chips, tints) use the brand pink exactly, with black
// labels (4.9:1). Text and icons use `primaryText`, the nearest shade of a brand
// colour that reaches 4.5:1 (WCAG AA) on every surface and tint it sits on.
// scripts/check-contrast.js mirrors these values and fails on drift.
// DRIFT: the Creator webapp (tailwind.config.js + src/index.css) still uses
// "Neon Sunset". The --color-* notes name the webapp variable each token maps to.

export type ThemeMode = 'light' | 'dark';

export interface ThemeColors {
  // Surfaces (webapp: surface / surface-raised / surface-overlay)
  background: string;
  surface: string;
  surfaceLight: string;
  // Edges (webapp: edge / edge-strong)
  border: string;
  borderStrong: string;
  // Brand (webapp: primary / secondary)
  primary: string; // fills: buttons, chips, active marks. The exact brand pink.
  primaryText: string; // text and icons in the brand colour, tuned to 4.5:1
  primaryHover: string;
  onPrimary: string;
  accent: string;
  onAccent: string;
  // Content
  text: string;
  textMuted: string;
  textFaint: string;
  // Semantic (webapp: success / danger)
  like: string;
  nope: string;
  danger: string;
  // Component-specific
  tabBarBg: string;
  actionButtonBg: string;
  chipActiveBg: string;
  authGradient: [string, string, string];
  buttonGradient: [string, string];
}

export const lightColors: ThemeColors = {
  background: '#FCFCFC', // --color-surface
  surface: '#FFFFFF', // --color-surface-raised
  // #FCFCFC, not #EFEFEF: brand-pink text is under 4.5:1 on #EFEFEF.
  surfaceLight: '#FCFCFC', // --color-surface-overlay
  border: '#D9D9D9', // --color-edge
  borderStrong: '#B5B5B5', // --color-edge-strong
  primary: '#EF1746', // --color-primary (fills)
  primaryText: '#DB1540', // tuned by scripts/check-contrast.js
  primaryHover: '#E51643',
  // Black, not white: white on the brand pink is 4.3:1, black is 4.9:1.
  onPrimary: '#000000',
  accent: '#3564BC', // --color-secondary
  onAccent: '#FFFFFF',
  text: '#262626', // --color-content
  textMuted: '#4A4A4A',
  textFaint: '#616161',
  like: '#177B32', // --color-success: brand green #1D9D3F, darkened for text
  nope: '#C4324C', // --color-danger: brand #E73B5A, darkened for text
  danger: '#AD510B', // brand orange #F37110, darkened for text
  // Translucent on purpose: the tab bar and action buttons float over content.
  tabBarBg: 'rgba(255, 255, 255, 0.97)',
  actionButtonBg: 'rgba(255, 255, 255, 0.92)',
  // A tint, not a fill: active chips keep their primary/text labels on top of it.
  chipActiveBg: 'rgba(239, 23, 70, 0.05)',
  // Auth + Paywall wash. The strongest stop is capped so faint, primary and
  // danger text keep 4.5:1 on every stop.
  authGradient: ['#FCFCFC', '#FEF9FA', '#FEF5F7'],
  // Flat on purpose: one brand pink end to end, so onPrimary labels read the same everywhere.
  buttonGradient: ['#EF1746', '#EF1746'],
};

export const darkColors: ThemeColors = {
  background: '#000000', // --color-surface (dark)
  surface: '#262626', // --color-surface-raised
  // #262626, not #313131: the brand pink and blue are under 4.5:1 on #313131.
  surfaceLight: '#262626', // --color-surface-overlay
  border: '#3D3D3D', // --color-edge
  borderStrong: '#555555', // --color-edge-strong
  primary: '#EF1746', // --color-primary (fills)
  primaryText: '#FF5191', // tuned by scripts/check-contrast.js
  primaryHover: '#FF4388',
  onPrimary: '#000000',
  accent: '#3697BC', // --color-secondary
  onAccent: '#000000',
  text: '#FFFFFF', // --color-content
  textMuted: '#B5B5B5',
  textFaint: '#A3A3A3',
  like: '#2EB73E', // --color-success
  nope: '#FF4388', // --color-danger
  danger: '#F37110',
  // Translucent on purpose: the tab bar and action buttons float over content.
  tabBarBg: 'rgba(0, 0, 0, 0.94)',
  actionButtonBg: 'rgba(38, 38, 38, 0.92)',
  // A tint, not a fill: active chips keep their primary/text labels on top of it.
  chipActiveBg: 'rgba(239, 23, 70, 0.14)',
  // Auth + Paywall wash. The strongest stop is capped so faint, primary and
  // danger text keep 4.5:1 on every stop.
  authGradient: ['#000000', '#12050A', '#1C0810'],
  // Flat on purpose: one brand pink end to end, so onPrimary labels read the same everywhere.
  buttonGradient: ['#EF1746', '#EF1746'],
};

/** Brand orange to brand pink: "lit tonight" on the memory map, in both themes. Black labels on it. */
export const LIT_GRADIENT = ['#F37110', '#EF1746'] as const;

/** Darkest neutral (dark background). Scrims over photos and modals use it in BOTH themes. */
const INK = '#000000';

/** '#RRGGBB' + alpha → 'rgba(r, g, b, a)'. Theme tokens used with this must be 6-digit hex. */
export function withAlpha(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/** Black scrim at `alpha`, the same in both themes. */
export function inkScrim(alpha: number): string {
  return withAlpha(INK, alpha);
}
