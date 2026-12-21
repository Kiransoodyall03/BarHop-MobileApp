// Profile → "Your Wrapped" (MEMORY_MAP_WRAPPED_PLAN.md, steps 19-20). Takes the
// Profile screen's own row styles so it looks like every other section there.
import React, { useCallback, useEffect, useState } from 'react';
import { Alert, AppState, Linking, Modal, Pressable, ScrollView, StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/AppNavigator';
import { useAuth } from '../context/AuthContext';
import { updateProfile } from '../services/profileService';
import { automaticNightsAvailable, automaticNightsOn, readFences } from '../services/visitService';
import { unhideFromRecaps } from '../services/recapService';
import { MORNING_AFTER_OFF_KEY, cancelMorningAfter } from '../services/pushService';
import { nightKeyOf } from '../deck/time';
import { refreshRecaps, useRecaps, type RecapId } from '../hooks/useRecaps';
import WrappedLocationSheet, { WRAPPED_ASKED_KEY } from './WrappedLocationSheet';
import { useTheme } from '../theme/ThemeContext';
import { inkScrim } from '../theme/colors';
import { LIVE } from '../utils/liveFeatures';

export interface WrappedSectionStyles {
  section: StyleProp<ViewStyle>;
  row: StyleProp<ViewStyle>;
  rowBody: StyleProp<ViewStyle>;
  rowTitle: StyleProp<TextStyle>;
  rowSubtitle: StyleProp<TextStyle>;
  divider: StyleProp<ViewStyle>;
  toggle: StyleProp<ViewStyle>;
  toggleOn: StyleProp<ViewStyle>;
  knob: StyleProp<ViewStyle>;
  knobOn: StyleProp<ViewStyle>;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export default function WrappedProfileSection({ styles }: { styles: WrappedSectionStyles }) {
  const { colors } = useTheme();
  const { user, profile } = useAuth();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const recaps = useRecaps();
  const [autoOn, setAutoOn] = useState(false);
  const [autoAvailable, setAutoAvailable] = useState(true);
  const [askVisible, setAskVisible] = useState(false);
  const [morningOff, setMorningOff] = useState(false);
  const [hiddenOpen, setHiddenOpen] = useState(false);
  const [names, setNames] = useState<Record<string, string>>({});

  const refreshAuto = useCallback(() => {
    automaticNightsOn().then(setAutoOn);
    automaticNightsAvailable().then(setAutoAvailable);
  }, []);

  useEffect(() => {
    refreshAuto();
    AsyncStorage.getItem(MORNING_AFTER_OFF_KEY).then((v) => setMorningOff(v === 'off')).catch(() => undefined);
    const sub = AppState.addEventListener('change', (s) => s === 'active' && refreshAuto());
    return () => sub.remove();
  }, [refreshAuto]);

  useEffect(() => {
    readFences().then((c) => setNames(Object.fromEntries((c?.venues ?? []).map((v) => [v.venueKey, v.name]))));
  }, [hiddenOpen]);

  const uid = user?.uid;
  const hidden = { venues: profile?.recapHidden?.venues ?? [], nights: profile?.recapHidden?.nights ?? [] };
  const notify = profile?.notify ?? {};
  const unseen = (id: RecapId) => !recaps.seen.includes(id);
  const today = nightKeyOf(Date.now());
  const [y, m, d] = today.split('-').map(Number);
  const annualPending = LIVE.wrapped && m === 12 && d < 9 && y >= 2027;

  const rows: { id: RecapId; title: string; subtitle: string; params: RootStackParamList['Story'] }[] = [];
  if (recaps.lastNight) rows.push({ id: `night:${recaps.lastNight}`, title: 'Last night', subtitle: 'Your morning-after card', params: { kind: 'night', id: recaps.lastNight } });
  if (recaps.month) {
    const p = recaps.month.period;
    rows.push({ id: `month:${p}`, title: `${MONTHS[Number(p.slice(5, 7)) - 1]} Wrapped`, subtitle: `${recaps.month.nights} nights out`, params: { kind: 'month', id: p } });
  }
  if (recaps.year) rows.push({ id: `year:${recaps.year.period}`, title: `${recaps.year.period} Wrapped`, subtitle: 'Your year in nightlife', params: { kind: 'year', id: recaps.year.period } });

  async function setNotify(kind: 'monthly' | 'annual', on: boolean) {
    if (!uid) return;
    await updateProfile(uid, { notify: { ...notify, [kind]: on } }).catch((e) => console.warn('[Wrapped] notify save failed:', e));
  }

  async function toggleMorning() {
    const off = !morningOff;
    setMorningOff(off);
    await AsyncStorage.setItem(MORNING_AFTER_OFF_KEY, off ? 'off' : 'on');
    if (off) await cancelMorningAfter();
  }

  function onAutomatic() {
    if (autoOn) {
      Alert.alert('Automatic nights are on', 'To turn them off, set BarHop\'s location access to "While using the app" in Settings.', [
        { text: 'Not now', style: 'cancel' },
        { text: 'Open Settings', onPress: () => Linking.openSettings() },
      ]);
    } else setAskVisible(true);
  }

  async function unhide(kind: 'venues' | 'nights', key: string) {
    if (!uid) return;
    await unhideFromRecaps(uid, kind, key).catch((e) => console.warn('[Wrapped] unhide failed:', e));
    refreshRecaps();
  }

  const Toggle = ({ on }: { on: boolean }) => (
    <View style={[styles.toggle, on && styles.toggleOn]}>
      <View style={[styles.knob, on && styles.knobOn]} />
    </View>
  );
  const switchRow = (title: string, subtitle: string, on: boolean, onPress: () => void) => (
    <Pressable style={styles.row} onPress={onPress} accessibilityRole="switch" accessibilityState={{ checked: on }} accessibilityLabel={title}>
      <Ionicons name="notifications-outline" size={22} color={colors.primaryText} />
      <View style={styles.rowBody}>
        <Text style={styles.rowTitle}>{title}</Text>
        <Text style={styles.rowSubtitle}>{subtitle}</Text>
      </View>
      <Toggle on={on} />
    </Pressable>
  );

  return (
    <View style={styles.section}>
      {rows.length === 0 && !annualPending ? (
        <View style={styles.row}>
          <Ionicons name="sparkles-outline" size={22} color={colors.accent} />
          <View style={styles.rowBody}>
            <Text style={styles.rowTitle}>{LIVE.wrapped ? 'Your Wrapped' : 'Your nights out'}</Text>
            <Text style={styles.rowSubtitle}>Check in or turn on automatic nights to get a recap card the next morning.</Text>
          </View>
        </View>
      ) : null}
      {rows.map((r) => (
        <React.Fragment key={r.id}>
          <Pressable style={styles.row} onPress={() => navigation.navigate('Story', r.params)} accessibilityRole="button">
            <Ionicons name="sparkles" size={22} color={colors.primaryText} />
            <View style={styles.rowBody}>
              <Text style={styles.rowTitle}>{r.title}</Text>
              <Text style={styles.rowSubtitle}>{r.subtitle}</Text>
            </View>
            {unseen(r.id) ? <View style={[local.dot, { backgroundColor: colors.primary }]} accessibilityLabel="New" /> : null}
            <Ionicons name="chevron-forward" size={18} color={colors.textFaint} />
          </Pressable>
          <View style={styles.divider} />
        </React.Fragment>
      ))}
      {annualPending ? (
        <>
          <View style={styles.row}>
            <Ionicons name="time-outline" size={22} color={colors.accent} />
            <View style={styles.rowBody}>
              <Text style={styles.rowTitle}>{y} Wrapped</Text>
              <Text style={styles.rowSubtitle}>Drops 9 December</Text>
            </View>
          </View>
          <View style={styles.divider} />
        </>
      ) : null}

      {/* The fallback build can't run automatic nights: Check in only, so no row. */}
      {autoAvailable ? (
        <>
          <Pressable style={styles.row} onPress={onAutomatic} accessibilityRole="button">
            <Ionicons name="location-outline" size={22} color={colors.primaryText} />
            <View style={styles.rowBody}>
              <Text style={styles.rowTitle}>Automatic nights</Text>
              <Text style={styles.rowSubtitle}>{autoOn ? 'On: nights at bars are recorded for you' : 'Off: use Check in on the map'}</Text>
            </View>
            <Toggle on={autoOn} />
          </Pressable>
          <View style={styles.divider} />
        </>
      ) : null}
      <Pressable style={styles.row} onPress={() => setHiddenOpen(true)} accessibilityRole="button">
        <Ionicons name="eye-off-outline" size={22} color={colors.primaryText} />
        <View style={styles.rowBody}>
          <Text style={styles.rowTitle}>Hidden from recaps</Text>
          <Text style={styles.rowSubtitle}>{hidden.venues.length + hidden.nights.length} hidden</Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={colors.textFaint} />
      </Pressable>
      <View style={styles.divider} />
      {switchRow('Morning-after recap', 'A notification around 11:00 after a night out', !morningOff, toggleMorning)}
      {LIVE.wrapped ? (
        <>
          <View style={styles.divider} />
          {switchRow('Monthly Wrapped', 'A notification on the 1st', notify.monthly !== false, () => setNotify('monthly', notify.monthly === false))}
          <View style={styles.divider} />
          {switchRow('Annual Wrapped', 'A notification in December', notify.annual !== false, () => setNotify('annual', notify.annual === false))}
        </>
      ) : null}

      <WrappedLocationSheet
        visible={askVisible}
        onDone={(on) => {
          setAskVisible(false);
          setAutoOn(on);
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
    </View>
  );
}

/** True the first time, so the map can show the automatic-nights sheet once (slice B). */
export async function shouldAskForAutomaticNights(): Promise<boolean> {
  return !(await AsyncStorage.getItem(WRAPPED_ASKED_KEY).catch(() => '1'));
}

const local = StyleSheet.create({
  dot: { width: 10, height: 10, borderRadius: 5 },
  backdrop: { flex: 1, backgroundColor: inkScrim(0.55), justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, borderWidth: 1, padding: 20, paddingBottom: 30, maxHeight: '70%' },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  title: { fontSize: 20, fontWeight: '800' },
  item: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12 },
});
