// Night clock. SAST is UTC+2 with no DST, so every function here works from
// epoch ms plus a fixed +2 h offset and never reads the device time zone.
// PURE. Owner: A (ENGINE).

import type { HourBand, MomentInfo, NightKey, TimeBucket } from './types';

export const DAY_MS = 86_400_000;
const SAST_MS = 2 * 3600e3;
const ROLLOVER_MS = 5 * 3600e3;

/** 'YYYY-MM-DD' of the night `now` belongs to; rolls over at 05:00 SAST. */
export function nightKeyOf(now: number): NightKey {
  return new Date(now + SAST_MS - ROLLOVER_MS).toISOString().slice(0, 10);
}

function bandOf(hour: number): HourBand {
  if (hour >= 5 && hour < 16) return 'day';
  if (hour >= 16 && hour < 19) return 'sundowner';
  if (hour >= 19 && hour < 22) return 'evening';
  if (hour >= 22 || hour < 2) return 'late';
  return 'afterhours';
}

/** Band, week part, taste bucket and night key for `now`. After midnight counts as the previous night. */
export function momentOf(now: number): MomentInfo {
  const band = bandOf(new Date(now + SAST_MS).getUTCHours());
  // Thu/Fri/Sat nights, by the night key's day, so 01:00 Saturday is still Friday night.
  const weekPart = new Date(now + SAST_MS - ROLLOVER_MS).getUTCDay() >= 4 ? 'weekend' : 'weeknight';
  const part = band === 'evening' ? 'evening' : band === 'late' || band === 'afterhours' ? 'late' : 'early';
  const bucket: TimeBucket = `${part}:${weekPart}`;
  return { band, weekPart, bucket, nightKey: nightKeyOf(now) };
}

/** Epoch ms of the next 05:00 SAST after `now` (when a vibe expires). */
export function nextRolloverAt(now: number): number {
  const shifted = now + SAST_MS - ROLLOVER_MS;
  return Math.floor(shifted / DAY_MS) * DAY_MS + DAY_MS - SAST_MS + ROLLOVER_MS;
}
