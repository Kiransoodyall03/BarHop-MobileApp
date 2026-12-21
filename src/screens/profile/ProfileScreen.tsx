import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useBottomTabBarHeight } from '@react-navigation/bottom-tabs';
import { useNavigation } from '@react-navigation/native';
import type {
  NativeStackNavigationProp,
  NativeStackScreenProps,
} from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import Avatar from '../../components/Avatar';
import { useAuth } from '../../context/AuthContext';
import { useSquad } from '../../context/SquadContext';
import { usePreferences } from '../../context/PreferencesContext';
import { deleteMyAccount, signOutUser } from '../../services/authService';
import { captureLocation } from '../../services/profileService';
import { useLiveLocationTracking } from '../../hooks/useLiveLocationTracking';
import { useIsFocused } from '@react-navigation/native';
import { removeSampleVenues, seedSampleVenues } from '../../dev/sampleVenues';
import { useConsumerSubscription } from '../../hooks/useConsumerSubscription';
import RedeemCodeModal from '../../components/RedeemCodeModal';
import TermsSheet from '../../components/TermsSheet';
import NotificationSettings from '../../components/NotificationSettings';
import WrappedProfileSection from '../../components/WrappedProfileSection';
import ProUpsellModal from '../../components/ProUpsellModal';
import { tasteStore, useTaste } from '../../services/tasteStore';
import { resetGate } from '../../deck/records';
import type { ResetGateResult } from '../../deck/types';
import { PRIVACY_URL, STORE_NAME, SUBSCRIPTIONS_URL } from '../../utils/links';
import { toDate } from '../../utils/timestamps';
import { useTheme, useThemedStyles, type ThemePreference } from '../../theme/ThemeContext';
import type { ThemeColors } from '../../theme/colors';
import type { ProfileStackParamList } from '../../navigation/MainTabs';
import type { RootStackParamList } from '../../navigation/AppNavigator';

type Props = NativeStackScreenProps<ProfileStackParamList, 'Profile'>;

const THEME_OPTIONS: { value: ThemePreference; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];


export default function ProfileScreen({ navigation }: Props) {
  const insets = useSafeAreaInsets();
  const tabBarHeight = useBottomTabBarHeight();
  const { user, profile } = useAuth();
  const { squadId, isInSquad } = useSquad();
  const { colors, preference, setPreference } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { hideSwipeAnimations, hideSwipeAnimationsChoice, setHideSwipeAnimations } =
    usePreferences();
  const swipeAnimationsSubtitle =
    (hideSwipeAnimations ? 'NOPE and YEAH effects are off' : 'Shows NOPE and YEAH as you swipe') +
    (hideSwipeAnimationsChoice === null ? ' · Matches your device setting' : '');
  const [locating, setLocating] = useState(false);
  const [redeemVisible, setRedeemVisible] = useState(false);
  const [termsOpen, setTermsOpen] = useState(false);
  const { isPro, tier } = useConsumerSubscription();
  const isFocused = useIsFocused();
  // The Paywall lives on the ROOT stack (reachable from every tab), so it needs
  // root typing rather than this screen's ProfileStack `navigation` prop.
  const rootNavigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [seeding, setSeeding] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const tasteDoc = useTaste().doc;
  // Kept apart from visibility so the message doesn't blank while the modal fades out.
  const [tasteUpsell, setTasteUpsell] = useState({ visible: false, message: '' });
  // Free users: once every 60 days. Pro: always. Turning learning back on uses it too.
  const gate = tasteDoc ? resetGate(isPro, tasteDoc.resetAt, Date.now()) : null;
  const nextFreeDate = gate?.nextFreeAt != null ? new Date(gate.nextFreeAt).toLocaleDateString() : '';
  const resetSubtitle = isPro
    ? 'Start fresh any time'
    : gate?.allowed
      ? 'Once every 60 days'
      : `Next free reset ${nextFreeDate}`;

  const displayName =
    profile?.displayName ||
    [profile?.firstName, profile?.lastName].filter(Boolean).join(' ') ||
    user?.displayName ||
    'BarHop user';
  const email = profile?.email || user?.email || '';
  const initials =
    `${(profile?.firstName || displayName)[0] ?? ''}${(profile?.lastName || '')[0] ?? ''}`
      .toUpperCase() || '🍸';

  const locationGranted = profile?.locationPermission === 'granted';
  const locationUpdated = toDate(profile?.location?.updatedAt);
  const locationStatus = locationGranted
    ? `Enabled${locationUpdated ? ` · updated ${locationUpdated.toLocaleDateString()}` : ''}`
    : profile?.locationPermission === 'denied'
      ? 'Off — permission denied'
      : 'Off';

  useLiveLocationTracking({
    uid: user?.uid ?? null,
    squadId: isInSquad ? squadId : null,
    enabled: isFocused && locationGranted && !deleting,
  });

  async function handleLocationPress() {
    if (!user || locating) return;
    setLocating(true);
    try {
      const result = await captureLocation(user.uid);
      if (result.status === 'denied') {
        if (result.canAskAgain === false) {
          Alert.alert(
            'Location is off for BarHop',
            'Enable it in your device Settings to see venues near you.',
            [
              { text: 'Not now', style: 'cancel' },
              { text: 'Open Settings', onPress: () => Linking.openSettings() },
            ]
          );
        }
      }
    } catch (error) {
      console.warn('[ProfileScreen] location update failed:', error);
    } finally {
      setLocating(false);
    }
  }

  function handleSignOut() {
    Alert.alert('Log out?', 'You can sign back in anytime.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Log Out', style: 'destructive', onPress: () => signOutUser() },
    ]);
  }

  function handleDeleteAccount() {
    Alert.alert(
      'Delete your account?',
      `This permanently deletes your profile, photos, visits, Wrapped recaps, friends and swipes. It cannot be undone.\n\nIf you pay for Pro, cancel it in ${STORE_NAME} first: deleting your account does not stop the subscription.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            setDeleting(true);
            deleteMyAccount().catch((e: Error) => {
              setDeleting(false);
              Alert.alert('Account not deleted', e.message);
            });
          },
        },
      ]
    );
  }

  function showTasteUpsell(message: string) {
    setTasteUpsell({ visible: true, message });
  }

  function runGated(action: () => ResetGateResult) {
    try {
      const result = action();
      if (!result.allowed && result.nextFreeAt != null) {
        showTasteUpsell(
          `Your next free reset is on ${new Date(result.nextFreeAt).toLocaleDateString()}.`
        );
      }
    } catch (error) {
      console.warn('[ProfileScreen] taste action failed:', error);
      Alert.alert('Something went wrong', 'Please try again.');
    }
  }

  function handleResetTaste() {
    if (!gate) return;
    if (!gate.allowed) {
      showTasteUpsell(`Your next free reset is on ${nextFreeDate}.`);
      return;
    }
    Alert.alert(
      'Reset your taste?',
      "Your deck forgets what it has learned and starts fresh. Your swipe history stays so cards don't repeat." +
        (isPro ? '' : ' Free resets are once every 60 days.'),
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Reset', style: 'destructive', onPress: () => runGated(() => tasteStore.reset(isPro)) },
      ]
    );
  }

  function handleDeleteTaste() {
    Alert.alert(
      'Delete your taste data?',
      "This wipes what BarHop has learned from your swipes, on this phone and in your account, and pauses learning. Your swipe history stays so cards don't repeat.",
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () =>
            tasteStore.deleteAll().catch((error) => {
              console.warn('[ProfileScreen] taste delete failed:', error);
              Alert.alert('Could not delete', 'Check your connection and try again.');
            }),
        },
      ]
    );
  }

  function handleEnableLearning() {
    if (!gate) return;
    if (!gate.allowed) {
      showTasteUpsell(
        `Turning learning back on uses your free reset. Your next one is on ${nextFreeDate}.`
      );
      return;
    }
    Alert.alert(
      'Turn learning back on?',
      'BarHop starts learning from your swipes again, from a fresh start.' +
        (isPro ? '' : ' This uses your free reset for the next 60 days.'),
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Turn on', onPress: () => runGated(() => tasteStore.enableLearning(isPro)) },
      ]
    );
  }

  function handleStopLgbtqSync() {
    Alert.alert(
      'Stop syncing LGBTQ+ signal?',
      'It is removed from your account and kept only on this phone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Stop syncing',
          style: 'destructive',
          onPress: () =>
            tasteStore.stopLgbtqSync().catch((error) => {
              console.warn('[ProfileScreen] LGBTQ+ sync stop failed:', error);
              Alert.alert('Could not update', 'Check your connection and try again.');
            }),
        },
      ]
    );
  }

  async function handleSeedSamples() {
    if (!user || seeding) return;
    setSeeding(true);
    try {
      const count = await seedSampleVenues(user.uid);
      Alert.alert(
        'Sample venues added',
        `Seeded ${count} venues into Firestore. Open Discover and hit Refresh (or reload the app) to deal them into the deck.`
      );
    } catch (error) {
      console.warn('[ProfileScreen] seeding failed:', error);
      Alert.alert('Seeding failed', 'Check your connection and Firestore rules, then try again.');
    } finally {
      setSeeding(false);
    }
  }

  function handleRemoveSamples() {
    if (!user || seeding) return;
    Alert.alert('Remove sample venues?', 'Deletes all sample venues this account created.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          setSeeding(true);
          try {
            const count = await removeSampleVenues(user.uid);
            Alert.alert(
              'Done',
              count > 0 ? `Removed ${count} sample venues.` : 'No sample venues found.'
            );
          } catch (error) {
            console.warn('[ProfileScreen] sample removal failed:', error);
            Alert.alert('Removal failed', 'Check your connection and try again.');
          } finally {
            setSeeding(false);
          }
        },
      },
    ]);
  }

  return (
    <>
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
        <View style={[styles.tierBadge, isPro && styles.tierBadgePro]}>
          <Text style={[styles.tierBadgeText, isPro && styles.tierBadgeTextPro]}>
            {tier.toUpperCase()}
          </Text>
        </View>
      </View>

      <WrappedProfileSection styles={styles} />
      <NotificationSettings styles={styles} />

      {/* Subscription — top of the list so it's the first thing a free user
          sees. Pro users get a manage path instead (both stores require it). */}
      <View style={styles.section}>
        <Pressable
          style={styles.row}
          onPress={() =>
            isPro
              ? Linking.openURL(SUBSCRIPTIONS_URL)
              : rootNavigation.navigate('Paywall', { source: 'profile' })
          }
        >
          <Ionicons
            name={isPro ? 'settings-outline' : 'sparkles'}
            size={22}
            color={isPro ? colors.primaryText : colors.accent}
          />
          <View style={styles.rowBody}>
            <Text style={styles.rowTitle}>
              {isPro ? 'Manage subscription' : 'Upgrade to Pro'}
            </Text>
            <Text style={styles.rowSubtitle}>
              {isPro
                ? `Change or cancel your plan in ${STORE_NAME}`
                : 'No ads, unlimited swipes, bigger squads'}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.textFaint} />
        </Pressable>

        {/* Apple bans unlocking features with our own codes. */}
        {Platform.OS !== 'ios' && (
          <>
            <View style={styles.divider} />

            <Pressable style={styles.row} onPress={() => setRedeemVisible(true)}>
              <Ionicons name="ticket-outline" size={22} color={colors.primaryText} />
              <View style={styles.rowBody}>
                <Text style={styles.rowTitle}>Redeem a code</Text>
                <Text style={styles.rowSubtitle}>Unlock Pro with a voucher</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.textFaint} />
            </Pressable>
          </>
        )}
      </View>

      <View style={styles.section}>
        <Pressable style={styles.row} onPress={() => navigation.navigate('EditProfile')}>
          <Ionicons name="create-outline" size={22} color={colors.primaryText} />
          <View style={styles.rowBody}>
            <Text style={styles.rowTitle}>Edit Profile</Text>
            <Text style={styles.rowSubtitle}>Name, birthday, vibe & preferences</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.textFaint} />
        </Pressable>

        <View style={styles.divider} />

        <Pressable style={styles.row} onPress={handleLocationPress}>
          <Ionicons
            name={locationGranted ? 'location' : 'location-outline'}
            size={22}
            color={locationGranted ? colors.like : colors.primaryText}
          />
          <View style={styles.rowBody}>
            <Text style={styles.rowTitle}>Location</Text>
            <Text style={styles.rowSubtitle}>{locationStatus}</Text>
          </View>
          {locating ? (
            <ActivityIndicator size="small" color={colors.primaryText} />
          ) : (
            <Text style={styles.rowAction}>{locationGranted ? 'Update' : 'Enable'}</Text>
          )}
        </Pressable>

        <View style={styles.divider} />

        {/* Appearance: System / Light / Dark, persisted across launches. */}
        <View style={styles.row}>
          <Ionicons name="moon-outline" size={22} color={colors.primaryText} />
          <View style={styles.rowBody}>
            <Text style={styles.rowTitle}>Appearance</Text>
            <View style={styles.themeOptions}>
              {THEME_OPTIONS.map((option) => {
                const active = preference === option.value;
                return (
                  <Pressable
                    key={option.value}
                    onPress={() => setPreference(option.value)}
                    style={[styles.themePill, active && styles.themePillActive]}
                  >
                    <Text style={[styles.themePillText, active && styles.themePillTextActive]}>
                      {option.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        </View>

        <View style={styles.divider} />

        {/* Device-local. Follows the OS Reduce Motion setting until changed here. */}
        <Pressable
          style={styles.row}
          onPress={() => setHideSwipeAnimations(!hideSwipeAnimations)}
          accessibilityRole="switch"
          accessibilityState={{ checked: hideSwipeAnimations }}
          accessibilityLabel="Hide swipe animations"
          accessibilityHint={swipeAnimationsSubtitle}
        >
          <Ionicons name="sparkles-outline" size={22} color={colors.primaryText} />
          <View style={styles.rowBody}>
            <Text style={styles.rowTitle}>Hide swipe animations</Text>
            <Text style={styles.rowSubtitle}>{swipeAnimationsSubtitle}</Text>
          </View>
          <View style={[styles.toggle, hideSwipeAnimations && styles.toggleOn]}>
            <View style={[styles.knob, hideSwipeAnimations && styles.knobOn]} />
          </View>
        </Pressable>

        <View style={styles.divider} />

        <Pressable style={styles.row} onPress={() => rootNavigation.navigate('TutorialReplay')}>
          <Ionicons name="play-circle-outline" size={22} color={colors.primaryText} />
          <View style={styles.rowBody}>
            <Text style={styles.rowTitle}>Replay tutorial</Text>
            <Text style={styles.rowSubtitle}>The quick tour of how BarHop works</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.textFaint} />
        </Pressable>
      </View>

      {/* What the deck has learned from your swipes (plan 1e). Hidden until
          the taste store has loaded, since the reset gate needs its resetAt. */}
      {tasteDoc && (
        <View style={styles.section}>
          {tasteDoc.learning ? (
            <>
              <Pressable style={styles.row} onPress={handleResetTaste} accessibilityRole="button">
                <Ionicons name="refresh-outline" size={22} color={colors.primaryText} />
                <View style={styles.rowBody}>
                  <Text style={styles.rowTitle}>Reset my taste</Text>
                  <Text style={styles.rowSubtitle}>{resetSubtitle}</Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.textFaint} />
              </Pressable>

              <View style={styles.divider} />

              <Pressable style={styles.row} onPress={handleDeleteTaste} accessibilityRole="button">
                <Ionicons name="trash-outline" size={22} color={colors.nope} />
                <View style={styles.rowBody}>
                  <Text style={styles.rowTitle}>Delete my taste data</Text>
                  <Text style={styles.rowSubtitle}>Wipes what BarHop learned and pauses learning</Text>
                </View>
              </Pressable>
            </>
          ) : (
            <Pressable style={styles.row} onPress={handleEnableLearning} accessibilityRole="button">
              <Ionicons name="bulb-outline" size={22} color={colors.primaryText} />
              <View style={styles.rowBody}>
                <Text style={styles.rowTitle}>Turn learning back on</Text>
                <Text style={styles.rowSubtitle}>{resetSubtitle}</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.textFaint} />
            </Pressable>
          )}

          {tasteDoc.lgbtq?.consent === 'granted' && (
            <>
              <View style={styles.divider} />
              <Pressable style={styles.row} onPress={handleStopLgbtqSync} accessibilityRole="button">
                <Ionicons name="cloud-offline-outline" size={22} color={colors.primaryText} />
                <View style={styles.rowBody}>
                  <Text style={styles.rowTitle}>Stop syncing LGBTQ+ signal</Text>
                  <Text style={styles.rowSubtitle}>Keep it on this phone only</Text>
                </View>
              </Pressable>
            </>
          )}

          <View style={styles.divider} />

          <Pressable
            style={styles.row}
            onPress={() => Linking.openURL(PRIVACY_URL)}
            accessibilityRole="link"
          >
            <Ionicons name="shield-checkmark-outline" size={22} color={colors.primaryText} />
            <View style={styles.rowBody}>
              <Text style={styles.rowTitle}>How BarHop uses your data</Text>
              <Text style={styles.rowSubtitle}>Privacy policy</Text>
            </View>
            <Ionicons name="open-outline" size={18} color={colors.textFaint} />
          </Pressable>
        </View>
      )}

      <View style={styles.section}>
        <Pressable style={styles.row} onPress={() => setTermsOpen(true)} accessibilityRole="button">
          <Ionicons name="document-text-outline" size={22} color={colors.primaryText} />
          <View style={styles.rowBody}>
            <Text style={styles.rowTitle}>Terms, community rules and contact</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.textFaint} />
        </Pressable>

        <View style={styles.divider} />

        <Pressable style={styles.row} onPress={handleSignOut}>
          <Ionicons name="log-out-outline" size={22} color={colors.nope} />
          <View style={styles.rowBody}>
            <Text style={[styles.rowTitle, { color: colors.nope }]}>Log Out</Text>
          </View>
        </Pressable>

        <View style={styles.divider} />

        <Pressable style={styles.row} onPress={handleDeleteAccount} disabled={deleting} accessibilityRole="button">
          <Ionicons name="person-remove-outline" size={22} color={colors.nope} />
          <View style={styles.rowBody}>
            <Text style={[styles.rowTitle, { color: colors.nope }]}>Delete account</Text>
            <Text style={styles.rowSubtitle}>Permanently deletes your account and data</Text>
          </View>
          {deleting && <ActivityIndicator size="small" color={colors.nope} />}
        </Pressable>
      </View>

      {__DEV__ && (
        <View style={styles.section}>
          <Pressable style={styles.row} onPress={handleSeedSamples} disabled={seeding}>
            <Ionicons name="flask-outline" size={22} color={colors.accent} />
            <View style={styles.rowBody}>
              <Text style={styles.rowTitle}>Add sample venues</Text>
              <Text style={styles.rowSubtitle}>
                Dev only — seeds 5 test cards (images, video, varied hours)
              </Text>
            </View>
            {seeding ? <ActivityIndicator size="small" color={colors.primaryText} /> : null}
          </Pressable>
          <View style={styles.divider} />
          <Pressable style={styles.row} onPress={handleRemoveSamples} disabled={seeding}>
            <Ionicons name="trash-outline" size={22} color={colors.nope} />
            <View style={styles.rowBody}>
              <Text style={styles.rowTitle}>Remove sample venues</Text>
              <Text style={styles.rowSubtitle}>Deletes this account&apos;s seeded venues</Text>
            </View>
          </Pressable>
          <View style={styles.divider} />
          <Pressable style={styles.row} onPress={() => rootNavigation.navigate('Story', { kind: 'month', id: 'sample' })}>
            <Ionicons name="sparkles-outline" size={22} color={colors.accent} />
            <View style={styles.rowBody}>
              <Text style={styles.rowTitle}>Preview sample Wrapped</Text>
              <Text style={styles.rowSubtitle}>Dev only — monthly slides with made-up numbers</Text>
            </View>
          </Pressable>
          <View style={styles.divider} />
          <Pressable style={styles.row} onPress={() => rootNavigation.navigate('Story', { kind: 'year', id: 'sample' })}>
            <Ionicons name="sparkles-outline" size={22} color={colors.accent} />
            <View style={styles.rowBody}>
              <Text style={styles.rowTitle}>Preview sample annual Wrapped</Text>
              <Text style={styles.rowSubtitle}>Dev only — persona and percentiles</Text>
            </View>
          </Pressable>
        </View>
      )}

      <Text style={styles.version}>BarHop v1.0.0</Text>
    </ScrollView>

    <TermsSheet visible={termsOpen} onClose={() => setTermsOpen(false)} />
    <RedeemCodeModal visible={redeemVisible} onClose={() => setRedeemVisible(false)} />
    <ProUpsellModal
      visible={tasteUpsell.visible}
      title="Start fresh any time with Pro"
      message={tasteUpsell.message}
      onClose={() => setTasteUpsell((u) => ({ ...u, visible: false }))}
      source="taste-reset"
    />
    </>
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

    section: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: 18,
      marginHorizontal: 20,
      marginBottom: 18,
      overflow: 'hidden',
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
      paddingHorizontal: 18,
      paddingVertical: 16,
    },
    rowBody: { flex: 1 },
    rowTitle: { color: colors.text, fontSize: 16, fontWeight: '600' },
    rowSubtitle: { color: colors.textMuted, fontSize: 13, marginTop: 3 },
    rowAction: { color: colors.primaryText, fontSize: 14, fontWeight: '700' },
    divider: { height: 1, backgroundColor: colors.border, marginLeft: 54 },

    themeOptions: { flexDirection: 'row', gap: 8, marginTop: 10 },
    themePill: {
      borderRadius: 999,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
      paddingHorizontal: 14,
      paddingVertical: 6,
    },
    themePillActive: {
      backgroundColor: colors.chipActiveBg,
      borderColor: colors.primary,
    },
    themePillText: { color: colors.textMuted, fontSize: 13, fontWeight: '600' },
    themePillTextActive: { color: colors.text },

    // Same pill-and-knob switch as FriendsScreen's "Match with friends".
    toggle: {
      width: 44,
      height: 26,
      borderRadius: 13,
      backgroundColor: colors.surfaceLight,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 2,
      justifyContent: 'center',
    },
    toggleOn: { backgroundColor: colors.chipActiveBg, borderColor: colors.like },
    knob: { width: 20, height: 20, borderRadius: 10, backgroundColor: colors.textFaint },
    knobOn: { backgroundColor: colors.like, alignSelf: 'flex-end' },

    version: {
      color: colors.textFaint,
      fontSize: 12,
      textAlign: 'center',
      marginTop: 12,
    },
  });
