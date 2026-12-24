// Profile → the quick view of your recaps (MEMORY_MAP_WRAPPED_PLAN.md, steps 19-20).
// Its settings are in screens/profile/WrappedSettingsScreen.
import React from 'react';
import { StyleSheet, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/AppNavigator';
import { nightKeyOf } from '../deck/time';
import { useRecaps, type RecapId } from '../hooks/useRecaps';
import { WRAPPED_ASKED_KEY } from './WrappedLocationSheet';
import { SettingsRow, SettingsSection } from './settings/SettingsRows';
import { useTheme } from '../theme/ThemeContext';
import { LIVE } from '../utils/liveFeatures';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export default function WrappedProfileSection() {
  const { colors } = useTheme();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const recaps = useRecaps();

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

  return (
    <SettingsSection>
      {rows.length === 0 && !annualPending && (
        <SettingsRow
          icon="sparkles-outline"
          iconColor={colors.accent}
          title={LIVE.wrapped ? 'Your Wrapped' : 'Your nights out'}
          subtitle="Check in or turn on automatic nights to get a recap card the next morning."
          right={null}
        />
      )}
      {rows.map((r) => (
        <SettingsRow
          key={r.id}
          icon="sparkles"
          title={r.title}
          subtitle={r.subtitle}
          onPress={() => navigation.navigate('Story', r.params)}
          right={
            <>
              {unseen(r.id) && <View style={[local.dot, { backgroundColor: colors.primary }]} accessibilityLabel="New" />}
              <Ionicons name="chevron-forward" size={18} color={colors.textFaint} />
            </>
          }
        />
      ))}
      {annualPending && (
        <SettingsRow icon="time-outline" iconColor={colors.accent} title={`${y} Wrapped`} subtitle="Drops 9 December" right={null} />
      )}
    </SettingsSection>
  );
}

/** True the first time, so the map can show the automatic-nights sheet once (slice B). */
export async function shouldAskForAutomaticNights(): Promise<boolean> {
  return !(await AsyncStorage.getItem(WRAPPED_ASKED_KEY).catch(() => '1'));
}

const local = StyleSheet.create({
  dot: { width: 10, height: 10, borderRadius: 5 },
});
