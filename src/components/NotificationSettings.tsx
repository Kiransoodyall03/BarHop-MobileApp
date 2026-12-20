// Profile → notification settings. Takes the Profile screen's own row styles,
// like WrappedProfileSection, which holds the recap switches.
import React, { useCallback, useEffect, useState } from 'react';
import { AppState, Linking, Pressable, Text, View } from 'react-native';
import * as Notifications from 'expo-notifications';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../context/AuthContext';
import { updateProfile } from '../services/profileService';
import { registerForPushNotifications } from '../services/pushService';
import { useTheme } from '../theme/ThemeContext';
import type { ConsumerProfile } from '../types';
import type { WrappedSectionStyles } from './WrappedProfileSection';

type Kind = keyof NonNullable<ConsumerProfile['notify']>;

const ROWS: { kind: Kind; icon: React.ComponentProps<typeof Ionicons>['name']; title: string; subtitle: string }[] = [
  { kind: 'friends', icon: 'person-add-outline', title: 'Friend requests', subtitle: 'New requests, and when yours is accepted' },
  { kind: 'squad', icon: 'people-outline', title: 'Squad', subtitle: 'New members, and when you all match on a place' },
  { kind: 'photos', icon: 'heart-outline', title: 'Photos and likes', subtitle: "Friends' first photo of the night, and likes on yours" },
  { kind: 'weekend', icon: 'calendar-outline', title: 'Weekend reminder', subtitle: "A Friday nudge when you haven't opened BarHop in a while" },
];

export default function NotificationSettings({ styles }: { styles: WrappedSectionStyles }) {
  const { colors } = useTheme();
  const { user, profile } = useAuth();
  const [permission, setPermission] = useState<Notifications.NotificationPermissionsStatus | null>(null);

  const refresh = useCallback(() => {
    Notifications.getPermissionsAsync().then(setPermission).catch(() => undefined);
  }, []);
  useEffect(() => {
    refresh();
    const sub = AppState.addEventListener('change', (s) => s === 'active' && refresh());
    return () => sub.remove();
  }, [refresh]);

  const off = !!permission && !permission.granted;
  const notify = profile?.notify ?? {};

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

  return (
    <View style={styles.section}>
      <Pressable style={styles.row} onPress={onPhoneSettings} accessibilityRole="button">
        <Ionicons name={off ? 'notifications-off-outline' : 'notifications-outline'} size={22} color={off ? colors.accent : colors.primaryText} />
        <View style={styles.rowBody}>
          <Text style={styles.rowTitle}>{off ? 'Notifications are off' : 'Notifications'}</Text>
          <Text style={styles.rowSubtitle}>
            {off ? 'Turn them on to hear from friends and your squad' : 'Chat, matches, camera alerts and sounds are in phone settings'}
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={colors.textFaint} />
      </Pressable>
      {ROWS.map(({ kind, icon, title, subtitle }) => {
        const on = notify[kind] !== false;
        return (
          <React.Fragment key={kind}>
            <View style={styles.divider} />
            <Pressable style={styles.row} onPress={() => toggle(kind)} accessibilityRole="switch" accessibilityState={{ checked: on }} accessibilityLabel={title}>
              <Ionicons name={icon} size={22} color={colors.primaryText} />
              <View style={styles.rowBody}>
                <Text style={styles.rowTitle}>{title}</Text>
                <Text style={styles.rowSubtitle}>{subtitle}</Text>
              </View>
              <View style={[styles.toggle, on && styles.toggleOn]}>
                <View style={[styles.knob, on && styles.knobOn]} />
              </View>
            </Pressable>
          </React.Fragment>
        );
      })}
    </View>
  );
}
