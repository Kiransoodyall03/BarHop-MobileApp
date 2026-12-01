#!/usr/bin/env node
/**
 * check-contrast.js — WCAG 2.x contrast check for the BarHop brand palette.
 *
 * Pure Node, no dependencies. The tables below are the source of truth for
 * this check; the script also parses the app's own copies (the tokens and the
 * scrim INK in src/theme/colors.ts, AVATAR_COLORS in src/utils/avatarColor.ts)
 * and fails if they drift from these tables, so the two can't silently diverge.
 *
 * Translucent tokens (chip tint, tab bar, action buttons, scrims) are
 * composited over what they actually sit on before measuring.
 *
 *   node scripts/check-contrast.js           # every pair; exit 1 on any failure
 *   node scripts/check-contrast.js --fails   # failures only
 */
const fs = require('fs');
const path = require('path');

const hex = (h) => {
  let s = h.replace('#', '');
  if (s.length === 3) s = [...s].map((c) => c + c).join('');
  return [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16));
};
const parse = (c) => {
  if (c.startsWith('#')) return { rgb: hex(c), a: 1 };
  const p = c.match(/\(([^)]+)\)/)[1].split(',').map(Number);
  return { rgb: p.slice(0, 3), a: p.length > 3 ? p[3] : 1 };
};
const toHex = (rgb) =>
  '#' + rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase();
// Composite a (possibly translucent) colour over an OPAQUE one, per sRGB channel.
const over = (top, bottom) => {
  const t = parse(top);
  const b = parse(bottom);
  if (b.a !== 1) throw new Error(`bottom must be opaque: ${bottom}`);
  return toHex(t.rgb.map((v, i) => v * t.a + b.rgb[i] * (1 - t.a)));
};
// stack(a, b, c) = a over (b over c)
const stack = (...layers) => layers.reduceRight((acc, top) => over(top, acc));
const withAlpha = (h, a) => `rgba(${hex(h).join(', ')}, ${a})`;
const INK = '#000000'; // colors.ts INK, behind inkScrim()
const inkScrim = (a) => withAlpha(INK, a);
const luminance = (c) => {
  const [r, g, b] = parse(c).rgb.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const dark = {
  background: '#000000', surface: '#262626', surfaceLight: '#262626',
  border: '#3D3D3D', borderStrong: '#555555',
  primary: '#EF1746', primaryText: '#FF5191', primaryHover: '#FF4388', onPrimary: '#000000',
  accent: '#3697BC', onAccent: '#000000',
  text: '#FFFFFF', textMuted: '#B5B5B5', textFaint: '#A3A3A3',
  like: '#2EB73E', nope: '#FF4388', danger: '#F37110',
  tabBarBg: 'rgba(0, 0, 0, 0.94)', actionButtonBg: 'rgba(38, 38, 38, 0.92)',
  chipActiveBg: 'rgba(239, 23, 70, 0.14)',
  authGradient: ['#000000', '#12050A', '#1C0810'],
  buttonGradient: ['#EF1746', '#EF1746'],
};
const light = {
  background: '#FCFCFC', surface: '#FFFFFF', surfaceLight: '#FCFCFC',
  border: '#D9D9D9', borderStrong: '#B5B5B5',
  primary: '#EF1746', primaryText: '#DB1540', primaryHover: '#E51643', onPrimary: '#000000',
  accent: '#3564BC', onAccent: '#FFFFFF',
  text: '#262626', textMuted: '#4A4A4A', textFaint: '#616161',
  like: '#177B32', nope: '#C4324C', danger: '#AD510B',
  tabBarBg: 'rgba(255, 255, 255, 0.97)', actionButtonBg: 'rgba(255, 255, 255, 0.92)',
  chipActiveBg: 'rgba(239, 23, 70, 0.05)',
  authGradient: ['#FCFCFC', '#FEF9FA', '#FEF5F7'],
  buttonGradient: ['#EF1746', '#EF1746'],
};
const AVATAR_COLORS = ['#E51643', '#3564BC', '#198636', '#BC580C', '#D63753', '#4A4A4A'];
const TEXT = 4.5; // body text
const UI = 3; // large text (>=24px, or >=18.66px bold), icons, control states

function pairs(T) {
  const out = [];
  const add = (label, fg, bg, min = TEXT) => out.push({ label, fg, bg, min });
  const solids = ['background', 'surface', 'surfaceLight'];
  const chip = (s) => stack(T.chipActiveBg, T[s]);
  // 1. Solid tokens.
  for (const s of solids) {
    for (const t of ['text', 'textMuted', 'textFaint', 'primaryText', 'accent', 'like', 'nope', 'danger']) {
      add(`${t} on ${s}`, T[t], T[s]);
    }
  }
  T.buttonGradient.forEach((g, i) => add(`onPrimary on buttonGradient[${i}]`, T.onPrimary, g));
  add('onPrimary on primary (button labels on the exact brand fill)', T.onPrimary, T.primary);
  add('onAccent on accent', T.onAccent, T.accent);
  // 2. chipActiveBg is a TINT: composite it over what it actually sits on.
  for (const s of solids) add(`text on chip>${s}`, T.text, chip(s));
  add('textMuted on chip>background (SquadSwitcher active row)', T.textMuted, chip('background'));
  add('primaryText on chip>background (VenueFilters host banner)', T.primaryText, chip('background'));
  add('primaryText on chip>surface (Squad / SquadLobbyDemo host badge)', T.primaryText, chip('surface'));
  add('primaryText on surface (SquadSwitcher host badge, bg -> surface)', T.primaryText, T.surface);
  add('accent on chip>background (Profile Pro tier badge)', T.accent, chip('background'));
  T.authGradient.forEach((g, i) =>
    add(`text on chip>authGradient[${i}] (Paywall active toggle)`, T.text, stack(T.chipActiveBg, g))
  );
  add('like knob on chip>surface (switch on)', T.like, chip('surface'), UI);
  add('textFaint knob on surfaceLight (switch off)', T.textFaint, T.surfaceLight, UI);
  // 3. Translucent bars: over the page AND worst-case black/white content.
  for (const [n, under] of [['background', T.background], ['black', '#000000'], ['white', '#FFFFFF']]) {
    for (const t of ['text', 'textFaint', 'primaryText']) {
      add(`${t} on tabBarBg>${n}`, T[t], stack(T.tabBarBg, under));
    }
    for (const t of ['like', 'nope', 'accent']) {
      add(`${t} glyph on actionButtonBg>${n}`, T[t], stack(T.actionButtonBg, under), UI);
    }
  }
  // 4. Auth + Paywall text on gradient stops (stops are the extremes).
  T.authGradient.forEach((g, i) => {
    for (const t of ['text', 'textMuted', 'textFaint', 'primaryText', 'danger']) {
      add(`${t} on authGradient[${i}]`, T[t], g);
    }
  });
  // 5. Theme-aware tints that replace hard-coded literals.
  add('like on like@0.10>background (VenueDetails status)', T.like, stack(withAlpha(T.like, 0.1), T.background));
  add('nope on nope@0.10>background (VenueDetails status)', T.nope, stack(withAlpha(T.nope, 0.1), T.background));
  add('danger on danger@0.10>background (AboutYou underage)', T.danger, stack(withAlpha(T.danger, 0.1), T.background));
  add('textMuted on danger@0.10>background', T.textMuted, stack(withAlpha(T.danger, 0.1), T.background));
  // 6. Always-dark chrome (identical in both themes).
  add('MatchModal title (dark.primaryText) on inkScrim(0.88)>background', dark.primaryText, stack(inkScrim(0.88), T.background), UI);
  add('white on inkScrim(0.72)>white photo (Vibe / Sponsored)', '#FFFFFF', stack(inkScrim(0.72), '#FFFFFF'));
  // Reason chip (VenueCard): white 12pt bold text and a 12px dark.primary icon
  // on inkScrim(0.72). Worst cases: a white photo, and a card with no photo.
  for (const [n, under] of [['white photo', '#FFFFFF'], ['surfaceLight (card with no photo)', T.surfaceLight]]) {
    add(`reason chip text (white) on inkScrim(0.72)>${n}`, '#FFFFFF', stack(inkScrim(0.72), under));
    add(`reason chip icon (dark.primaryText) on inkScrim(0.72)>${n}`, dark.primaryText, stack(inkScrim(0.72), under), UI);
  }
  // LIKE / NOPE stamps (SwipeDeck): dark.like / dark.nope on their own
  // inkScrim(0.8) backing; 34px bold, so large text. Worst cases: a white
  // photo, and the surfaceLight face of a venue card that has no photo.
  for (const [name, c] of [['LIKE', dark.like], ['NOPE', dark.nope]]) {
    add(`${name} stamp on inkScrim(0.8)>white photo`, c, stack(inkScrim(0.8), '#FFFFFF'), UI);
    add(`${name} stamp on inkScrim(0.8)>surfaceLight (card with no photo)`, c, stack(inkScrim(0.8), T.surfaceLight), UI);
  }
  add('MatchDemo heart (background ink) on like', T.background, T.like, UI);
  return out;
}

// --- Drift guard: the app's values must equal the tables above. -------------
const readApp = (...parts) => fs.readFileSync(path.join(__dirname, '..', ...parts), 'utf8');
function readAppTokens() {
  const src = readApp('src', 'theme', 'colors.ts');
  const block = (name) => {
    const start = src.indexOf(`export const ${name}`);
    if (start < 0) throw new Error(`${name} not found in colors.ts`);
    const open = src.indexOf('{', start);
    const close = src.indexOf('\n};', open);
    return src.slice(open + 1, close);
  };
  const tokens = (body) => {
    const out = {};
    for (const m of body.matchAll(/^\s*(\w+):\s*'([^']+)'/gm)) out[m[1]] = m[2];
    for (const m of body.matchAll(/^\s*(\w+):\s*\[([^\]]+)\]/gm)) {
      out[m[1]] = [...m[2].matchAll(/'([^']+)'/g)].map((x) => x[1]);
    }
    return out;
  };
  return { dark: tokens(block('darkColors')), light: tokens(block('lightColors')) };
}
// A pattern that matches nothing throws, so a reshaped file fails as DRIFT
// instead of skipping its check.
function readAppInk() {
  const m = readApp('src', 'theme', 'colors.ts').match(/const INK\s*=\s*'([^']+)'/);
  if (!m) throw new Error('const INK not found');
  return m[1];
}
function readAppAvatars() {
  const m = readApp('src', 'utils', 'avatarColor.ts').match(/AVATAR_COLORS\s*=\s*\[([^\]]+)\]/);
  if (!m) throw new Error('AVATAR_COLORS not found');
  return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
}
const norm = (v) => (Array.isArray(v) ? v.map(norm).join(' | ') : String(v).replace(/\s+/g, '').toUpperCase());

const onlyFails = process.argv.includes('--fails');
let failures = 0;
const drift = (scope, key, file, actual, expected) => {
  if (norm(actual) === norm(expected)) return;
  failures += 1;
  console.log(`DRIFT  ${scope.padEnd(6)} ${key}: ${file} has ${JSON.stringify(actual)}, check expects ${JSON.stringify(expected)}`);
};

try {
  const app = readAppTokens();
  for (const [scope, T] of [['dark', dark], ['light', light]]) {
    for (const key of Object.keys(T)) drift(scope, key, 'colors.ts', app[scope][key], T[key]);
  }
  drift('scrim', 'INK', 'colors.ts', readAppInk(), INK);
} catch (error) {
  failures += 1;
  console.log(`DRIFT  could not read src/theme/colors.ts: ${error.message}`);
}
try {
  drift('avatar', 'AVATAR_COLORS', 'avatarColor.ts', readAppAvatars(), AVATAR_COLORS);
} catch (error) {
  failures += 1;
  console.log(`DRIFT  could not read src/utils/avatarColor.ts: ${error.message}`);
}

function report(scope, label, fg, bg, min) {
  const r = ratio(fg, bg);
  const ok = r >= min;
  if (!ok) failures += 1;
  if (!ok || !onlyFails) {
    console.log(`${ok ? '  ok' : 'FAIL'}  ${scope.padEnd(6)} ${r.toFixed(2).padStart(5)} >= ${min}  ${label}  [${fg} on ${bg}]`);
  }
}
for (const [scope, T] of [['dark', dark], ['light', light]]) {
  for (const p of pairs(T)) report(scope, p.label, p.fg, p.bg, p.min);
}
for (const c of AVATAR_COLORS) report('avatar', 'white initials', '#FFFFFF', c, TEXT);

// Share-card colourways, read straight from ShareCard.tsx: headline and sub text
// on the slide, and the venue-tile initial (bg on ink, the same pair swapped).
try {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'ShareCard.tsx'), 'utf8');
  const ways = [...src.matchAll(/cw\('(#[0-9A-Fa-f]{6})', '(#[0-9A-Fa-f]{6})', '(#[0-9A-Fa-f]{6})'/g)];
  if (ways.length === 0) throw new Error('no cw(...) colourways found');
  for (const [, bg, ink, muted] of ways) {
    report('card', 'slide text', ink, bg, TEXT);
    report('card', 'slide sub text', muted, bg, TEXT);
  }
} catch (error) {
  failures += 1;
  console.log(`DRIFT  could not read CARD_THEMES in ShareCard.tsx: ${error.message}`);
}

console.log(failures ? `\n${failures} problem(s) found.` : '\nAll pairs pass.');
process.exitCode = failures ? 1 : 0;
