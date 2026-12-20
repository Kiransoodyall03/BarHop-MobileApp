// The map's one button: Check in, a countdown, then Camera
// (MEMORY_MAP_WRAPPED_PLAN.md, step 10 and settled question c).
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { CheckInError, checkIn, checkInOptions, ensurePreciseLocation, visitsTonight, type VisitTonight } from '../services/visitService';
import { useTheme, useThemedStyles } from '../theme/ThemeContext';
import { inkScrim, type ThemeColors } from '../theme/colors';
import { DWELL_MS, fabState, isVisitVerified, type VisitVenue } from '../utils/visits';

const REFRESH_MS = 20_000; // keeps the countdown honest and picks up visits the background task records

interface MemoryFabProps {
  /** The map tab is on screen. */
  active: boolean;
  style?: StyleProp<ViewStyle>;
  onOpenCamera: (venueKey: string) => void;
}

export default function MemoryFab({ active, style, onOpenCamera }: MemoryFabProps) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [visits, setVisits] = useState<VisitTonight[]>([]);
  const [options, setOptions] = useState<VisitVenue[] | null>(null);
  const [busy, setBusy] = useState(false);

  // A new array each time, so the countdown re-renders even when nothing was recorded.
  const refresh = useCallback(async () => {
    const next = await visitsTonight();
    setVisits(next);
    return next;
  }, []);

  useEffect(() => {
    if (!active) return;
    refresh();
    const timer = setInterval(refresh, REFRESH_MS);
    return () => clearInterval(timer);
  }, [active, refresh]);

  async function onPress() {
    setBusy(true);
    try {
      if (!(await ensurePreciseLocation())) return; // it has already explained why
      const here = await checkInOptions(); // one High fix: every listed venue within 50 m, nearest first
      const tonight = await refresh();
      const unlocked = here.find((venue) =>
        tonight.some((v) => v.venueKey === venue.venueKey && isVisitVerified(v.arrivedAt, Date.now(), 0)) // 0: checkInOptions measured the 50 m
      );
      if (unlocked) onOpenCamera(unlocked.venueKey);
      else setOptions(here);
    } catch (error) {
      console.warn('[MemoryFab] location check failed:', error);
      Alert.alert('Check in', error instanceof CheckInError ? error.message : 'Something went wrong. Try again.', [
        { text: 'Close', style: 'cancel' },
        { text: 'Retry', onPress },
      ]);
    } finally {
      setBusy(false);
    }
  }

  async function pick(venue: VisitVenue) {
    setOptions(null);
    setBusy(true);
    try {
      await checkIn(venue);
      await refresh();
    } catch (error) {
      console.warn('[MemoryFab] check-in failed:', error);
      Alert.alert('Could not check in', 'Try again.');
    } finally {
      setBusy(false);
    }
  }

  const state = fabState(visits, Date.now());
  const [icon, label] =
    state.kind === 'checkin' ? (['location', 'Check in'] as const)
    : state.kind === 'countdown' ? (['time-outline', `Camera in ${state.minutes} min`] as const)
    : (['camera', 'Camera'] as const);

  return (
    <>
      <Pressable
        style={({ pressed }) => [styles.fab, style, (pressed || busy) && styles.dim]}
        onPress={onPress}
        disabled={busy}
        accessibilityRole="button"
        accessibilityLabel={label}
      >
        {busy ? <ActivityIndicator size="small" color={colors.onPrimary} /> : <Ionicons name={icon} size={20} color={colors.onPrimary} />}
        <Text style={styles.fabText}>{label}</Text>
      </Pressable>

      <Modal visible={active && !!options} transparent animationType="slide" onRequestClose={() => setOptions(null)}>
        <View style={styles.backdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setOptions(null)} accessibilityLabel="Close" />
          <View style={styles.sheet}>
            <Text style={styles.title} accessibilityRole="header">Where are you?</Text>
            <Text style={styles.body}>Check in, and the camera unlocks here 15 minutes later.</Text>
            <ScrollView>
              {options?.map((venue) => {
                const visit = visits.find((v) => v.venueKey === venue.venueKey);
                const minutes = visit ? Math.ceil((visit.arrivedAt + DWELL_MS - Date.now()) / 60_000) : 0;
                return (
                  <Pressable key={venue.venueKey} style={styles.row} onPress={() => pick(venue)} disabled={!!visit} accessibilityRole="button">
                    <Text style={styles.name} numberOfLines={1}>{venue.name}</Text>
                    <Text style={visit ? styles.body : styles.action}>{visit ? `Camera in ${Math.max(1, minutes)} min` : 'Check in'}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    fab: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      minHeight: 48,
      paddingHorizontal: 18,
      borderRadius: 999,
      backgroundColor: colors.primary,
      elevation: 5,
    },
    fabText: { color: colors.onPrimary, fontSize: 15, fontWeight: '800' },
    dim: { opacity: 0.7 },
    backdrop: { flex: 1, backgroundColor: inkScrim(0.55), justifyContent: 'flex-end' },
    sheet: {
      maxHeight: '60%',
      backgroundColor: colors.background,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 20,
      paddingBottom: 34,
    },
    title: { color: colors.text, fontSize: 20, fontWeight: '800', marginBottom: 4 },
    body: { color: colors.textMuted, fontSize: 14 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52 },
    name: { flex: 1, color: colors.text, fontSize: 16, fontWeight: '700' },
    action: { color: colors.primaryText, fontSize: 14, fontWeight: '700' },
  });
