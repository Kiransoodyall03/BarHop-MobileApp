import React from 'react';
import { Linking, StyleSheet, Text, type StyleProp, type TextStyle } from 'react-native';
import { useTheme } from '../theme/ThemeContext';

/** Foursquare's API licence requires this on every screen that shows its place data. */
export default function FoursquareCredit({ style }: { style?: StyleProp<TextStyle> }) {
  const { colors } = useTheme();
  return (
    <Text
      style={[styles.text, { color: colors.textMuted }, style]}
      accessibilityRole="link"
      onPress={() =>
        Linking.openURL('https://foursquare.com').catch((e) => console.warn('[FoursquareCredit] could not open url:', e))
      }
    >
      Powered by Foursquare
    </Text>
  );
}

const styles = StyleSheet.create({
  text: { fontSize: 12, fontWeight: '600', paddingVertical: 6 },
});
