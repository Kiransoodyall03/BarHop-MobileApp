import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useBottomTabBarHeight } from '@react-navigation/bottom-tabs';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import Avatar from '../components/Avatar';
import AddFriendModal from '../components/AddFriendModal';
import { useAuth } from '../context/AuthContext';
import { useFriends } from '../context/FriendsContext';
import { reportPerson } from '../services/memoryService';
import { updateProfile } from '../services/profileService';
import { clearSharedLikes, setNameInChips } from '../services/friendService';
import { markFriendNamingSeen } from '../components/notices/OneTimeNotices';
import { describeFirebaseError } from '../utils/firebaseErrors';
import { useTheme, useThemedStyles } from '../theme/ThemeContext';
import type { ThemeColors } from '../theme/colors';
import { friendUidOf, type FriendshipWithId } from '../types';
import type { FriendsStackParamList } from '../navigation/MainTabs';

type Props = NativeStackScreenProps<FriendsStackParamList, 'FriendsList'>;

function initialsFor(name: string): string {
  return name
    .split(' ')
    .map((part) => part[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase();
}

export default function FriendsScreen({ navigation }: Props) {
  const insets = useSafeAreaInsets();
  const tabBarHeight = useBottomTabBarHeight();
  const { user, profile } = useAuth();
  const {
    friends,
    pendingIncoming,
    pendingOutgoing,
    loading,
    matchesWith,
    accept,
    remove,
    block,
    pendingInviteCode,
    clearPendingInvite,
  } = useFriends();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const [addVisible, setAddVisible] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const sharingOn = profile?.socialDiscoveryEnabled === true;

  // An invite link opens the add sheet pre-filled rather than adding silently —
  // accepting a friend should always be a deliberate tap.
  useEffect(() => {
    if (pendingInviteCode) setAddVisible(true);
  }, [pendingInviteCode]);

  async function handleAccept(pairId: string) {
    setBusyId(pairId);
    try {
      await accept(pairId);
    } catch (error) {
      console.warn('[FriendsScreen] accept failed:', error);
      Alert.alert(
        'Could not accept',
        describeFirebaseError(error, 'Check your connection and try again.')
      );
    } finally {
      setBusyId(null);
    }
  }

  function handleRemove(friendship: FriendshipWithId, name: string) {
    Alert.alert(`Remove ${name}?`, 'You’ll both stop seeing each other’s matches.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          try {
            await remove(friendship.id);
          } catch (error) {
            console.warn('[FriendsScreen] remove failed:', error);
          }
        },
      },
    ]);
  }

  function report(theirUid: string, name: string) {
    if (!user) return;
    reportPerson(theirUid, name, user.uid).then(
      () => Alert.alert('Thanks for telling us', 'We review reported people. Block this person to stop hearing from them now.'),
      (e) =>
        // One report per person, so the rules refuse a second.
        (e as { code?: string }).code === 'permission-denied'
          ? Alert.alert("We couldn't add this report", 'You may have already reported this person.')
          : Alert.alert('Could not send the report', describeFirebaseError(e, 'Try again in a moment.'))
    );
  }

  const confirmBlock = (theirUid: string, name: string) =>
    Alert.alert(
      `Block ${name}?`,
      "You won't see their messages or photos, and they can't send you friend requests. This also ends any friendship or night link, and removes them from squads you host.",
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Block',
          style: 'destructive',
          onPress: () => {
            block(theirUid).catch((e) => Alert.alert('Could not block', describeFirebaseError(e, 'Try again in a moment.')));
          },
        },
      ]
    );

  const openPersonMenu = (theirUid: string, name: string) =>
    Alert.alert(name, undefined, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Report person', onPress: () => report(theirUid, name) },
      { text: 'Block', style: 'destructive', onPress: () => confirmBlock(theirUid, name) },
    ]);

  async function handleToggleSharing() {
    if (!user) return;
    const next = !sharingOn;
    try {
      await updateProfile(user.uid, { socialDiscoveryEnabled: next });
      // Turning it off retracts what was already shared, rather than just
      // stopping new writes — otherwise past likes stay visible forever.
      if (!next) await clearSharedLikes(user.uid);
      // Turning it on under the subtitle's naming wording is the
      // acknowledgement, so chips may name this user. Best effort: unnamed is the safe side.
      if (next) {
        void markFriendNamingSeen(user.uid);
        setNameInChips(user.uid).catch((error) =>
          console.warn('[FriendsScreen] nameInChips write failed:', error)
        );
      }
    } catch (error) {
      console.warn('[FriendsScreen] sharing toggle failed:', error);
      Alert.alert(
        'Could not update',
        describeFirebaseError(error, 'Check your connection and try again.')
      );
    }
  }

  return (
    <>
      <ScrollView
        style={styles.container}
        contentContainerStyle={{
          paddingTop: insets.top + 20,
          paddingBottom: tabBarHeight + 24,
        }}
      >
        <View style={styles.header}>
          <Text style={styles.title}>Friends</Text>
          <Pressable style={styles.addButton} onPress={() => setAddVisible(true)}>
            <Ionicons name="person-add" size={16} color={colors.onPrimary} />
            <Text style={styles.addButtonText}>Add</Text>
          </Pressable>
        </View>

        {/* Opt-in gate. Matching is off until the user explicitly turns it on —
            sharing what you swiped is a choice, not a default. */}
        <Pressable style={styles.shareCard} onPress={handleToggleSharing}>
          <Ionicons
            name={sharingOn ? 'shield-checkmark' : 'shield-outline'}
            size={22}
            color={sharingOn ? colors.like : colors.textMuted}
          />
          <View style={styles.shareBody}>
            <Text style={styles.shareTitle}>Match with friends</Text>
            <Text style={styles.shareSubtitle}>
              {sharingOn
                ? 'Friends who also share see places you liked, with your first name.'
                : 'Turn on to compare your solo likes with friends. Friends who also share will see places you liked, with your first name.'}
            </Text>
          </View>
          <View style={[styles.toggle, sharingOn && styles.toggleOn]}>
            <View style={[styles.knob, sharingOn && styles.knobOn]} />
          </View>
        </Pressable>

        {loading ? (
          <View style={styles.empty}>
            <ActivityIndicator color={colors.primaryText} />
          </View>
        ) : (
          <>
            {pendingIncoming.length > 0 && (
              <View style={styles.section}>
                <Text style={styles.sectionLabel}>Requests</Text>
                {pendingIncoming.map((friendship) => {
                  const otherUid = friendUidOf(friendship, user?.uid ?? '');
                  const name = friendship.profiles?.[otherUid]?.displayName ?? 'BarHop user';
                  return (
                    <View key={friendship.id} style={styles.row}>
                      <Avatar
                        photoURL={friendship.profiles?.[otherUid]?.photoURL}
                        initials={initialsFor(name)}
                        seed={otherUid}
                        size={44}
                      />
                      <Text style={styles.name} numberOfLines={1}>
                        {name}
                      </Text>
                      {busyId === friendship.id ? (
                        <ActivityIndicator size="small" color={colors.primaryText} />
                      ) : (
                        <>
                          <Pressable
                            style={styles.acceptButton}
                            onPress={() => handleAccept(friendship.id)}
                          >
                            <Text style={styles.acceptText}>Accept</Text>
                          </Pressable>
                          <Pressable onPress={() => remove(friendship.id)} hitSlop={8}>
                            <Ionicons name="close" size={20} color={colors.textFaint} />
                          </Pressable>
                          <Pressable
                            onPress={() => openPersonMenu(otherUid, name)}
                            hitSlop={8}
                            accessibilityRole="button"
                            accessibilityLabel={`${name}, report or block`}
                          >
                            <Ionicons name="ellipsis-horizontal" size={20} color={colors.textMuted} />
                          </Pressable>
                        </>
                      )}
                    </View>
                  );
                })}
              </View>
            )}

            <View style={styles.section}>
              <Text style={styles.sectionLabel}>
                {friends.length > 0 ? `${friends.length} friends` : 'Your friends'}
              </Text>

              {friends.length === 0 ? (
                <View style={styles.empty}>
                  <Text style={styles.emptyTitle}>No friends yet</Text>
                  <Text style={styles.emptyText}>
                    Share your code and you’ll start matching on the places you both
                    swipe right on.
                  </Text>
                </View>
              ) : (
                friends.map((friendship) => {
                  const otherUid = friendUidOf(friendship, user?.uid ?? '');
                  const name = friendship.profiles?.[otherUid]?.displayName ?? 'BarHop user';
                  const matchCount = matchesWith(otherUid).length;
                  return (
                    <View key={friendship.id} style={styles.row}>
                      <Pressable
                        style={styles.friendTap}
                        onPress={() =>
                          navigation.navigate('FriendMatches', {
                            friendUid: otherUid,
                            friendName: name,
                          })
                        }
                        onLongPress={() => handleRemove(friendship, name)}
                      >
                        <Avatar
                          photoURL={friendship.profiles?.[otherUid]?.photoURL}
                          initials={initialsFor(name)}
                          seed={otherUid}
                          size={44}
                        />
                        <View style={styles.rowBody}>
                          <Text style={styles.name} numberOfLines={1}>
                            {name}
                          </Text>
                          <Text style={styles.matchCount}>
                            {!sharingOn
                              ? 'Matching off'
                              : matchCount > 0
                                ? `${matchCount} match${matchCount === 1 ? '' : 'es'}`
                                : 'No matches yet'}
                          </Text>
                        </View>
                        <Ionicons name="chevron-forward" size={18} color={colors.textFaint} />
                      </Pressable>
                      <Pressable
                        onPress={() => openPersonMenu(otherUid, name)}
                        hitSlop={8}
                        accessibilityRole="button"
                        accessibilityLabel={`${name}, report or block`}
                      >
                        <Ionicons name="ellipsis-horizontal" size={20} color={colors.textMuted} />
                      </Pressable>
                    </View>
                  );
                })
              )}
            </View>

            {pendingOutgoing.length > 0 && (
              <View style={styles.section}>
                <Text style={styles.sectionLabel}>Sent</Text>
                {pendingOutgoing.map((friendship) => {
                  const otherUid = friendUidOf(friendship, user?.uid ?? '');
                  return (
                    <View key={friendship.id} style={styles.row}>
                      <Avatar initials="?" seed={otherUid} size={44} />
                      <Text style={styles.pendingName} numberOfLines={1}>
                        Waiting to be accepted
                      </Text>
                      <Pressable onPress={() => remove(friendship.id)} hitSlop={8}>
                        <Text style={styles.cancelText}>Cancel</Text>
                      </Pressable>
                    </View>
                  );
                })}
              </View>
            )}
          </>
        )}
      </ScrollView>

      <AddFriendModal
        visible={addVisible}
        initialCode={pendingInviteCode}
        onClose={() => {
          setAddVisible(false);
          clearPendingInvite();
        }}
      />
    </>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 20,
      marginBottom: 16,
    },
    title: { color: colors.text, fontSize: 28, fontWeight: '800' },
    addButton: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      backgroundColor: colors.primary,
      borderRadius: 999,
      paddingHorizontal: 14,
      paddingVertical: 8,
    },
    addButtonText: { color: colors.onPrimary, fontSize: 14, fontWeight: '700' },

    shareCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: 18,
      marginHorizontal: 20,
      padding: 16,
    },
    shareBody: { flex: 1 },
    shareTitle: { color: colors.text, fontSize: 15, fontWeight: '700' },
    shareSubtitle: { color: colors.textMuted, fontSize: 12, lineHeight: 17, marginTop: 3 },
    toggle: {
      width: 44,
      height: 26,
      borderRadius: 13,
      backgroundColor: colors.surfaceLight,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 2,
      justifyContent: 'center',
    },
    toggleOn: { backgroundColor: colors.chipActiveBg, borderColor: colors.like },
    knob: {
      width: 20,
      height: 20,
      borderRadius: 10,
      backgroundColor: colors.textFaint,
    },
    knobOn: { backgroundColor: colors.like, alignSelf: 'flex-end' },

    section: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: 18,
      marginHorizontal: 20,
      marginTop: 18,
      paddingHorizontal: 16,
      paddingVertical: 14,
    },
    sectionLabel: {
      color: colors.textFaint,
      fontSize: 11,
      fontWeight: '800',
      letterSpacing: 1,
      textTransform: 'uppercase',
      marginBottom: 10,
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingVertical: 8,
    },
    friendTap: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 },
    rowBody: { flex: 1 },
    name: { color: colors.text, fontSize: 16, fontWeight: '600', flex: 1 },
    pendingName: { color: colors.textMuted, fontSize: 14, flex: 1 },
    matchCount: { color: colors.textMuted, fontSize: 12, marginTop: 2 },
    acceptButton: {
      backgroundColor: colors.primary,
      borderRadius: 999,
      paddingHorizontal: 14,
      paddingVertical: 7,
    },
    acceptText: { color: colors.onPrimary, fontSize: 13, fontWeight: '700' },
    cancelText: { color: colors.textMuted, fontSize: 13, fontWeight: '600' },

    empty: { alignItems: 'center', paddingVertical: 28, paddingHorizontal: 12 },
    emptyTitle: { color: colors.text, fontSize: 16, fontWeight: '700' },
    emptyText: {
      color: colors.textMuted,
      fontSize: 13,
      lineHeight: 19,
      textAlign: 'center',
      marginTop: 6,
    },
  });
