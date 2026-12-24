// One-time LGBTQ+ consent prompt, shown while consent is null the first time
// the LGBTQ+ mode is picked. Owner: D (DECK UI). Links to PRIVACY_URL.

import React from 'react';
import { Linking, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme, useThemedStyles } from '../theme/ThemeContext';
import { inkScrim, type ThemeColors } from '../theme/colors';
import { tasteStore } from '../services/tasteStore';
import { PRIVACY_URL } from '../utils/links';

export interface LgbtqConsentSheetProps {
  visible: boolean;
  /** Sync the signal to the account (consent 'granted'); then the mode applies. The sheet has already called tasteStore.setConsent('granted'). */
  onGrant: () => void;
  /** Keep the signal on this phone (consent 'declined'); the mode still applies. The sheet has already called tasteStore.setConsent('declined'). */
  onDecline: () => void;
  /** Dismissed without a choice: consent stays null, the mode is NOT applied. */
  onClose: () => void;
}

export default function LgbtqConsentSheet({ visible, onGrant, onDecline, onClose }: LgbtqConsentSheetProps) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  function answer(consent: 'granted' | 'declined') {
    tasteStore.setConsent(consent);
    if (consent === 'granted') onGrant();
    else onDecline();
  }

  function openPolicy() {
    Linking.openURL(PRIVACY_URL).catch((error) =>
      console.warn('[LgbtqConsentSheet] could not open privacy policy:', error)
    );
  }

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={styles.sheet}>
          <View style={styles.header}>
            <Text style={styles.title} accessibilityRole="header">
              LGBTQ+ friendly picks
            </Text>
            <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close">
              <Ionicons name="close" size={22} color={colors.textMuted} />
            </Pressable>
          </View>

          <Text style={styles.body}>
            To tune this mode, BarHop learns which LGBTQ+ friendly places you like. Some people
            consider this sensitive.
          </Text>
          <Text style={styles.body}>
            You can sync it to your account so it follows you to other phones, or keep it on this
            phone only. The mode works either way, and you can stop syncing any time in
            Profile → Account Settings.
          </Text>

          <Pressable onPress={openPolicy} hitSlop={6} accessibilityRole="link">
            <Text style={styles.link}>Privacy policy</Text>
          </Pressable>

          {/* Equal weight on purpose: neither answer is nudged. */}
          <Pressable
            style={({ pressed }) => [styles.button, pressed && styles.dim]}
            onPress={() => answer('declined')}
            accessibilityRole="button"
          >
            <Text style={styles.buttonText}>Keep on this phone</Text>
          </Pressable>
          <Pressable
            style={({ pressed }) => [styles.button, pressed && styles.dim]}
            onPress={() => answer('granted')}
            accessibilityRole="button"
          >
            <Text style={styles.buttonText}>Sync to my account</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: inkScrim(0.55),
      justifyContent: 'flex-end',
    },
    sheet: {
      backgroundColor: colors.background,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 20,
      paddingBottom: 30,
    },
    header: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 12,
    },
    title: { color: colors.text, fontSize: 20, fontWeight: '800' },
    body: { color: colors.textMuted, fontSize: 15, lineHeight: 22, marginBottom: 10 },
    link: {
      color: colors.primaryText,
      fontSize: 14,
      fontWeight: '700',
      textDecorationLine: 'underline',
      marginBottom: 18,
    },
    button: {
      borderColor: colors.primary,
      borderWidth: 1,
      borderRadius: 14,
      paddingVertical: 14,
      alignItems: 'center',
      marginBottom: 10,
    },
    buttonText: { color: colors.text, fontSize: 16, fontWeight: '700' },
    dim: { opacity: 0.7 },
  });
