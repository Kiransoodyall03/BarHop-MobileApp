import React, { useEffect } from 'react';
import { AppState } from 'react-native';
import * as Notifications from 'expo-notifications';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from './AppNavigator';
import { applyHiddenToFences, onAppActive, saveHiddenLocally } from '../services/visitService';
import { scheduleWeekendNudges } from '../services/pushService';
import { notificationTarget } from '../utils/notifications';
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
import NotificationSettingsScreen from '../screens/profile/NotificationSettingsScreen';
import WrappedSettingsScreen from '../screens/profile/WrappedSettingsScreen';
import AccountSettingsScreen from '../screens/profile/AccountSettingsScreen';
import { useTheme } from '../theme/ThemeContext';
import { useAuth } from '../context/AuthContext';
import { useFriends } from '../context/FriendsContext';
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
  NotificationSettings: undefined;
  WrappedSettings: undefined;
  AccountSettings: undefined;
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
      <ProfileStack.Screen name="NotificationSettings" component={NotificationSettingsScreen} options={{ title: 'Notifications' }} />
      <ProfileStack.Screen name="WrappedSettings" component={WrappedSettingsScreen} options={{ title: 'Wrapped Settings' }} />
      <ProfileStack.Screen name="AccountSettings" component={AccountSettingsScreen} options={{ title: 'Account Settings' }} />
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

  // A barhop://night/{token} link opens the link screen, which asks before linking.
  const { pendingNightToken, clearPendingNightToken } = useFriends();
  useEffect(() => {
    if (!pendingNightToken) return;
    clearPendingNightToken();
    navigation.navigate('NightLink', { token: pendingNightToken });
  }, [pendingNightToken, clearPendingNightToken, navigation]);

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

  // A tapped notification opens its screen once, on cold and warm starts.
  useEffect(() => {
    const target = notificationTarget(response?.notification.request.content.data);
    if (!target) return;
    Notifications.clearLastNotificationResponseAsync().catch(() => undefined);
    if (target.screen === 'story') navigation.navigate('Story', { kind: target.kind, id: target.id });
    else if (target.screen === 'chat') navigation.navigate('SquadChat', { squadId: target.squadId });
    else navigation.navigate('Main', { screen: target.tab });
  }, [response, navigation]);

  // Opening the app pushes the weekend reminders back, so only someone who stays away gets one.
  const weekend = profile ? profile.notify?.weekend !== false : null;
  useEffect(() => {
    if (!uid || weekend === null) return;
    scheduleWeekendNudges(weekend);
    const sub = AppState.addEventListener('change', (s) => s === 'active' && scheduleWeekendNudges(weekend));
    return () => sub.remove();
  }, [uid, weekend]);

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
    </>
  );
}
