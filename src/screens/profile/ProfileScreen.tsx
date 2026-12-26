import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useBottomTabBarHeight } from '@react-navigation/bottom-tabs';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import Avatar from '../../components/Avatar';
import WrappedProfileSection from '../../components/WrappedProfileSection';
import { SettingsRow, SettingsSection } from '../../components/settings/SettingsRows';
import { useAuth } from '../../context/AuthContext';
import { useConsumerSubscription } from '../../hooks/useConsumerSubscription';
import { useTheme, useThemedStyles } from '../../theme/ThemeContext';
import type { ThemeColors } from '../../theme/colors';
import type { ProfileStackParamList } from '../../navigation/MainTabs';

type Props = NativeStackScreenProps<ProfileStackParamList, 'Profile'>;

export default function ProfileScreen({ navigation }: Props) {
  const insets = useSafeAreaInsets();
  const tabBarHeight = useBottomTabBarHeight();
  const { user, profile } = useAuth();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { isPro, showPro, tier } = useConsumerSubscription();

  const displayName =
    profile?.displayName ||
    [profile?.firstName, profile?.lastName].filter(Boolean).join(' ') ||
    user?.displayName ||
    'BarHop user';
  const email = profile?.email || user?.email || '';
  const initials =
    `${(profile?.firstName || displayName)[0] ?? ''}${(profile?.lastName || '')[0] ?? ''}`
      .toUpperCase() || '🍸';

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={{
        paddingTop: insets.top + 24,
        paddingBottom: tabBarHeight + 24,
      }}
    >
      <View style={styles.identity}>
        {/* The picture itself is the affordance. The only way to set a photo
            used to be the "Edit profile" row further down, which nobody looks
            for — tapping your own avatar is where everyone tries first. */}
        <Pressable
          onPress={() => navigation.navigate('EditProfile')}
          accessibilityRole="button"
          accessibilityLabel="Change profile photo"
          hitSlop={8}
        >
          <Avatar
            photoURL={profile?.photoURL}
            initials={initials}
            seed={user?.uid ?? ''}
            size={96}
          />
          <View style={styles.avatarEditBadge}>
            <Ionicons name="camera" size={16} color={colors.onPrimary} />
          </View>
        </Pressable>
        <Text style={styles.name}>{displayName}</Text>
        {email ? <Text style={styles.email}>{email}</Text> : null}
        {showPro && (
          <View style={[styles.tierBadge, isPro && styles.tierBadgePro]}>
            <Text style={[styles.tierBadgeText, isPro && styles.tierBadgeTextPro]}>
              {tier.toUpperCase()}
            </Text>
          </View>
        )}
      </View>

      <WrappedProfileSection />

      <SettingsSection>
        <SettingsRow
          icon="create-outline"
          title="Edit Profile"
          subtitle="Name, birthday, vibe & preferences"
          onPress={() => navigation.navigate('EditProfile')}
        />
        <SettingsRow
          icon="notifications-outline"
          title="Notifications"
          subtitle="Friend requests, squad, photos & reminders"
          onPress={() => navigation.navigate('NotificationSettings')}
        />
        <SettingsRow
          icon="wine-outline"
          title="Wrapped Settings"
          subtitle="Automatic nights & hidden recaps"
          onPress={() => navigation.navigate('WrappedSettings')}
        />
        <SettingsRow
          icon="settings-outline"
          title="Account Settings"
          subtitle={showPro ? 'Subscription, location, appearance, privacy & log out' : 'Location, appearance, privacy & log out'}
          onPress={() => navigation.navigate('AccountSettings')}
        />
      </SettingsSection>
    </ScrollView>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    avatarEditBadge: {
      position: 'absolute',
      right: -2,
      bottom: -2,
      width: 30,
      height: 30,
      borderRadius: 15,
      backgroundColor: colors.primary,
      borderWidth: 2,
      borderColor: colors.background,
      alignItems: 'center',
      justifyContent: 'center',
    },
    identity: { alignItems: 'center', marginBottom: 32 },
    name: { color: colors.text, fontSize: 24, fontWeight: '800', marginTop: 14 },
    email: { color: colors.textMuted, fontSize: 14, marginTop: 4 },

    tierBadge: {
      marginTop: 10,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surfaceLight,
      paddingHorizontal: 11,
      paddingVertical: 4,
    },
    tierBadgePro: { borderColor: colors.accent, backgroundColor: colors.chipActiveBg },
    tierBadgeText: { color: colors.textMuted, fontSize: 11, fontWeight: '800' },
    tierBadgeTextPro: { color: colors.accent },
  });
