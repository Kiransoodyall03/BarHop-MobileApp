// The consumer terms and community rules, readable before sign-up. The /terms page
// on the Creator site is the venue owners' contract, not this.
import React from 'react';
import { Linking, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme, useThemedStyles } from '../theme/ThemeContext';
import { inkScrim, type ThemeColors } from '../theme/colors';
import { CONTACT_URL, PRIVACY_URL, STORE_NAME } from '../utils/links';

const SECTIONS: { title: string; body: string }[] = [
  {
    title: 'Who can use BarHop',
    body: "You must be 18 or older. Use your own details, keep your password to yourself, and don't use BarHop for anything illegal.",
  },
  {
    title: 'Community rules',
    body: "We have no tolerance for objectionable content or abusive people. Don't post, send or use as your name or picture anything that is hateful, harassing, threatening, sexual, violent or illegal, that puts anyone under 18 at risk, or that shows someone who didn't agree to it.",
  },
  {
    title: 'Report and block',
    body: 'Use Report on a photo or chat message that breaks these rules, and Block on anyone you want to stop seeing. We review reports, remove what breaks the rules, and can suspend or close the account behind it.',
  },
  {
    title: 'Your photos and messages',
    body: 'They stay yours. You let BarHop store them and show them to the people you choose, only to run the app. That ends when you delete them or your account.',
  },
  {
    title: 'BarHop Pro',
    body: `Pro is a subscription paid through ${STORE_NAME}. It renews automatically at the price shown unless you cancel at least 24 hours before the period ends. You can cancel any time in ${STORE_NAME}. Deleting your BarHop account doesn't cancel it.`,
  },
  {
    title: 'Venues and going out',
    body: "Hours, prices and specials come from venues and public sources and can be out of date, so check with the venue. Venues run their own premises and decide who gets in. Drink responsibly, and never drink and drive.",
  },
  {
    title: 'The legal part',
    body: "You can stop using BarHop and delete your account any time in Profile → Account Settings. If these terms change in a way that matters, we'll tell you in the app. South African law applies, and nothing here takes away rights you have under consumer law.",
  },
];

export default function TermsSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const link = (label: string, url: string) => (
    <Pressable onPress={() => Linking.openURL(url).catch(() => undefined)} hitSlop={6} accessibilityRole="link">
      <Text style={styles.link}>{label}</Text>
    </Pressable>
  );

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <Text style={styles.title} accessibilityRole="header">Terms and community rules</Text>
            <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close">
              <Ionicons name="close" size={22} color={colors.textMuted} />
            </Pressable>
          </View>
          <ScrollView>
            {SECTIONS.map((s) => (
              <View key={s.title}>
                <Text style={styles.heading} accessibilityRole="header">{s.title}</Text>
                <Text style={styles.body}>{s.body}</Text>
              </View>
            ))}
            {link('Contact us', CONTACT_URL)}
            {link('Privacy policy', PRIVACY_URL)}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: inkScrim(0.55), justifyContent: 'flex-end' },
    sheet: {
      maxHeight: '85%',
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
    heading: { color: colors.text, fontSize: 15, fontWeight: '700', marginBottom: 4 },
    body: { color: colors.textMuted, fontSize: 15, lineHeight: 22, marginBottom: 14 },
    link: { color: colors.primaryText, fontSize: 15, fontWeight: '700', textDecorationLine: 'underline', marginBottom: 14 },
  });
