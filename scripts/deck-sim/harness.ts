// deck-sim test plumbing: a tiny check recorder, a seeded PRNG and small
// comparison helpers. No dependencies; Node only.

export interface Failure {
  section: string;
  name: string;
  detail: string;
}

const failures: Failure[] = [];
const notes: string[] = [];
let checks = 0;
let section = '';

export function beginSection(name: string): void {
  section = name;
}

/** Records one assertion. Returns `ok` so callers can branch on it. */
export function check(name: string, ok: boolean, detail = ''): boolean {
  checks += 1;
  if (!ok) failures.push({ section, name, detail });
  return ok;
}

/** Runs `fn`, recording a thrown error as a failure instead of stopping the run. */
export function guard(name: string, fn: () => void): boolean {
  try {
    fn();
    return true;
  } catch (error) {
    check(`${name}: ran without throwing`, false, errorText(error));
    return false;
  }
}

export function note(message: string): void {
  notes.push(`[${section}] ${message}`);
}

export function results(): { checks: number; failures: readonly Failure[]; notes: readonly string[] } {
  return { checks, failures, notes };
}

export function errorText(error: unknown): string {
  if (error instanceof Error) return `${error.message}${error.stack ? `\n      ${error.stack.split('\n').slice(1, 4).join('\n      ')}` : ''}`;
  return String(error);
}

// ── Seeded randomness ───────────────────────────────────────────────────────

export function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export interface Rng {
  (): number;
  int(lo: number, hi: number): number;
  pick<T>(items: readonly T[]): T;
  chance(p: number): boolean;
  shuffle<T>(items: readonly T[]): T[];
}

export function makeRng(seed: number): Rng {
  let state = seed >>> 0;
  const next = (() => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }) as Rng;
  next.int = (lo, hi) => lo + Math.floor(next() * (hi - lo + 1));
  next.pick = (items) => items[Math.floor(next() * items.length)];
  next.chance = (p) => next() < p;
  next.shuffle = (items) => {
    const out = items.slice();
    for (let i = out.length - 1; i > 0; i -= 1) {
      const j = Math.floor(next() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  };
  return next;
}

// ── Time (SAST = UTC+2, no DST; same arithmetic as BRIEF section 0) ─────────

export const DAY_MS = 86_400_000;

/** Epoch ms of a SAST wall-clock time. `month` is 1-based. */
export function sast(year: number, month: number, day: number, hour: number, minute = 0): number {
  return Date.UTC(year, month - 1, day, hour - 2, minute);
}

export function addUtcMonths(ms: number, months: number): number {
  const d = new Date(ms);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.getTime();
}

/** Friday 27 Nov 2026, 21:30 SAST: a weekend night, evening band. */
export const FRIDAY_2130 = sast(2026, 11, 27, 21, 30);

// ── Comparison helpers ──────────────────────────────────────────────────────

/** Key-order-independent structural equality (Dates compared by time). */
export function deepEqual(a: unknown, b: unknown): boolean {
  return stableStringify(a) === stableStringify(b);
}

export function stableStringify(value: unknown): string {
  if (value instanceof Date) return `Date(${value.getTime()})`;
  if (value === undefined) return 'undefined';
  if (typeof value === 'number' && !Number.isFinite(value)) return String(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify((value as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/** Path of the first `undefined` value inside `value`, or null when there is none. */
export function findUndefined(value: unknown, path = '$'): string | null {
  if (value === undefined) return path;
  if (value instanceof Date || value === null || typeof value !== 'object') return null;
  for (const [key, child] of Object.entries(value)) {
    const found = findUndefined(child, `${path}.${key}`);
    if (found) return found;
  }
  return null;
}

/** Path of the first non-finite number inside `value`, or null. */
export function findNonFinite(value: unknown, path = '$'): string | null {
  if (typeof value === 'number') return Number.isFinite(value) ? null : path;
  if (value === null || typeof value !== 'object' || value instanceof Date) return null;
  for (const [key, child] of Object.entries(value)) {
    const found = findNonFinite(child, `${path}.${key}`);
    if (found) return found;
  }
  return null;
}

export function median(values: readonly number[]): number {
  return quantile(values, 0.5);
}

export function quantile(values: readonly number[], q: number): number {
  const sorted = values.slice().sort((a, b) => a - b);
  if (sorted.length === 0) return NaN;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1));
  return sorted[index];
}
