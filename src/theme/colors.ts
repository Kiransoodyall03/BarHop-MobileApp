// BarHop "Sodium Light" theme: sodium-streetlamp amber primary, cobalt accent,
// ink-brown surfaces in dark mode, parchment in light mode.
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
  primary: string;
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
  background: '#FAF6EF', // --color-surface
  surface: '#FFFFFF', // --color-surface-raised
  surfaceLight: '#F1EADF', // --color-surface-overlay
  border: '#E3D9CA', // --color-edge
  borderStrong: '#C4B6A0', // --color-edge-strong
  primary: '#9C5A00', // --color-primary
  primaryHover: '#7F4900',
  onPrimary: '#FFFFFF',
  accent: '#2A52C4', // --color-secondary
  onAccent: '#FFFFFF',
  text: '#1C1712', // --color-content
  textMuted: '#5C5246',
  textFaint: '#6F6457',
  like: '#0A6F8C', // --color-success
  nope: '#B81E48', // --color-danger
  danger: '#B42318',
  // Translucent on purpose: the tab bar and action buttons float over content.
  tabBarBg: 'rgba(255, 255, 255, 0.94)',
  actionButtonBg: 'rgba(255, 255, 255, 0.92)',
  // A tint, not a fill: active chips keep their primary/text labels on top of it.
  chipActiveBg: 'rgba(156, 90, 0, 0.08)',
  // Auth + Paywall wash. The strongest stop is capped so faint, primary and
  // danger text keep 4.5:1 on every stop.
  authGradient: ['#FAF6EF', '#F8F0E2', '#F7EAD5'],
  // Flat on purpose: one amber end to end, so onPrimary labels read the same everywhere.
  buttonGradient: ['#9C5A00', '#9C5A00'],
};

export const darkColors: ThemeColors = {
  background: '#14110D', // --color-surface (dark)
  surface: '#1E1914', // --color-surface-raised
  surfaceLight: '#29221B', // --color-surface-overlay
  border: '#3A3127', // --color-edge
  borderStrong: '#564939', // --color-edge-strong
  primary: '#F2A93B', // --color-primary
  primaryHover: '#F7BC5E',
  // Dark ink, not white: white on this amber is only about 2:1.
  onPrimary: '#1A1206',
  accent: '#86AEFF', // --color-secondary
  onAccent: '#0B1430',
  text: '#F4EEE4', // --color-content
  textMuted: '#BBB09F',
  textFaint: '#958A7A',
  like: '#5EC8E5', // --color-success
  nope: '#FF6B86', // --color-danger
  danger: '#FF7A66',
  // Translucent on purpose: the tab bar and action buttons float over content.
  tabBarBg: 'rgba(15, 13, 10, 0.94)',
  actionButtonBg: 'rgba(36, 30, 23, 0.92)',
  // A tint, not a fill: active chips keep their primary/text labels on top of it.
  chipActiveBg: 'rgba(242, 169, 59, 0.18)',
  // Auth + Paywall wash. The strongest stop is capped so faint, primary and
  // danger text keep 4.5:1 on every stop.
  authGradient: ['#14110D', '#24190C', '#30210C'],
  // Flat on purpose: one amber end to end, so onPrimary labels read the same everywhere.
  buttonGradient: ['#F2A93B', '#F2A93B'],
};

/** Darkest neutral (dark tabBarBg). Scrims over photos and modals use it in BOTH themes. */
const INK = '#0F0D0A';

/** '#RRGGBB' + alpha → 'rgba(r, g, b, a)'. Theme tokens used with this must be 6-digit hex. */
export function withAlpha(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/** Ink-brown scrim at `alpha`, the same in both themes. */
export function inkScrim(alpha: number): string {
  return withAlpha(INK, alpha);
}
