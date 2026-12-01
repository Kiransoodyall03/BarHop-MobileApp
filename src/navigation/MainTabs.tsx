import React, { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import * as Notifications from 'expo-notifications';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from './AppNavigator';
import * as Location from 'expo-location';
import { applyHiddenToFences, automaticNightsOn, onAppActive, saveHiddenLocally } from '../services/visitService';
import WrappedLocationSheet from '../components/WrappedLocationSheet';
import { shouldAskForAutomaticNights } from '../components/WrappedProfileSection';
import { unseenCount, useRecaps, useRecapsRefresh } from '../hooks/useRecaps';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import SwipeScreen from '../screens/SwipeScreen';
import SquadScreen from '../screens/SquadScreen';
import ItineraryScreen from '../screens/ItineraryScreen';
import FriendsScreen from '../screens/FriendsScreen';
import FriendMatchesScreen from '../screens/FriendMatchesScreen';
import ProfileScreen from '../screens/profile/ProfileScreen';
import EditProfileScreen from '../screens/profile/EditProfileScreen';
import { useTheme } from '../theme/ThemeContext';
import { useAuth } from '../context/AuthContext';
import { tasteStore } from '../services/tasteStore';
import { loadDeckConfig } from '../services/deckConfigService';
import { loadPopularity } from '../services/popularityService';
import OneTimeNotices from '../components/notices/OneTimeNotices';

export type MainTabsParamList = {
  Discover: undefined;
  Squad: undefined;
  Friends: undefined;
  Itinerary: undefined;
  ProfileTab: undefined;
};

export type ProfileStackParamList = {
  Profile: undefined;
  EditProfile: undefined;
};

export type FriendsStackParamList = {
  FriendsList: undefined;
  FriendMatches: { friendUid: string; friendName: string };
};

// [focused, unfocused] Ionicons per tab. A lookup rather than a nested ternary
// so adding a tab is a one-line change here instead of another arm.
const TAB_ICONS: Record<keyof MainTabsParamList, [string, string]> = {
  Discover: ['flame', 'flame-outline'],
  Squad: ['people', 'people-outline'],
  Friends: ['heart', 'heart-outline'],
  Itinerary: ['map', 'map-outline'],
  ProfileTab: ['person', 'person-outline'],
};

const Tab = createBottomTabNavigator<MainTabsParamList>();
const ProfileStack = createNativeStackNavigator<ProfileStackParamList>();
const FriendsStack = createNativeStackNavigator<FriendsStackParamList>();

function ProfileStackNavigator() {
  const { colors } = useTheme();
  return (
    <ProfileStack.Navigator
      screenOptions={{
        headerStyle: { backgroundColor: colors.background },
        headerTintColor: colors.text,
        headerTitleStyle: { fontWeight: '700' },
        headerShadowVisible: false,
        contentStyle: { backgroundColor: colors.background },
      }}
    >
      <ProfileStack.Screen
        name="Profile"
        component={ProfileScreen}
        options={{ headerShown: false }}
      />
      <ProfileStack.Screen
        name="EditProfile"
        component={EditProfileScreen}
        options={{ title: 'Edit Profile' }}
      />
    </ProfileStack.Navigator>
  );
}

function FriendsStackNavigator() {
  const { colors } = useTheme();
  return (
    <FriendsStack.Navigator
      screenOptions={{
        headerStyle: { backgroundColor: colors.background },
        headerTintColor: colors.text,
        headerTitleStyle: { fontWeight: '700' },
        headerShadowVisible: false,
        contentStyle: { backgroundColor: colors.background },
      }}
    >
      <FriendsStack.Screen
        name="FriendsList"
        component={FriendsScreen}
        options={{ headerShown: false }}
      />
      <FriendsStack.Screen
        name="FriendMatches"
        component={FriendMatchesScreen}
        options={({ route }) => ({ title: route.params.friendName })}
      />
    </FriendsStack.Navigator>
  );
}

export default function MainTabs() {
  const { colors } = useTheme();
  const { user, profile } = useAuth();
  const uid = user?.uid ?? null;
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const badge = unseenCount(useRecaps());
  const response = Notifications.useLastNotificationResponse();
  useRecapsRefresh(uid);

  // Until the map has its Check in button (slice B), automatic nights are the only
  // way visits get recorded, so ask once here as well; the shared "asked" key
  // keeps it to one ask across launch, Profile and the map.
  const [askAutoNights, setAskAutoNights] = useState(false);
  useEffect(() => {
    if (!uid) return;
    let live = true;
    const t = setTimeout(async () => {
      // The fallback build has no background permission in its manifest: this throws there.
      const available = await Location.getBackgroundPermissionsAsync().then(() => true, () => false);
      if (live && available && (await shouldAskForAutomaticNights()) && !(await automaticNightsOn())) setAskAutoNights(true);
    }, 2500); // after first-launch notices have had their turn
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [uid]);

  // Visits: flush the queue and re-register fences at launch and on every foreground.
  useEffect(() => {
    if (!uid) return;
    const run = () => onAppActive().catch((error) => console.warn('[MainTabs] visit refresh failed:', error));
    run();
    const sub = AppState.addEventListener('change', (s) => s === 'active' && run());
    return () => sub.remove();
  }, [uid]);

  // The background tasks read hides from the device, not from the profile.
  // Re-applied to the fences too: after a sign-in, or a hide made on another
  // phone, the venue list may have been built before this profile arrived.
  // Keyed on content: every profile snapshot is a new object, and re-registering
  // fences on each one would keep firing their initial Enter events.
  const hiddenKey = profile ? JSON.stringify(profile.recapHidden ?? {}) : null;
  useEffect(() => {
    if (hiddenKey === null) return;
    saveHiddenLocally(JSON.parse(hiddenKey)).then(applyHiddenToFences).catch(() => undefined);
  }, [hiddenKey]);

  // A tapped recap notification opens its card once, on cold and warm starts.
  useEffect(() => {
    const data = response?.notification.request.content.data as { type?: string; nightKey?: string; period?: string } | undefined;
    const story: RootStackParamList['Story'] | null =
      data?.type === 'night' && data.nightKey ? { kind: 'night' as const, id: data.nightKey }
      : (data?.type === 'month' || data?.type === 'year') && data.period ? { kind: data.type, id: data.period }
      : null;
    if (!story) return; // other notification types aren't ours to clear
    Notifications.clearLastNotificationResponseAsync().catch(() => undefined);
    navigation.navigate('Story', story);
  }, [response, navigation]);

  // The taste store follows the signed-in user; the deck's remote config and
  // popularity scores warm up here so the first deck build has them.
  useEffect(() => {
    tasteStore.start(uid);
    if (uid) {
      loadDeckConfig().catch((error) => console.warn('[MainTabs] deck config load failed:', error));
      loadPopularity().catch((error) => console.warn('[MainTabs] popularity load failed:', error));
    }
    return () => tasteStore.start(null);
  }, [uid]);

  return (
    <>
    <Tab.Navigator
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarActiveTintColor: colors.primaryText,
        tabBarInactiveTintColor: colors.textFaint,
        tabBarLabelStyle: { fontSize: 11, fontWeight: '600' },
        // Absolute + translucent: the swipe deck's imagery extends behind the
        // bar while interactive content pads itself above it via
        // useBottomTabBarHeight().
        tabBarStyle: {
          position: 'absolute',
          backgroundColor: colors.tabBarBg,
          borderTopColor: colors.border,
          borderTopWidth: 1,
        },
        tabBarIcon: ({ color, size, focused }) => {
          const [active, inactive] = TAB_ICONS[route.name];
          return (
            <Ionicons
              name={(focused ? active : inactive) as never}
              size={size}
              color={color}
            />
          );
        },
      })}
    >
      <Tab.Screen name="Discover" component={SwipeScreen} />
      <Tab.Screen name="Squad" component={SquadScreen} />
      <Tab.Screen name="Friends" component={FriendsStackNavigator} />
      <Tab.Screen name="Itinerary" component={ItineraryScreen} />
      <Tab.Screen
        name="ProfileTab"
        component={ProfileStackNavigator}
        options={{ title: 'Profile', tabBarBadge: badge > 0 ? badge : undefined }}
      />
    </Tab.Navigator>
    <OneTimeNotices />
    <WrappedLocationSheet visible={askAutoNights} onDone={() => setAskAutoNights(false)} />
    </>
  );
}
