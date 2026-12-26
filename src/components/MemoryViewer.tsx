// One photo, full screen, inside VenueMemoriesSheet's modal
// (MEMORY_MAP_WRAPPED_PLAN.md, steps 10, 11, 13). Other people's photos get
// Report and Block; only their public ones get the heart and Add friend. Your
// own get Share, who can see it, and Delete.
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import * as WebBrowser from 'expo-web-browser';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withSpring, withTiming } from 'react-native-reanimated';
import Avatar from './Avatar';
import ChipSelect from './form/ChipSelect';
import { useFriends } from '../context/FriendsContext';
import { FriendRequestError } from '../services/friendService';
import {
  VISIBILITY_OPTIONS,
  deleteMemory,
  likedByMe,
  listenToVerified,
  reportMemory,
  setLiked,
  setVisibility,
  startVerification,
  type Memory,
  type Visibility,
} from '../services/memoryService';
import { useThemedStyles } from '../theme/ThemeContext';
import { inkScrim, type ThemeColors } from '../theme/colors';
import { describeFirebaseError } from '../utils/firebaseErrors';
import { toDate } from '../utils/timestamps';
import { LIVE } from '../utils/liveFeatures';

interface MemoryViewerProps {
  memory: Memory;
  uid: string;
  /** The active squad, or null. Moving a photo to Squad needs one. */
  squadId: string | null;
  onClose: () => void;
  onShare: () => void;
}

const REPORT_REASONS = ['Nudity or sexual content', 'Hate or harassment', 'Someone in it did not agree', 'Violence or drugs', 'Something else'];

export default function MemoryViewer({ memory, uid, squadId, onClose, onShare }: MemoryViewerProps) {
  const styles = useThemedStyles(createStyles);
  const insets = useSafeAreaInsets();
  const { friends, pendingIncoming, pendingOutgoing, addFriendByUid, block } = useFriends();
  const [swapped, setSwapped] = useState(false);
  const [liked, setLikedState] = useState<boolean | null>(null);
  const [iAmVerified, setIAmVerified] = useState<boolean | null>(null);
  const [theyAreVerified, setTheyAreVerified] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [busy, setBusy] = useState(false);

  const { id, ownerId, ownerName } = memory;
  const mine = ownerId === uid;
  const likeable = !mine && memory.visibility === 'public';
  const connected = [...friends, ...pendingIncoming, ...pendingOutgoing].some((f) => f.users.includes(ownerId));

  useEffect(() => {
    if (!likeable) return;
    let live = true;
    likedByMe(id, uid).then((v) => live && setLikedState(v), () => undefined);
    const stops = [listenToVerified(uid, setIAmVerified), listenToVerified(ownerId, setTheyAreVerified)];
    return () => {
      live = false;
      for (const stop of stops) stop();
    };
  }, [likeable, id, uid, ownerId]);

  async function run(action: () => Promise<unknown>, failure: string) {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      console.warn('[MemoryViewer]', failure, error);
      Alert.alert(failure, error instanceof FriendRequestError ? error.message : describeFirebaseError(error, 'Try again in a moment.'));
    } finally {
      setBusy(false);
    }
  }

  const pop = useSharedValue(1);
  const heart = useAnimatedStyle(() => ({ transform: [{ scale: pop.value }] }));

  const toggleLike = () =>
    run(async () => {
      const next = !liked;
      setLikedState(next);
      if (next) pop.value = withSequence(withTiming(1.25, { duration: 110 }), withSpring(1, { damping: 7, stiffness: 220 }));
      try {
        await setLiked(id, uid, next);
      } catch (error) {
        if ((error as { code?: string }).code === 'deadline-exceeded') return; // still queued: it lands when the signal returns
        setLikedState(!next);
        throw error;
      }
    }, 'Could not save your like');

  const addFriend = () =>
    run(async () => {
      await addFriendByUid(ownerId);
      Alert.alert('Request sent', `${ownerName} will see it in Friends.`);
    }, 'Could not send the request');

  const verify = () =>
    run(async () => {
      const url = await startVerification();
      if (url) await WebBrowser.openBrowserAsync(url);
    }, 'Could not start verification');

  const report = (reason: string) =>
    run(async () => {
      setReporting(false);
      try {
        await reportMemory(id, uid, reason);
      } catch (error) {
        // One report per person per photo, so the rules refuse a second.
        if ((error as { code?: string }).code !== 'permission-denied') throw error;
        Alert.alert("We couldn't add this report", 'You may have already reported this photo.');
        return;
      }
      Alert.alert('Thanks for telling us', 'Photos that several people report are hidden and reviewed. Block this person to stop seeing them now.');
    }, 'Could not send the report');

  function confirmBlock() {
    Alert.alert(`Block ${ownerName}?`, "You won't see their photos, and they can't send you friend requests. This also ends any friendship or night link, and removes them from squads you host.", [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Block', style: 'destructive', onPress: () => run(() => block(ownerId), 'Could not block') }, // the photo leaves the list, which closes this
    ]);
  }

  function confirmDelete() {
    Alert.alert('Delete this photo?', "This can't be undone.", [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => run(() => deleteMemory(uid, id), 'Could not delete') },
    ]);
  }

  const posted = toDate(memory.createdAt);
  const [big, small] = swapped ? [memory.frontUrl, memory.backUrl] : [memory.backUrl, memory.frontUrl];

  return (
    <View style={styles.root} accessibilityViewIsModal>
      {/* The photo's own colours fill the screen behind it. */}
      <Image source={{ uri: big }} style={StyleSheet.absoluteFill} contentFit="cover" blurRadius={40} transition={200} />
      <View style={[StyleSheet.absoluteFill, styles.dusk]} />
      <View style={[styles.top, { paddingTop: insets.top + 10 }]}>
        <Avatar photoURL={memory.ownerPhoto} initials={ownerName.slice(0, 1).toUpperCase()} seed={ownerId} size={42} />
        <View style={styles.who}>
          <Text style={styles.name} numberOfLines={1}>{mine ? 'You' : ownerName}</Text>
          <Text style={styles.meta} numberOfLines={1}>
            {memory.venueName}
            {posted ? ` · ${posted.toLocaleDateString('en-ZA', { day: 'numeric', month: 'short' })}` : ''}
          </Text>
        </View>
        {busy ? <ActivityIndicator color="#FFFFFF" /> : null}
        <Pressable onPress={onClose} hitSlop={12} accessibilityRole="button" accessibilityLabel="Close photo">
          <Ionicons name="close" size={28} color="#FFFFFF" />
        </Pressable>
      </View>

      <View style={styles.photo}>
        <Image source={{ uri: big }} style={StyleSheet.absoluteFill} contentFit="contain" transition={150} accessibilityLabel={`Photo at ${memory.venueName}`} />
        <Pressable style={styles.inset} onPress={() => setSwapped((s) => !s)} accessibilityRole="button" accessibilityLabel="Swap the two photos">
          <Image source={{ uri: small }} style={StyleSheet.absoluteFill} contentFit="cover" />
        </Pressable>
      </View>

      <ScrollView style={styles.actions} contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 16 }}>
        {reporting ? (
          <>
            <Text style={styles.name}>What's wrong with it?</Text>
            {REPORT_REASONS.map((reason) => (
              <Pressable key={reason} style={styles.reason} onPress={() => report(reason)} accessibilityRole="button">
                <Text style={styles.reasonText}>{reason}</Text>
              </Pressable>
            ))}
            <Pressable style={styles.reason} onPress={() => setReporting(false)} accessibilityRole="button">
              <Text style={styles.meta}>Cancel</Text>
            </Pressable>
          </>
        ) : mine ? (
          <>
            {memory.hidden ? <Text style={styles.warning}>Hidden after reports. Other people can't see it.</Text> : null}
            <Text style={styles.label}>
              Who can see it{memory.likeCount ? ` · ${memory.likeCount} ${memory.likeCount === 1 ? 'like' : 'likes'}` : ''}
            </Text>
            <ChipSelect
              options={VISIBILITY_OPTIONS.filter((o) => o.value !== 'squad' || squadId || memory.visibility === 'squad')}
              selected={memory.visibility}
              onToggle={(v) => !busy && run(() => setVisibility(memory, v as Visibility, squadId), 'Could not change who sees it')}
            />
            <View style={styles.row}>
              {memory.visibility !== 'private' && !memory.hidden ? (
                <Action icon="share-social-outline" label="Share" onPress={onShare} disabled={busy} styles={styles} />
              ) : null}
              <Action icon="trash-outline" label="Delete" onPress={confirmDelete} disabled={busy} styles={styles} />
            </View>
          </>
        ) : (
          <>
            {likeable ? (
              <View style={[styles.row, styles.main]}>
                <Animated.View style={heart}>
                  <Action
                    icon={liked ? 'heart' : 'heart-outline'}
                    label={String(memory.likeCount ?? 0)}
                    accessibilityLabel={`${liked ? 'Unlike' : 'Like'}, ${memory.likeCount ?? 0} likes`}
                    onPress={toggleLike}
                    disabled={busy || liked === null}
                    kind={liked ? 'on' : 'big'}
                    styles={styles}
                  />
                </Animated.View>
                {!connected && iAmVerified && theyAreVerified ? (
                  <Action icon="person-add-outline" label="Add friend" onPress={addFriend} disabled={busy} kind="big" styles={styles} />
                ) : null}
                {LIVE.verify && !connected && iAmVerified === false ? (
                  <Action icon="shield-checkmark-outline" label="Verify to connect" onPress={verify} disabled={busy} kind="big" styles={styles} />
                ) : null}
              </View>
            ) : null}
            <View style={styles.row}>
              <Action icon="flag-outline" label="Report" onPress={() => setReporting(true)} disabled={busy} kind="quiet" styles={styles} />
              <Action icon="ban-outline" label="Block" onPress={confirmBlock} disabled={busy} kind="quiet" styles={styles} />
            </View>
          </>
        )}
      </ScrollView>
    </View>
  );
}

function Action({ icon, label, accessibilityLabel, onPress, disabled, kind, styles }: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  accessibilityLabel?: string;
  onPress: () => void;
  disabled?: boolean;
  kind?: 'big' | 'on' | 'quiet';
  styles: ReturnType<typeof createStyles>;
}) {
  const large = kind === 'big' || kind === 'on';
  const ink = kind === 'on' ? '#000000' : '#FFFFFF';
  return (
    <Pressable
      style={[styles.action, large && styles.big, kind === 'on' && styles.on, kind === 'quiet' && styles.quiet, disabled && styles.dim]}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
    >
      <Ionicons name={icon} size={large ? 25 : kind === 'quiet' ? 16 : 20} color={ink} />
      <Text style={[styles.actionText, { color: ink }, large && styles.bigText]}>{label}</Text>
    </Pressable>
  );
}

// Black in both themes, like the story screen: the photo leads.
const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    root: { ...StyleSheet.absoluteFillObject, backgroundColor: '#000000' },
    dusk: { backgroundColor: inkScrim(0.62) },
    top: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingBottom: 10 },
    who: { flex: 1 },
    name: { color: '#FFFFFF', fontSize: 18, fontWeight: '800' },
    meta: { color: '#D9D9D9', fontSize: 13, marginTop: 2 },
    label: { color: '#D9D9D9', fontSize: 14, fontWeight: '600', marginBottom: 10 },
    photo: { flex: 1 },
    inset: {
      position: 'absolute',
      top: 12,
      left: 12,
      width: 112,
      height: 149,
      borderRadius: 18,
      borderWidth: 3,
      transform: [{ rotate: '-4deg' }],
      borderColor: '#FFFFFF',
      overflow: 'hidden',
      backgroundColor: '#000000',
    },
    actions: { flexGrow: 0, maxHeight: '45%', backgroundColor: inkScrim(0.45) },
    row: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
    action: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
      minHeight: 44,
      paddingHorizontal: 14,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: '#555555',
      backgroundColor: '#262626',
    },
    main: { marginBottom: 8 },
    big: { minHeight: 54, paddingHorizontal: 20 },
    bigText: { fontSize: 17, fontWeight: '900' },
    on: { backgroundColor: colors.primary, borderColor: colors.primary },
    quiet: { backgroundColor: 'transparent', borderColor: 'transparent', paddingHorizontal: 8 },
    actionText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
    reason: { paddingVertical: 13 },
    reasonText: { color: '#FFFFFF', fontSize: 15, fontWeight: '600' },
    warning: { color: '#FFFFFF', backgroundColor: '#262626', borderLeftWidth: 4, borderLeftColor: colors.primary, padding: 10, marginBottom: 14 },
    dim: { opacity: 0.5 },
  });
