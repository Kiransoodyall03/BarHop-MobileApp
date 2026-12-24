import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { DWELL_MS } from '../utils/visits';
import { weekendNudgeTimes } from '../utils/notifications';
import { updateProfile } from './profileService';

// This phone never sends a push: that needs the other person's token, and whoever
// holds one can fake BarHop alerts. The server sends them (cloud-functions/socialPushes.js).

// The squad chat on screen: its own messages don't need a banner over it.
let openChat: string | null = null;
export function setOpenChat(squadId: string | null): void {
  openChat = squadId;
}

/** Foreground presentation — a match should still surface while swiping. */
Notifications.setNotificationHandler({
  handleNotification: async ({ request }) => {
    const { type, squadId } = request.content.data ?? {};
    const show = !(type === 'squad-chat' && squadId === openChat);
    return { shouldShowBanner: show, shouldShowList: show, shouldPlaySound: false, shouldSetBadge: false };
  },
});

// Android channels: each is its own on/off row in the phone's settings.
const CHANNELS: Record<string, string> = {
  matches: 'Matches',
  chat: 'Squad chat',
  social: 'Friend requests and squad',
  photos: 'Photos and likes',
  camera: 'Camera unlocked',
  weekend: 'Weekend reminder',
  recaps: 'Recaps',
};

async function ensureChannel(id: string): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(id, {
    name: CHANNELS[id],
    importance: Notifications.AndroidImportance.DEFAULT,
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
  });
}

/**
 * Registers for push and persists the token on users/{uid}.
 *
 * Returns null (never throws) whenever push isn't available: simulators, a
 * declined permission prompt, or Expo Go — remote push was removed from Expo
 * Go in SDK 53+, so this is a normal outcome in development, not an error.
 */
export async function registerForPushNotifications(uid: string): Promise<string | null> {
  if (!Device.isDevice) return null;

  try {
    const existing = await Notifications.getPermissionsAsync();
    let status = existing.status;
    if (status !== 'granted') {
      const requested = await Notifications.requestPermissionsAsync();
      status = requested.status;
    }
    if (status !== 'granted') return null;

    // Android requires a channel before anything will display.
    for (const id of Object.keys(CHANNELS)) await ensureChannel(id);

    const projectId =
      Constants.expoConfig?.extra?.eas?.projectId ??
      Constants.easConfig?.projectId;
    if (!projectId) {
      console.warn('[pushService] no EAS projectId — cannot mint a push token');
      return null;
    }

    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
    await updateProfile(uid, { expoPushToken: token });
    return token;
  } catch (error) {
    console.warn('[pushService] push registration failed:', error);
    return null;
  }
}

// ── Recap notifications (Memory Map + Wrapped, slice A) ────────────────────

export const MORNING_AFTER_ID = 'morning-after';
// 'off' when the user turned the morning-after recap off. On the device, so
// the background visit task can read it offline.
export const MORNING_AFTER_OFF_KEY = 'barhop.notify.morningAfter';

// 11:00 SAST (09:00 UTC) on the day after the night that nightKey names.
export function morningAfterAt(nightKey: string): number {
  const [y, m, d] = nightKey.split('-').map(Number);
  return Date.UTC(y, m - 1, d + 1, 9, 0);
}

/**
 * Schedules (or replaces) the one pending morning-after recap. Never throws:
 * a missing permission or a past date just means no notification.
 */
export async function scheduleMorningAfter(nightKey: string, venueNames: string[]): Promise<void> {
  try {
    if ((await AsyncStorage.getItem(MORNING_AFTER_OFF_KEY)) === 'off') return;
    const at = morningAfterAt(nightKey);
    if (at <= Date.now()) return;
    if ((await Notifications.getPermissionsAsync()).status !== 'granted') return;
    await ensureChannel('recaps');
    const where = venueNames.length > 1 ? `${venueNames[0]} and ${venueNames.length - 1} more` : venueNames[0];
    await Notifications.scheduleNotificationAsync({
      identifier: MORNING_AFTER_ID,
      content: {
        title: 'Your night, recapped',
        body: where ? `Last night at ${where}. Tap to see your card.` : 'Tap to see last night\'s card.',
        data: { type: 'night', nightKey },
      },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at, channelId: 'recaps' },
    });
  } catch (error) {
    console.warn('[pushService] morning-after schedule failed:', error);
  }
}

export async function cancelMorningAfter(): Promise<void> {
  await Notifications.cancelScheduledNotificationAsync(MORNING_AFTER_ID).catch(() => undefined);
}

// ── Camera and weekend reminders (on the phone, so they need no server) ────

const CAMERA_READY_ID = 'camera-ready';
const WEEKEND_IDS = ['weekend-1', 'weekend-2'];
const LATE_MS = 30 * 60 * 1000;

/**
 * Tells someone the camera has opened: 15 minutes after a check-in, or at once
 * for a stay noticed automatically. `venueName` is null when it mustn't be
 * shown. A newer visit replaces a pending one. Never throws.
 */
export async function scheduleCameraReady(arrivedAt: number, venueName: string | null): Promise<void> {
  try {
    const at = arrivedAt + DWELL_MS;
    if (Date.now() - at > LATE_MS) return; // Android delivered the location late: they may have left
    if ((await Notifications.getPermissionsAsync()).status !== 'granted') return;
    await ensureChannel('camera');
    await Notifications.scheduleNotificationAsync({
      identifier: CAMERA_READY_ID,
      content: {
        title: 'Your camera is open 📸',
        body: venueName ? `Still at ${venueName}? Add tonight to the map.` : 'Still out? Add tonight to the map.',
        data: { type: 'camera-ready' },
      },
      trigger: at > Date.now()
        ? { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at, channelId: 'camera' }
        : { channelId: 'camera' },
    });
  } catch (error) {
    console.warn('[pushService] camera reminder failed:', error);
  }
}

/** Re-run on every foreground, which pushes both reminders back. Never throws. */
export async function scheduleWeekendNudges(on: boolean): Promise<void> {
  try {
    if (!on) return await cancelAll(WEEKEND_IDS);
    if ((await Notifications.getPermissionsAsync()).status !== 'granted') return;
    await ensureChannel('weekend');
    const texts = [
      { title: "It's Friday. Where to tonight? 🍻", body: 'Swipe through a few bars near you and pick a spot.' },
      { title: 'Plans this weekend?', body: 'Start a squad, swipe together and let BarHop settle it.' },
    ];
    const times = weekendNudgeTimes(Date.now());
    for (const [i, identifier] of WEEKEND_IDS.entries()) {
      await Notifications.scheduleNotificationAsync({
        identifier,
        content: { ...texts[i], data: { type: 'weekend' } },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: times[i], channelId: 'weekend' },
      });
    }
  } catch (error) {
    console.warn('[pushService] weekend reminder failed:', error);
  }
}

async function cancelAll(ids: string[]): Promise<void> {
  await Promise.all(ids.map((id) => Notifications.cancelScheduledNotificationAsync(id).catch(() => undefined)));
}

/** Sign-out: nothing scheduled for this account may reach the next one. */
export const cancelScheduledReminders = () => cancelAll([MORNING_AFTER_ID, CAMERA_READY_ID, ...WEEKEND_IDS]);
