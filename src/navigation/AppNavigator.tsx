import React from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import {
  DarkTheme,
  DefaultTheme,
  NavigationContainer,
  type Theme,
} from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useAuth } from '../context/AuthContext';
import AuthScreen from '../screens/AuthScreen';
import PaywallScreen from '../screens/PaywallScreen';
import AreaSelectorScreen from '../screens/AreaSelectorScreen';
import TutorialScreen from '../tutorial/TutorialScreen';
import OnboardingNavigator from './OnboardingNavigator';
import MainTabs from './MainTabs';
import SquadChatScreen from '../screens/SquadChatScreen';
import { useTheme, useThemedStyles } from '../theme/ThemeContext';
import type { ThemeColors } from '../theme/colors';

export type RootStackParamList = {
  Auth: undefined;
  Onboarding: undefined;
  // First-run walkthrough, shown once between onboarding and the main app.
  Tutorial: undefined;
  Main: undefined;
  // `source` records which upsell surface opened the paywall — useful for
  // conversion attribution later; nothing reads it yet.
  Paywall: { source?: string } | undefined;
  AreaSelector: undefined;
  // The same walkthrough, reopened from Profile. Finishing it just closes it.
  TutorialReplay: undefined;
  SquadChat: { squadId: string };
};

const Stack = createNativeStackNavigator<RootStackParamList>();

export default function AppNavigator() {
  const { user, initializing, profileLoading, needsOnboarding, needsTutorial } = useAuth();
  const { mode, colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const base = mode === 'dark' ? DarkTheme : DefaultTheme;
  const navTheme: Theme = {
    ...base,
    colors: {
      ...base.colors,
      background: colors.background,
      card: colors.surface,
      primary: colors.primary,
      text: colors.text,
      border: colors.border,
    },
  };

  // Hold the splash until both the session AND the profile doc are known —
  // prevents flashing onboarding at users who already completed it.
  if (initializing || (user && profileLoading)) {
    return (
      <View style={styles.splash}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  return (
    <NavigationContainer theme={navTheme}>
      <Stack.Navigator screenOptions={{ headerShown: false, animation: 'fade' }}>
        {!user ? (
          <Stack.Screen name="Auth" component={AuthScreen} />
        ) : needsOnboarding ? (
          <Stack.Screen name="Onboarding" component={OnboardingNavigator} />
        ) : needsTutorial ? (
          // Gates the main app the same way onboarding does, so a new user never
          // sees Discover flash up behind it. Also catches accounts that predate
          // the tutorial — they get it once on their next launch.
          <Stack.Screen name="Tutorial" component={TutorialScreen} />
        ) : (
          <>
            <Stack.Screen name="Main" component={MainTabs} />
            <Stack.Screen name="SquadChat" component={SquadChatScreen} />
            {/* Root-level so every tab and modal can reach it via
                navigation.navigate('Paywall') — React Navigation walks up. */}
            <Stack.Screen
              name="Paywall"
              component={PaywallScreen}
              options={{ presentation: 'modal', animation: 'slide_from_bottom' }}
            />
            {/* Root-level for the same reason as Paywall: it's opened from the
                Discover tab but must render full-screen over the tab bar. */}
            <Stack.Screen
              name="AreaSelector"
              component={AreaSelectorScreen}
              options={{ presentation: 'modal', animation: 'slide_from_bottom' }}
            />
            {/* Gestures off: horizontal swipes belong to the tutorial's pager. */}
            <Stack.Screen
              name="TutorialReplay"
              component={TutorialScreen}
              options={{
                presentation: 'fullScreenModal',
                animation: 'slide_from_bottom',
                gestureEnabled: false,
              }}
            />
          </>
        )}
      </Stack.Navigator>
    </NavigationContainer>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    splash: {
      flex: 1,
      backgroundColor: colors.background,
      alignItems: 'center',
      justifyContent: 'center',
    },
  });
