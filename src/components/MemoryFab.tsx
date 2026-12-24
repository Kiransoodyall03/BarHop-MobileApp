// The map's one button: Check in, a countdown, then Camera
// (MEMORY_MAP_WRAPPED_PLAN.md, step 10 and settled question c).
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';
import { CheckInError, checkIn, checkInOptions, ensurePreciseLocation, visitsTonight, type VisitTonight } from '../services/visitService';
import { useTheme, useThemedStyles } from '../theme/ThemeContext';
import { LIT_GRADIENT, inkScrim, type ThemeColors } from '../theme/colors';
import { useLoop } from '../tutorial/motion';
import { DWELL_MS, fabState, isVisitVerified, type VisitVenue } from '../utils/visits';

const REFRESH_MS = 20_000; // keeps the countdown honest and picks up visits the background task records

const RING = 26;
const ROUND = Math.PI * (RING - 4); // the ring's length

/** Fills up over the 15 minutes until the camera unlocks. */
function CountdownRing({ minutes, track }: { minutes: number; track: string }) {
  const done = Math.min(1, Math.max(0, 1 - (minutes * 60_000) / DWELL_MS));
  const ring = { cx: RING / 2, cy: RING / 2, r: (RING - 4) / 2, strokeWidth: 4, fill: 'none' };
  return (
    <Svg width={RING} height={RING} style={{ transform: [{ rotate: '-90deg' }] }}>
      <Circle {...ring} stroke={track} />
      <Circle {...ring} stroke={LIT_GRADIENT[0]} strokeLinecap="round" strokeDasharray={[Math.max(0.01, done * ROUND), ROUND]} />
    </Svg>
  );
}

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

  const waiting = state.kind === 'countdown';
  const ink = waiting ? colors.text : colors.onPrimary;

  // The camera is unlocked: ripple until it is used.
  const ready = active && state.kind === 'camera';
  const clock = useLoop(ready, 1800, 1);
  const ripple = useAnimatedStyle(() => ({
    opacity: ready ? 0.55 * (1 - clock.value) : 0,
    transform: [{ scaleX: 1 + clock.value * 0.22 }, { scaleY: 1 + clock.value * 0.6 }],
  }));

  return (
    <>
      <View style={style}>
        <Animated.View style={[StyleSheet.absoluteFill, styles.ripple, ripple]} pointerEvents="none" />
        <Pressable
          style={({ pressed }) => [styles.fab, waiting && styles.fabWaiting, (pressed || busy) && styles.dim]}
          onPress={onPress}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={label}
        >
          {waiting ? null : <LinearGradient colors={LIT_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />}
          {busy ? (
            <ActivityIndicator size="small" color={ink} />
          ) : state.kind === 'countdown' ? (
            <CountdownRing minutes={state.minutes} track={colors.borderStrong} />
          ) : (
            <Ionicons name={icon} size={24} color={ink} />
          )}
          <Text style={[styles.fabText, { color: ink }]}>{label}</Text>
        </Pressable>
      </View>

      <Modal visible={active && !!options} transparent animationType="slide" onRequestClose={() => setOptions(null)}>
        <View style={styles.backdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setOptions(null)} accessibilityLabel="Close" />
          <View style={styles.sheet}>
            <Text style={styles.title} accessibilityRole="header">Where are you?</Text>
            <Text style={[styles.body, styles.intro]}>Check in, and the camera unlocks here 15 minutes later.</Text>
            <ScrollView>
              {options?.map((venue) => {
                const visit = visits.find((v) => v.venueKey === venue.venueKey);
                const minutes = visit ? Math.ceil((visit.arrivedAt + DWELL_MS - Date.now()) / 60_000) : 0;
                return (
                  <Pressable key={venue.venueKey} style={styles.row} onPress={() => pick(venue)} disabled={!!visit} accessibilityRole="button">
                    <LinearGradient colors={LIT_GRADIENT} style={styles.rowIcon}>
                      <Ionicons name={visit ? 'time-outline' : 'location'} size={18} color={colors.onPrimary} />
                    </LinearGradient>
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
      gap: 10,
      minHeight: 58,
      paddingHorizontal: 22,
      borderRadius: 999,
      overflow: 'hidden',
      elevation: 6,
      backgroundColor: LIT_GRADIENT[1],
    },
    fabWaiting: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.borderStrong },
    fabText: { fontSize: 17, fontWeight: '900' },
    ripple: { borderRadius: 999, backgroundColor: LIT_GRADIENT[1] },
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
    title: { color: colors.text, fontSize: 24, fontWeight: '900', marginBottom: 4 },
    body: { color: colors.textMuted, fontSize: 14 },
    intro: { marginBottom: 16 },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      minHeight: 64,
      paddingHorizontal: 14,
      marginBottom: 10,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
    },
    rowIcon: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
    name: { flex: 1, color: colors.text, fontSize: 16, fontWeight: '700' },
    action: { color: colors.primaryText, fontSize: 14, fontWeight: '700' },
  });
