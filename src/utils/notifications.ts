// Pure notification rules: when the weekend reminders fire, and what a tap opens.

const DAY_MS = 24 * 60 * 60 * 1000;
const FRIDAY_5PM_UTC_HOUR = 15; // 17:00 SAST

/**
 * The two Fridays, 17:00 SAST, that remind someone who has stopped opening the
 * app: the first at least 3 days away, the second 3 weeks later. Opening the
 * app moves both, so a regular never sees one, and after the second it stops.
 */
export function weekendNudgeTimes(now: number): [number, number] {
  const earliest = now + 3 * DAY_MS;
  const d = new Date(earliest);
  let at = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + ((5 - d.getUTCDay() + 7) % 7), FRIDAY_5PM_UTC_HOUR);
  if (at < earliest) at += 7 * DAY_MS;
  return [at, at + 21 * DAY_MS];
}

export type NotificationTarget =
  | { screen: 'tab'; tab: 'Discover' | 'Squad' | 'Friends' | 'Itinerary' }
  | { screen: 'chat'; squadId: string }
  | { screen: 'story'; kind: 'photo' | 'night' | 'month' | 'year'; id: string };

/** What tapping a notification opens, or null for one this version doesn't know. */
export function notificationTarget(data: Record<string, unknown> | null | undefined): NotificationTarget | null {
  const text = (key: string) => (typeof data?.[key] === 'string' && data[key] ? (data[key] as string) : null);
  const story = (kind: 'photo' | 'night' | 'month' | 'year', id: string | null): NotificationTarget | null =>
    id ? { screen: 'story', kind, id } : null;
  switch (data?.type) {
    case 'night':
      return story('night', text('nightKey'));
    case 'month':
    case 'year':
      return story(data.type, text('period'));
    case 'photo-likes':
      return story('photo', text('memoryId'));
    case 'squad-chat': {
      const squadId = text('squadId');
      return squadId ? { screen: 'chat', squadId } : null;
    }
    case 'friend-match':
    case 'friend-request':
    case 'friend-accepted':
      return { screen: 'tab', tab: 'Friends' };
    case 'squad-joined':
    case 'squad-match':
      return { screen: 'tab', tab: 'Squad' };
    case 'friend-photo':
    case 'camera-ready':
      return { screen: 'tab', tab: 'Itinerary' };
    case 'weekend':
      return { screen: 'tab', tab: 'Discover' };
    default:
      return null;
  }
}
