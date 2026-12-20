// Memory Map camera (MEMORY_MAP_WRAPPED_PLAN.md, step 9): the back shot, then
// the front shot, then who can see it. In-app only: no gallery and no retake.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, Image, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { useIsFocused } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import type { RootStackParamList } from '../navigation/AppNavigator';
import ChipSelect from '../components/form/ChipSelect';
import { useAuth } from '../context/AuthContext';
import { useSquad } from '../context/SquadContext';
import { nightKeyOf } from '../deck/time';
import { snapshotOf } from '../services/friendService';
import { VISIBILITY_OPTIONS, discardPost, newMemoryId, postMemory, type Visibility } from '../services/memoryService';
import { visitsTonight, type VisitTonight } from '../services/visitService';
import { useTheme, useThemedStyles } from '../theme/ThemeContext';
import { inkScrim, type ThemeColors } from '../theme/colors';
import { describeFirebaseError } from '../utils/firebaseErrors';
import type { People } from '../utils/wrappedPhotos';

type Props = NativeStackScreenProps<RootStackParamList, 'Capture'>;

const PEOPLE_OPTIONS = [
  { value: 'solo', label: 'Just me' },
  { value: 'crew', label: 'With my crew' },
];

export default function CaptureScreen({ navigation, route }: Props) {
  const { venueKey } = route.params;
  const { user, profile } = useAuth();
  const { squadId, isInSquad } = useSquad();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const insets = useSafeAreaInsets();
  const isFocused = useIsFocused();
  const [permission, requestPermission, getPermission] = useCameraPermissions();

  const camera = useRef<CameraView>(null);
  const [visit, setVisit] = useState<VisitTonight | null>(null);
  const [ready, setReady] = useState(false);
  const [shooting, setShooting] = useState(false);
  const [backUri, setBackUri] = useState<string | null>(null);
  const [frontUri, setFrontUri] = useState<string | null>(null);
  const [people, setPeople] = useState<People | null>(null);
  const [visibility, setVisibility] = useState<Visibility>('friends');
  const [posting, setPosting] = useState(false);
  // Kept across retries, so a retry can't post twice. `attempted` is
  // what a failed try used: its files, or even its post, may already be online.
  const memoryId = useRef(newMemoryId());
  const attempted = useRef<{ visibility: Visibility; people: People } | null>(null);
  const inFlight = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    visitsTonight().then((visits) => {
      const here = visits.find((v) => v.venueKey === venueKey);
      if (here) setVisit(here);
      else {
        Alert.alert('Check in first', 'Photos unlock 15 minutes after you check in at a venue.');
        navigation.goBack();
      }
    });
  }, [venueKey, navigation]);

  // Access granted in Settings: the hook only reads it once, on mount.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') getPermission().catch(() => undefined);
    });
    return () => sub.remove();
  }, [getPermission]);

  // iOS doesn't report the camera as ready again after a flip; Android does.
  useEffect(() => {
    if (!backUri || Platform.OS !== 'ios') return;
    const timer = setTimeout(() => setReady(true), 800);
    return () => clearTimeout(timer);
  }, [backUri]);

  async function shoot() {
    if (!ready || shooting) return;
    setShooting(true);
    try {
      const shot = await camera.current?.takePictureAsync({ quality: 0.9 });
      if (!shot) return;
      if (backUri) setFrontUri(shot.uri);
      else {
        setReady(false);
        setBackUri(shot.uri);
      }
    } catch (error) {
      console.warn('[CaptureScreen] photo failed:', error);
      Alert.alert('That photo failed', 'Try again.');
    } finally {
      setShooting(false);
    }
  }

  // Clears up after a failed try: its files may be online without a post.
  const uid = user?.uid;
  const dropAttempt = useCallback(() => {
    if (!attempted.current || !uid) return;
    discardPost(uid, memoryId.current, attempted.current.visibility);
    attempted.current = null;
    memoryId.current = newMemoryId();
  }, [uid]);

  // Leaving (Cancel or the back button) discards. An upload still running is left to finish.
  const cancel = () => navigation.goBack();
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (!inFlight.current) dropAttempt();
    };
  }, [dropAttempt]);

  async function post() {
    if (!user || !visit || !backUri || !frontUri || !people) return;
    if (attempted.current?.visibility !== visibility || attempted.current.people !== people) dropAttempt();
    attempted.current = { visibility, people };
    inFlight.current = true;
    setPosting(true);
    try {
      await postMemory({
        id: memoryId.current,
        uid: user.uid,
        owner: snapshotOf(profile),
        venueKey,
        venueName: visit.venueName,
        nightKey: nightKeyOf(visit.arrivedAt),
        backUri,
        frontUri,
        visibility,
        squadId: isInSquad ? squadId : null,
        people,
      });
      attempted.current = null;
      inFlight.current = false;
      if (mounted.current) navigation.goBack();
    } catch (error) {
      console.warn('[CaptureScreen] post failed:', error);
      inFlight.current = false;
      setPosting(false);
      Alert.alert('Not posted yet', `${describeFirebaseError(error, 'The upload failed.')} Your photos are still here.`, [
        { text: 'Not now', style: 'cancel', onPress: () => !mounted.current && dropAttempt() },
        { text: 'Retry', onPress: post },
      ], { cancelable: false });
    }
  }

  if (backUri && frontUri) {
    return (
      <ScrollView style={styles.review} contentContainerStyle={{ padding: 20, paddingTop: insets.top + 12, paddingBottom: insets.bottom + 24 }}>
        <View style={styles.preview}>
          <Image source={{ uri: backUri }} style={StyleSheet.absoluteFill} resizeMode="cover" accessibilityLabel="Your back camera photo" />
          <Image source={{ uri: frontUri }} style={styles.inset} accessibilityLabel="Your front camera photo" />
        </View>
        <Text style={styles.venue}>{visit?.venueName}</Text>
        <ChipSelect label="Who's in it?" options={PEOPLE_OPTIONS} selected={people} onToggle={(v) => !posting && setPeople(v as People)} />
        <ChipSelect
          label="Who can see it?"
          options={VISIBILITY_OPTIONS.filter((o) => o.value !== 'squad' || isInSquad)}
          selected={visibility}
          onToggle={(v) => !posting && setVisibility(v as Visibility)}
        />
        <Text style={styles.hint}>{VISIBILITY_OPTIONS.find((o) => o.value === visibility)?.hint}</Text>
        <Pressable
          style={({ pressed }) => [styles.primary, (pressed || !people || posting) && styles.dim]}
          onPress={post}
          disabled={!people || posting}
          accessibilityRole="button"
        >
          {posting ? <ActivityIndicator color={colors.onPrimary} /> : <Text style={styles.primaryText}>{people ? 'Post' : "Pick who's in it to post"}</Text>}
        </Pressable>
        <Pressable style={styles.secondary} onPress={cancel} disabled={posting} accessibilityRole="button">
          <Text style={[styles.secondaryText, posting && styles.dim]}>Cancel and discard both photos</Text>
        </Pressable>
      </ScrollView>
    );
  }

  if (!permission) return <View style={styles.camera} />;
  if (!permission.granted) {
    return (
      <View style={[styles.review, styles.center]}>
        <Text style={styles.venue}>Camera access needed</Text>
        <Text style={[styles.hint, styles.centerText]}>BarHop uses your camera to take photos at the venue you're at.</Text>
        <Pressable
          style={styles.primary}
          onPress={() => (permission.canAskAgain ? requestPermission() : Linking.openSettings())}
          accessibilityRole="button"
        >
          <Text style={styles.primaryText}>{permission.canAskAgain ? 'Allow camera' : 'Open Settings'}</Text>
        </Pressable>
        <Pressable style={styles.secondary} onPress={cancel} accessibilityRole="button">
          <Text style={styles.secondaryText}>Not now</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.camera}>
      {/* Only one preview can run at a time, so it goes away when the screen loses focus. */}
      {isFocused && (
        <CameraView
          ref={camera}
          style={StyleSheet.absoluteFill}
          facing={backUri ? 'front' : 'back'}
          onCameraReady={() => setReady(true)}
          onMountError={(event) => Alert.alert('The camera did not start', event.message)}
        />
      )}
      <View style={[styles.top, { top: insets.top + 12 }]}>
        <Pressable onPress={cancel} hitSlop={12} accessibilityRole="button" accessibilityLabel="Cancel">
          <Ionicons name="close" size={30} color="#FFFFFF" />
        </Pressable>
        <Text style={styles.step}>{backUri ? 'Now you. One shot, no retakes.' : `${visit?.venueName ?? ''}: the scene first`}</Text>
      </View>
      <Pressable
        style={[styles.shutter, { bottom: insets.bottom + 36 }, (!ready || shooting) && styles.dim]}
        onPress={shoot}
        disabled={!ready || shooting}
        accessibilityRole="button"
        accessibilityLabel={backUri ? 'Take the front photo' : 'Take the back photo'}
      />
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    camera: { flex: 1, backgroundColor: '#000000' },
    top: { position: 'absolute', left: 16, right: 16, flexDirection: 'row', alignItems: 'center', gap: 12 },
    step: {
      flexShrink: 1,
      color: '#FFFFFF',
      fontSize: 15,
      fontWeight: '700',
      backgroundColor: inkScrim(0.55),
      borderRadius: 12,
      overflow: 'hidden',
      paddingHorizontal: 12,
      paddingVertical: 6,
    },
    shutter: {
      position: 'absolute',
      alignSelf: 'center',
      width: 76,
      height: 76,
      borderRadius: 38,
      borderWidth: 6,
      borderColor: '#FFFFFF',
      backgroundColor: 'rgba(255, 255, 255, 0.3)',
    },
    review: { flex: 1, backgroundColor: colors.background },
    center: { alignItems: 'center', justifyContent: 'center', padding: 28 },
    centerText: { textAlign: 'center' },
    preview: { width: '100%', aspectRatio: 3 / 4, borderRadius: 20, overflow: 'hidden', backgroundColor: colors.surface },
    inset: { position: 'absolute', top: 12, left: 12, width: '30%', aspectRatio: 3 / 4, borderRadius: 12, borderWidth: 2, borderColor: '#000000' },
    venue: { color: colors.text, fontSize: 20, fontWeight: '800', marginVertical: 14 },
    hint: { color: colors.textMuted, fontSize: 14, lineHeight: 20, marginBottom: 18 },
    primary: { backgroundColor: colors.primary, borderRadius: 14, paddingVertical: 14, paddingHorizontal: 24, alignItems: 'center' },
    primaryText: { color: colors.onPrimary, fontSize: 16, fontWeight: '800' },
    secondary: { paddingVertical: 14, alignItems: 'center', marginTop: 6 },
    secondaryText: { color: colors.textMuted, fontSize: 15, fontWeight: '600' },
    dim: { opacity: 0.5 },
  });
