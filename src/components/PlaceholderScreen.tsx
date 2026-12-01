import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useThemedStyles } from '../theme/ThemeContext';
import type { ThemeColors } from '../theme/colors';

// Slice 0 stand-in so the new routes exist before their screens are built.
// Each owner replaces their screen's body; nothing else imports this.
export default function PlaceholderScreen({ title }: { title: string }) {
  const navigation = useNavigation();
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.root}>
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.body}>Coming soon.</Text>
      <Pressable accessibilityRole="button" onPress={() => navigation.goBack()} style={styles.button}>
        <Text style={styles.buttonText}>Back</Text>
      </Pressable>
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: colors.background,
      alignItems: 'center',
      justifyContent: 'center',
      padding: 24,
    },
    title: { color: colors.text, fontSize: 20, fontWeight: '700' },
    body: { color: colors.textMuted, marginTop: 8 },
    button: { marginTop: 24, padding: 12 },
    buttonText: { color: colors.primaryText, fontWeight: '600' },
  });
