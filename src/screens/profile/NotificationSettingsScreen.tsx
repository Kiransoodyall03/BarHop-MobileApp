// Profile → Notifications: every notification switch in the app.
import React, { useCallback, useEffect, useState } from 'react';
import { AppState, Linking } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { SettingsPage, SettingsRow, SettingsSection, SwitchRow } from '../../components/settings/SettingsRows';
import { useAuth } from '../../context/AuthContext';
import { updateProfile } from '../../services/profileService';
import { MORNING_AFTER_OFF_KEY, cancelMorningAfter, registerForPushNotifications } from '../../services/pushService';
import { useTheme } from '../../theme/ThemeContext';
import type { ConsumerProfile } from '../../types';
import { LIVE } from '../../utils/liveFeatures';

type Kind = keyof NonNullable<ConsumerProfile['notify']> | 'chat' | 'matches';
type Row = { kind: Kind; icon: React.ComponentProps<typeof SwitchRow>['icon']; title: string; subtitle: string };

const ROWS: Row[] = [
  { kind: 'chat', icon: 'chatbubbles-outline', title: 'Squad chat', subtitle: 'New messages from your squad' },
  { kind: 'matches', icon: 'beer-outline', title: 'Matches', subtitle: 'When you and a friend like the same place' },
  { kind: 'friends', icon: 'person-add-outline', title: 'Friend requests', subtitle: 'New requests, and when yours is accepted' },
  { kind: 'squad', icon: 'people-outline', title: 'Squad', subtitle: 'New members, and when you all match on a place' },
  { kind: 'photos', icon: 'heart-outline', title: 'Photos and likes', subtitle: "Friends' first photo of the night, and likes on yours" },
  { kind: 'weekend', icon: 'calendar-outline', title: 'Weekend reminder', subtitle: "A Friday nudge when you haven't opened BarHop in a while" },
];
const WRAPPED_ROWS: Row[] = [
  { kind: 'monthly', icon: 'sparkles-outline', title: 'Monthly Wrapped', subtitle: 'A notification on the 1st' },
  { kind: 'annual', icon: 'sparkles-outline', title: 'Annual Wrapped', subtitle: 'A notification in December' },
];

export default function NotificationSettingsScreen() {
  const { colors } = useTheme();
  const { user, profile } = useAuth();
  const [permission, setPermission] = useState<Notifications.NotificationPermissionsStatus | null>(null);
  const [morningOff, setMorningOff] = useState(false);

  const refresh = useCallback(() => {
    Notifications.getPermissionsAsync().then(setPermission).catch(() => undefined);
  }, []);
  useEffect(() => {
    refresh();
    AsyncStorage.getItem(MORNING_AFTER_OFF_KEY).then((v) => setMorningOff(v === 'off')).catch(() => undefined);
    const sub = AppState.addEventListener('change', (s) => s === 'active' && refresh());
    return () => sub.remove();
  }, [refresh]);

  const off = !!permission && !permission.granted;
  const notify: Partial<Record<Kind, boolean>> = profile?.notify ?? {};

  async function onPhoneSettings() {
    if (off && permission.canAskAgain && user) {
      await registerForPushNotifications(user.uid); // asks, then saves this phone's push token
      refresh();
    } else Linking.openSettings();
  }

  function toggle(kind: Kind) {
    if (!user) return;
    updateProfile(user.uid, { notify: { ...notify, [kind]: notify[kind] === false } }).catch((e) =>
      console.warn('[NotificationSettings] save failed:', e)
    );
  }

  async function toggleMorning() {
    const next = !morningOff;
    setMorningOff(next);
    await AsyncStorage.setItem(MORNING_AFTER_OFF_KEY, next ? 'off' : 'on');
    if (next) await cancelMorningAfter();
  }

  const switchFor = ({ kind, ...row }: Row) => (
    <SwitchRow key={kind} {...row} on={notify[kind] !== false} onPress={() => toggle(kind)} />
  );

  return (
    <SettingsPage>
      <SettingsSection>
        <SettingsRow
          icon={off ? 'notifications-off-outline' : 'notifications-outline'}
          iconColor={off ? colors.accent : undefined}
          title={off ? 'Notifications are off' : 'Phone settings'}
          subtitle={off ? 'Turn them on to hear from friends and your squad' : 'Sounds, banners and camera alerts'}
          onPress={onPhoneSettings}
        />
      </SettingsSection>
      <SettingsSection>{ROWS.map(switchFor)}</SettingsSection>
      <SettingsSection>
        <SwitchRow
          icon="cafe-outline"
          title="Morning-after recap"
          subtitle="A notification around 11:00 after a night out"
          on={!morningOff}
          onPress={toggleMorning}
        />
        {LIVE.wrapped && WRAPPED_ROWS.map(switchFor)}
      </SettingsSection>
    </SettingsPage>
  );
}
