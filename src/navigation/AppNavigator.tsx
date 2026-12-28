import React, { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import {
  DarkTheme,
  DefaultTheme,
  NavigationContainer,
  type NavigatorScreenParams,
  type Theme,
} from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useAuth } from '../context/AuthContext';
import AuthScreen from '../screens/AuthScreen';
import PaywallScreen from '../screens/PaywallScreen';
import AreaSelectorScreen from '../screens/AreaSelectorScreen';
import TutorialScreen from '../tutorial/TutorialScreen';
import OnboardingNavigator from './OnboardingNavigator';
import MainTabs, { type MainTabsParamList } from './MainTabs';
import SquadChatScreen from '../screens/SquadChatScreen';
import VenueScreen from '../screens/VenueScreen';
import CaptureScreen from '../screens/CaptureScreen';
import StoryScreen from '../screens/StoryScreen';
import LeaderboardScreen from '../screens/LeaderboardScreen';
import NightLinkScreen from '../screens/NightLinkScreen';
import { useTheme, useThemedStyles } from '../theme/ThemeContext';
import type { ThemeColors } from '../theme/colors';

export type RootStackParamList = {
  Auth: undefined;
  Onboarding: undefined;
  // First-run walkthrough, shown once between onboarding and the main app.
  Tutorial: undefined;
  Main: NavigatorScreenParams<MainTabsParamList> | undefined;
  // `source` records which upsell surface opened the paywall — useful for
  // conversion attribution later; nothing reads it yet.
  Paywall: { source?: string } | undefined;
  AreaSelector: undefined;
  // The same walkthrough, reopened from Profile. Finishing it just closes it.
  TutorialReplay: undefined;
  SquadChat: { squadId: string };
  // squadId: swipe on it for that squad. Without one the card is view-only.
  Venue: { venueId: string; squadId?: string };
  // Memory Map + Wrapped. These params are the slice contract: change them
  // only by agreement (MEMORY_MAP_WRAPPED_PLAN.md, Two-developer slices).
  Capture: { venueKey: string };
  // photo: a memory id; bundle: `${venueKey}_${nightKey}`; night: a nightKey;
  // month: 'YYYY-MM'; year: 'YYYY'.
  Story: { kind: 'photo' | 'bundle' | 'night' | 'month' | 'year'; id: string };
  Leaderboard: undefined;
  // token is set when opened from a barhop://night/{token} link.
  NightLink: { token?: string } | undefined;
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
      primary: colors.primaryText, // react-navigation tints text and icons with it
      text: colors.text,
      border: colors.border,
    },
  };

  // Hold the splash until both the session AND the profile doc are known —
  // prevents flashing onboarding at users who already completed it.
  if (initializing || (user && profileLoading)) {
    return (
      <Splash />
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
            {/* Gestures off: a horizontal swipe is a yes or a no here. */}
            <Stack.Screen name="Venue" component={VenueScreen} options={{ gestureEnabled: false }} />
            <Stack.Screen
              name="Capture"
              component={CaptureScreen}
              options={{ presentation: 'fullScreenModal', animation: 'slide_from_bottom' }}
            />
            <Stack.Screen
              name="Story"
              component={StoryScreen}
              options={{ presentation: 'fullScreenModal', animation: 'fade' }}
            />
            <Stack.Screen name="Leaderboard" component={LeaderboardScreen} />
            <Stack.Screen name="NightLink" component={NightLinkScreen} />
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

// The profile only loads online, so a long wait says why instead of spinning forever.
function Splash() {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 8000);
    return () => clearTimeout(timer);
  }, []);
  return (
    <View style={styles.splash}>
      <ActivityIndicator size="large" color={colors.primaryText} />
      {slow ? <Text style={styles.slow}>Still connecting. Check your internet connection.</Text> : null}
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    slow: { color: colors.textMuted, fontSize: 15, textAlign: 'center', marginTop: 20, paddingHorizontal: 32 },
    splash: {
      flex: 1,
      backgroundColor: colors.background,
      alignItems: 'center',
      justifyContent: 'center',
    },
  });
