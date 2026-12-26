// "Automatic nights" ask (MEMORY_MAP_WRAPPED_PLAN.md, step 7). This copy is
// the Google Play prominent disclosure: it must name location, say "when the
// app is closed", name both uses, and appear before the system prompt.
import React, { useState } from 'react';
import { ActivityIndicator, AppState, Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import { Ionicons } from '@expo/vector-icons';
import { useTheme, useThemedStyles } from '../theme/ThemeContext';
import { inkScrim, type ThemeColors } from '../theme/colors';
import { ensurePreciseLocation, onAppActive } from '../services/visitService';

// Apple rejects a way out, or an "allow" style button, before its own permission
// prompt (5.1.1). Google Play wants the user to be able to say no here.
const CAN_DECLINE = Platform.OS !== 'ios';

export const WRAPPED_ASKED_KEY = 'barhop.wrappedAsked';

export interface WrappedLocationSheetProps {
  visible: boolean;
  /** Called after either answer; `on` is true when automatic nights are now running. */
  onDone: (on: boolean) => void;
}

// Android 11+ sends the user to Settings for "Allow all the time"; resolve when they come back.
function nextForeground(): Promise<void> {
  return new Promise((resolve) => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') {
        sub.remove();
        resolve();
      }
    });
  });
}

export default function WrappedLocationSheet({ visible, onDone }: WrappedLocationSheetProps) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [busy, setBusy] = useState(false);

  async function finish(on: boolean) {
    await AsyncStorage.setItem(WRAPPED_ASKED_KEY, '1').catch(() => undefined);
    setBusy(false);
    onDone(on);
  }

  async function turnOn() {
    setBusy(true);
    try {
      if (!(await ensurePreciseLocation())) return finish(false);
      const back = nextForeground();
      const bg = await Location.requestBackgroundPermissionsAsync();
      if (AppState.currentState !== 'active') await back;
      const granted = bg.granted || (await Location.getBackgroundPermissionsAsync()).granted;
      if (granted) await onAppActive();
      return finish(granted);
    } catch (error) {
      console.warn('[WrappedLocationSheet] could not turn on automatic nights:', error);
      return finish(false);
    }
  }

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={() => finish(false)}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <Text style={styles.title} accessibilityRole="header">Build your year in nightlife</Text>
            {CAN_DECLINE ? (
              <Pressable onPress={() => finish(false)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close">
                <Ionicons name="close" size={22} color={colors.textMuted} />
              </Pressable>
            ) : null}
          </View>
          <Text style={styles.body}>
            BarHop collects your location, including when the app is closed or not in use, to
            notice when you spend 15 minutes or more at a bar.
          </Text>
          <Text style={styles.body}>
            We use it for two things: recording those nights for your recap cards, and unlocking photo posts at the venue you're at.
          </Text>
          <Text style={styles.body}>
            Automatic nights never store where you are, only which listed venue you visited and when.
            LGBTQ+ and adult venues are never recorded automatically. You can turn this off any time
            in Profile → Wrapped Settings. (Separately, while the map is open your squad sees where you are.)
          </Text>
          <Pressable
            style={({ pressed }) => [styles.primary, pressed && styles.dim]}
            onPress={turnOn}
            disabled={busy}
            accessibilityRole="button"
          >
            {busy ? <ActivityIndicator color={colors.onPrimary} /> : <Text style={styles.primaryText}>{CAN_DECLINE ? 'Turn on automatic nights' : 'Continue'}</Text>}
          </Pressable>
          {CAN_DECLINE ? (
            <Pressable
              style={({ pressed }) => [styles.secondary, pressed && styles.dim]}
              onPress={() => finish(false)}
              disabled={busy}
              accessibilityRole="button"
            >
              <Text style={styles.secondaryText}>Not now, I'll check in myself</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: inkScrim(0.55), justifyContent: 'flex-end' },
    sheet: {
      backgroundColor: colors.background,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 20,
      paddingBottom: 30,
    },
    header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
    title: { color: colors.text, fontSize: 20, fontWeight: '800', flex: 1, marginRight: 12 },
    body: { color: colors.textMuted, fontSize: 15, lineHeight: 22, marginBottom: 10 },
    primary: {
      backgroundColor: colors.primary,
      borderRadius: 14,
      paddingVertical: 14,
      alignItems: 'center',
      marginTop: 10,
    },
    primaryText: { color: colors.onPrimary, fontSize: 16, fontWeight: '800' },
    secondary: { borderRadius: 14, paddingVertical: 14, alignItems: 'center', marginTop: 8 },
    secondaryText: { color: colors.textMuted, fontSize: 15, fontWeight: '600' },
    dim: { opacity: 0.6 },
  });
