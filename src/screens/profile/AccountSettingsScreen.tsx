// Profile → Account Settings: everything that isn't the public profile, notifications or Wrapped.
import React, { useState } from 'react';
import { ActivityIndicator, Alert, Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Constants from 'expo-constants';
import { useIsFocused, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { SettingsPage, SettingsRow, SettingsSection, SwitchRow, useSettingsStyles } from '../../components/settings/SettingsRows';
import ProUpsellModal from '../../components/ProUpsellModal';
import RedeemCodeModal from '../../components/RedeemCodeModal';
import TermsSheet from '../../components/TermsSheet';
import { useAuth } from '../../context/AuthContext';
import { usePreferences } from '../../context/PreferencesContext';
import { useSquad } from '../../context/SquadContext';
import { resetGate } from '../../deck/records';
import type { ResetGateResult } from '../../deck/types';
import { removeSampleVenues, seedSampleVenues } from '../../dev/sampleVenues';
import { useConsumerSubscription } from '../../hooks/useConsumerSubscription';
import { useLiveLocationTracking } from '../../hooks/useLiveLocationTracking';
import type { RootStackParamList } from '../../navigation/AppNavigator';
import { deleteMyAccount, signOutUser } from '../../services/authService';
import { captureLocation } from '../../services/profileService';
import { tasteStore, useTaste } from '../../services/tasteStore';
import { useTheme, useThemedStyles, type ThemePreference } from '../../theme/ThemeContext';
import type { ThemeColors } from '../../theme/colors';
import { PRIVACY_URL, STORE_NAME, SUBSCRIPTIONS_URL } from '../../utils/links';
import { toDate } from '../../utils/timestamps';

const THEME_OPTIONS: { value: ThemePreference; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

export default function AccountSettingsScreen() {
  const { user, profile } = useAuth();
  const { squadId, isInSquad } = useSquad();
  const { colors, preference, setPreference } = useTheme();
  const rows = useSettingsStyles();
  const styles = useThemedStyles(createStyles);
  const { hideSwipeAnimations, hideSwipeAnimationsChoice, setHideSwipeAnimations } =
    usePreferences();
  const swipeAnimationsSubtitle =
    (hideSwipeAnimations ? 'NOPE and YEAH effects are off' : 'Shows NOPE and YEAH as you swipe') +
    (hideSwipeAnimationsChoice === null ? ' · Matches your device setting' : '');
  const [locating, setLocating] = useState(false);
  const [redeemVisible, setRedeemVisible] = useState(false);
  const [termsOpen, setTermsOpen] = useState(false);
  const { isPro, showPro } = useConsumerSubscription();
  const isFocused = useIsFocused();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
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
      console.warn('[AccountSettings] location update failed:', error);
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
      console.warn('[AccountSettings] taste action failed:', error);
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
              console.warn('[AccountSettings] taste delete failed:', error);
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
              console.warn('[AccountSettings] LGBTQ+ sync stop failed:', error);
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
      console.warn('[AccountSettings] seeding failed:', error);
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
            console.warn('[AccountSettings] sample removal failed:', error);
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
    <SettingsPage>
      {/* Pro users get a manage path (both stores require it). */}
      {(showPro || Platform.OS !== 'ios') && (
      <SettingsSection>
        {isPro ? (
          <SettingsRow
            icon="settings-outline"
            title="Manage subscription"
            subtitle={`Change or cancel your plan in ${STORE_NAME}`}
            onPress={() => Linking.openURL(SUBSCRIPTIONS_URL)}
          />
        ) : showPro && (
          <SettingsRow
            icon="sparkles"
            iconColor={colors.accent}
            title="Upgrade to Pro"
            subtitle="No ads, unlimited swipes, bigger squads"
            onPress={() => navigation.navigate('Paywall', { source: 'profile' })}
          />
        )}
        {/* Apple bans unlocking features with our own codes. */}
        {Platform.OS !== 'ios' && (
          <SettingsRow icon="ticket-outline" title="Redeem a code" subtitle="Unlock Pro with a voucher" onPress={() => setRedeemVisible(true)} />
        )}
      </SettingsSection>
      )}

      <SettingsSection>
        <SettingsRow
          icon={locationGranted ? 'location' : 'location-outline'}
          iconColor={locationGranted ? colors.like : undefined}
          title="Location"
          subtitle={locationStatus}
          onPress={handleLocationPress}
          right={
            locating ? (
              <ActivityIndicator size="small" color={colors.primaryText} />
            ) : (
              <Text style={styles.rowAction}>{locationGranted ? 'Update' : 'Enable'}</Text>
            )
          }
        />
        {/* Appearance: System / Light / Dark, persisted across launches. */}
        <View style={rows.row}>
          <Ionicons name="moon-outline" size={22} color={colors.primaryText} />
          <View style={rows.rowBody}>
            <Text style={rows.rowTitle}>Appearance</Text>
            <View style={styles.themeOptions}>
              {THEME_OPTIONS.map((option) => {
                const active = preference === option.value;
                return (
                  <Pressable
                    key={option.value}
                    onPress={() => setPreference(option.value)}
                    style={[styles.themePill, active && styles.themePillActive]}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                  >
                    <Text style={[styles.themePillText, active && styles.themePillTextActive]}>{option.label}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        </View>
        {/* Device-local. Follows the OS Reduce Motion setting until changed here. */}
        <SwitchRow
          icon="sparkles-outline"
          title="Hide swipe animations"
          subtitle={swipeAnimationsSubtitle}
          on={hideSwipeAnimations}
          onPress={() => setHideSwipeAnimations(!hideSwipeAnimations)}
        />
        <SettingsRow
          icon="play-circle-outline"
          title="Replay tutorial"
          subtitle="The quick tour of how BarHop works"
          onPress={() => navigation.navigate('TutorialReplay')}
        />
      </SettingsSection>

      {/* What the deck has learned from your swipes (plan 1e). Hidden until
          the taste store has loaded, since the reset gate needs its resetAt. */}
      {tasteDoc && (
        <SettingsSection>
          {tasteDoc.learning ? (
            <SettingsRow icon="refresh-outline" title="Reset my taste" subtitle={resetSubtitle} onPress={handleResetTaste} />
          ) : (
            <SettingsRow icon="bulb-outline" title="Turn learning back on" subtitle={resetSubtitle} onPress={handleEnableLearning} />
          )}
          {tasteDoc.learning && (
            <SettingsRow
              icon="trash-outline"
              iconColor={colors.nope}
              title="Delete my taste data"
              subtitle="Wipes what BarHop learned and pauses learning"
              onPress={handleDeleteTaste}
              right={null}
            />
          )}
          {tasteDoc.lgbtq?.consent === 'granted' && (
            <SettingsRow
              icon="cloud-offline-outline"
              title="Stop syncing LGBTQ+ signal"
              subtitle="Keep it on this phone only"
              onPress={handleStopLgbtqSync}
              right={null}
            />
          )}
        </SettingsSection>
      )}

      <SettingsSection>
        <SettingsRow
          icon="shield-checkmark-outline"
          title="How BarHop uses your data"
          subtitle="Privacy policy"
          onPress={() => Linking.openURL(PRIVACY_URL)}
          right={<Ionicons name="open-outline" size={18} color={colors.textFaint} />}
        />
        <SettingsRow icon="document-text-outline" title="Terms, community rules and contact" onPress={() => setTermsOpen(true)} />
      </SettingsSection>

      <SettingsSection>
        <SettingsRow icon="log-out-outline" title="Log Out" danger onPress={handleSignOut} right={null} />
        <SettingsRow
          icon="person-remove-outline"
          title="Delete account"
          subtitle="Permanently deletes your account and data"
          danger
          disabled={deleting}
          onPress={handleDeleteAccount}
          right={deleting ? <ActivityIndicator size="small" color={colors.nope} /> : null}
        />
      </SettingsSection>

      {__DEV__ && (
        <SettingsSection>
          <SettingsRow
            icon="flask-outline"
            iconColor={colors.accent}
            title="Add sample venues"
            subtitle="Dev only — seeds 5 test cards (images, video, varied hours)"
            disabled={seeding}
            onPress={handleSeedSamples}
            right={seeding ? <ActivityIndicator size="small" color={colors.primaryText} /> : null}
          />
          <SettingsRow
            icon="trash-outline"
            iconColor={colors.nope}
            title="Remove sample venues"
            subtitle="Deletes this account's seeded venues"
            disabled={seeding}
            onPress={handleRemoveSamples}
            right={null}
          />
          <SettingsRow
            icon="sparkles-outline"
            iconColor={colors.accent}
            title="Preview sample Wrapped"
            subtitle="Dev only — monthly slides with made-up numbers"
            onPress={() => navigation.navigate('Story', { kind: 'month', id: 'sample' })}
            right={null}
          />
          <SettingsRow
            icon="sparkles-outline"
            iconColor={colors.accent}
            title="Preview sample annual Wrapped"
            subtitle="Dev only — persona and percentiles"
            onPress={() => navigation.navigate('Story', { kind: 'year', id: 'sample' })}
            right={null}
          />
        </SettingsSection>
      )}

      <Text style={styles.version}>BarHop v{Constants.expoConfig?.version}</Text>
    </SettingsPage>

    <TermsSheet visible={termsOpen} onClose={() => setTermsOpen(false)} />
    <RedeemCodeModal visible={redeemVisible} onClose={() => setRedeemVisible(false)} />
    <ProUpsellModal
      visible={tasteUpsell.visible}
      title={showPro ? 'Start fresh any time with Pro' : 'Not yet'}
      message={tasteUpsell.message}
      limitMessage={tasteUpsell.message}
      onClose={() => setTasteUpsell((u) => ({ ...u, visible: false }))}
      source="taste-reset"
    />
    </>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    rowAction: { color: colors.primaryText, fontSize: 14, fontWeight: '700' },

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

    version: {
      color: colors.textFaint,
      fontSize: 12,
      textAlign: 'center',
      marginTop: 12,
    },
  });
