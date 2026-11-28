import type { ThemeMode } from '../theme/colors';

// Every pair is >= 4.5:1 (WCAG body text) in both themes; checked with the
// same luminance formula as scripts/check-contrast.js.
interface BubbleColors {
  bg: string;
  text: string;
}

export const BUBBLE_STYLES: Record<string, { name: string; light: BubbleColors; dark: BubbleColors }> = {
  neon: { name: 'Neon', light: { bg: '#5B21B6', text: '#FFFFFF' }, dark: { bg: '#C084FC', text: '#1A0B2E' } },
  gold: { name: 'Gold', light: { bg: '#8A6A00', text: '#FFFFFF' }, dark: { bg: '#E8C547', text: '#1F1800' } },
  sunset: { name: 'Sunset', light: { bg: '#C2410C', text: '#FFFFFF' }, dark: { bg: '#FB923C', text: '#1F0E04' } },
  ocean: { name: 'Ocean', light: { bg: '#0E6E8C', text: '#FFFFFF' }, dark: { bg: '#38BDF8', text: '#04202E' } },
  mono: { name: 'Mono', light: { bg: '#1C1712', text: '#FFFFFF' }, dark: { bg: '#F4EEE4', text: '#14110D' } },
  rose: { name: 'Rose', light: { bg: '#BE185D', text: '#FFFFFF' }, dark: { bg: '#F472B6', text: '#2A0718' } },
};

export const DEFAULT_BUBBLE = 'default';

/** Null means "use the screen's default mine/theirs styling" (also for unknown ids). */
export function bubbleColors(id: string | undefined, mode: ThemeMode): BubbleColors | null {
  const style = id ? BUBBLE_STYLES[id] : undefined;
  return style ? style[mode] : null;
}
