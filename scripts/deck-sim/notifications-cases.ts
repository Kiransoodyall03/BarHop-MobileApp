// When the weekend reminders fire, and what each notification opens.
import { notificationTarget, weekendNudgeTimes } from '../../src/utils/notifications';
import { check } from './harness';

export function runNotificationCases(): void {
  const iso = (now: string) => weekendNudgeTimes(Date.parse(now)).map((t) => new Date(t).toISOString().slice(0, 16)).join();
  // 15:00 UTC = 17:00 SAST. 2026-12-18 is a Friday.
  check('weekend: opened on Monday reminds that Friday', iso('2026-12-14T10:00:00Z') === '2026-12-18T15:00,2027-01-08T15:00', iso('2026-12-14T10:00:00Z'));
  check('weekend: opened on Wednesday waits for next week', iso('2026-12-16T10:00:00Z') === '2026-12-25T15:00,2027-01-15T15:00');
  check('weekend: exactly 3 days before still counts', iso('2026-12-15T15:00:00Z').startsWith('2026-12-18T15:00'));
  check('weekend: one minute later does not', iso('2026-12-15T15:01:00Z').startsWith('2026-12-25T15:00'));

  const open = (data?: Record<string, unknown>) => JSON.stringify(notificationTarget(data));
  check('tap: chat opens that squad', open({ type: 'squad-chat', squadId: 's1' }) === '{"screen":"chat","squadId":"s1"}');
  check('tap: likes open the photo', open({ type: 'photo-likes', memoryId: 'm1' }) === '{"screen":"story","kind":"photo","id":"m1"}');
  check('tap: recaps still open their card', open({ type: 'month', period: '2026-11' }) === '{"screen":"story","kind":"month","id":"2026-11"}');
  check('tap: a missing id opens nothing', [{ type: 'squad-chat' }, { type: 'night', nightKey: 7 }].every((d) => open(d) === 'null'));
  check('tap: unknown or absent data opens nothing', open({ type: 'later' }) === 'null' && open() === 'null');
}
