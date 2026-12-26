// Profile → Wrapped Settings. The recaps themselves stay on Profile (WrappedProfileSection).
import React, { useCallback, useEffect, useState } from 'react';
import { Alert, AppState, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import * as Location from 'expo-location';
import { Ionicons } from '@expo/vector-icons';
import { SettingsPage, SettingsRow, SettingsSection, SwitchRow } from '../../components/settings/SettingsRows';
import WrappedLocationSheet from '../../components/WrappedLocationSheet';
import { useAuth } from '../../context/AuthContext';
import { refreshRecaps } from '../../hooks/useRecaps';
import { unhideFromRecaps } from '../../services/recapService';
import { automaticNightsAvailable, automaticNightsOn, readFences } from '../../services/visitService';
import { useTheme } from '../../theme/ThemeContext';
import { inkScrim } from '../../theme/colors';

export default function WrappedSettingsScreen() {
  const { colors } = useTheme();
  const { user, profile } = useAuth();
  const [autoOn, setAutoOn] = useState(false);
  const [autoAvailable, setAutoAvailable] = useState(true);
  const [askVisible, setAskVisible] = useState(false);
  const [hiddenOpen, setHiddenOpen] = useState(false);
  const [names, setNames] = useState<Record<string, string>>({});

  const refreshAuto = useCallback(() => {
    automaticNightsOn().then(setAutoOn);
    automaticNightsAvailable().then(setAutoAvailable);
  }, []);

  useEffect(() => {
    refreshAuto();
    const sub = AppState.addEventListener('change', (s) => s === 'active' && refreshAuto());
    return () => sub.remove();
  }, [refreshAuto]);

  useEffect(() => {
    readFences().then((c) => setNames(Object.fromEntries((c?.venues ?? []).map((v) => [v.venueKey, v.name]))));
  }, [hiddenOpen]);

  const uid = user?.uid;
  const hidden = { venues: profile?.recapHidden?.venues ?? [], nights: profile?.recapHidden?.nights ?? [] };

  function onAutomatic() {
    if (autoOn) {
      Alert.alert('Automatic nights are on', 'To turn them off, set BarHop\'s location access to "While using the app" in Settings.', [
        { text: 'Not now', style: 'cancel' },
        { text: 'Open Settings', onPress: () => Linking.openSettings() },
      ]);
    } else setAskVisible(true);
  }

  // iPhone asks for "Always" only once, so after a refusal Settings is the only way to turn this on.
  async function explainRefusal() {
    if (Platform.OS !== 'ios') return;
    const [use, always] = await Promise.all([
      Location.getForegroundPermissionsAsync(),
      Location.getBackgroundPermissionsAsync(),
    ]);
    // Without any location access the sheet has already sent them to Settings.
    if (!use.granted || always.status !== 'denied') return;
    // iOS drops an alert shown while the sheet is still closing.
    setTimeout(
      () =>
        Alert.alert('Automatic nights are off', "To turn them on, set BarHop's location access to Always in Settings.", [
          { text: 'Not now', style: 'cancel' },
          { text: 'Open Settings', onPress: () => Linking.openSettings() },
        ]),
      350
    );
  }

  async function unhide(kind: 'venues' | 'nights', key: string) {
    if (!uid) return;
    await unhideFromRecaps(uid, kind, key).catch((e) => console.warn('[Wrapped] unhide failed:', e));
    refreshRecaps();
  }

  return (
    <SettingsPage>
      <SettingsSection>
        {/* The fallback build can't run automatic nights: Check in only, so no row. */}
        {autoAvailable && (
          <SwitchRow
            icon="location-outline"
            title="Automatic nights"
            subtitle={autoOn ? 'On: nights at bars are recorded for you' : 'Off: use Check in on the map'}
            on={autoOn}
            onPress={onAutomatic}
          />
        )}
        <SettingsRow
          icon="eye-off-outline"
          title="Hidden from recaps"
          subtitle={`${hidden.venues.length + hidden.nights.length} hidden`}
          onPress={() => setHiddenOpen(true)}
        />
      </SettingsSection>

      <WrappedLocationSheet
        visible={askVisible}
        onDone={(on) => {
          setAskVisible(false);
          setAutoOn(on);
          if (!on) explainRefusal().catch((e) => console.warn('[WrappedSettings] permission check failed:', e));
        }}
      />
      <Modal visible={hiddenOpen} transparent animationType="slide" onRequestClose={() => setHiddenOpen(false)}>
        <View style={local.backdrop}>
          <View style={[local.sheet, { backgroundColor: colors.background, borderColor: colors.border }]}>
            <View style={local.header}>
              <Text style={[local.title, { color: colors.text }]} accessibilityRole="header">Hidden from recaps</Text>
              <Pressable onPress={() => setHiddenOpen(false)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close">
                <Ionicons name="close" size={22} color={colors.textMuted} />
              </Pressable>
            </View>
            <ScrollView>
              {hidden.venues.length + hidden.nights.length === 0 ? (
                <Text style={{ color: colors.textMuted }}>Nothing hidden. Use "Hide" on a recap card.</Text>
              ) : null}
              {[...hidden.venues.map((k) => ({ kind: 'venues' as const, key: k, label: names[k] ?? 'A venue' })),
                ...hidden.nights.map((k) => ({ kind: 'nights' as const, key: k, label: `Night of ${k}` }))].map((h) => (
                <View key={`${h.kind}:${h.key}`} style={local.item}>
                  <Text style={{ color: colors.text, flex: 1 }}>{h.label}</Text>
                  <Pressable onPress={() => unhide(h.kind, h.key)} hitSlop={8} accessibilityRole="button">
                    <Text style={{ color: colors.primaryText, fontWeight: '700' }}>Unhide</Text>
                  </Pressable>
                </View>
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </SettingsPage>
  );
}

const local = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: inkScrim(0.55), justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, borderWidth: 1, padding: 20, paddingBottom: 30, maxHeight: '70%' },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  title: { fontSize: 20, fontWeight: '800' },
  item: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12 },
});
