// Link my night (MEMORY_MAP_WRAPPED_PLAN.md, step 14): show or scan a QR code
// to see each other's photos from tonight.
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import QRCode from 'react-native-qrcode-svg';
import { useIsFocused } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import type { RootStackParamList } from '../navigation/AppNavigator';
import { useAuth } from '../context/AuthContext';
import { useFriends } from '../context/FriendsContext';
import { nightKeyOf } from '../deck/time';
import {
  NightLinkError,
  acceptNightInvite,
  createNightInvite,
  listenToNightLinks,
  nightTokenFrom,
  nightUrlFor,
  unlinkNight,
  type NightLink,
} from '../services/nightLinkService';
import { useTheme, useThemedStyles } from '../theme/ThemeContext';
import { LIT_GRADIENT, type ThemeColors } from '../theme/colors';
import { describeFirebaseError } from '../utils/firebaseErrors';
import { toDate } from '../utils/timestamps';

type Props = NativeStackScreenProps<RootStackParamList, 'NightLink'>;

export default function NightLinkScreen({ navigation, route }: Props) {
  const { user } = useAuth();
  const { friends } = useFriends();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const insets = useSafeAreaInsets();
  const isFocused = useIsFocused();
  const [, requestPermission, getPermission] = useCameraPermissions();

  const [invite, setInvite] = useState<{ token: string; expiresAt: number } | null>(null);
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [links, setLinks] = useState<NightLink[]>([]);
  const handling = useRef(false); // the scanner fires many times for one code
  const linkToken = route.params?.token ?? null;
  const uid = user?.uid;

  useEffect(() => {
    if (uid) return listenToNightLinks(uid, setLinks);
  }, [uid]);

  // A scanned code is spent, and an expired one is useless: take both off screen.
  const scanned = !!invite && links.some((l) => l.token === invite.token);
  useEffect(() => {
    if (!invite) return;
    if (scanned) {
      setInvite(null);
      Alert.alert('Nights linked', "You'll see each other's photos from tonight on the map.");
      return;
    }
    const timer = setTimeout(() => setInvite(null), Math.max(0, invite.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [invite, scanned]);

  async function run(action: () => Promise<void>, failure: string) {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      console.warn('[NightLinkScreen]', failure, error);
      Alert.alert(failure, error instanceof NightLinkError ? error.message : describeFirebaseError(error, 'Try again in a moment.'));
    } finally {
      setBusy(false);
    }
  }

  const showCode = () =>
    run(async () => {
      if (!uid) return;
      setScanning(false);
      setInvite(await createNightInvite(uid));
    }, 'Could not make a code');

  const link = (token: string) =>
    run(async () => {
      if (!uid) return;
      await acceptNightInvite(uid, token);
      navigation.setParams({ token: undefined });
      Alert.alert('Nights linked', "You'll see each other's photos from tonight on the map.");
    }, 'Could not link');

  async function startScan() {
    let p = await getPermission(); // read now: it may have just been allowed in Settings
    if (!p.granted && p.canAskAgain) p = await requestPermission();
    if (p.granted) {
      setInvite(null);
      setScanning(true);
      return;
    }
    Alert.alert('Camera access needed', 'BarHop needs your camera to scan a code.', [
      { text: 'Not now', style: 'cancel' },
      { text: 'Open Settings', onPress: () => Linking.openSettings() },
    ]);
  }

  async function onScan(data: string) {
    if (handling.current) return;
    const token = nightTokenFrom(data);
    if (!token) return; // some other QR code: keep looking
    handling.current = true;
    setScanning(false);
    await link(token);
    handling.current = false;
  }

  const nameOf = (l: NightLink) => {
    const other = l.users.find((u) => u !== uid) ?? '';
    const friend = friends.find((f) => f.users.includes(other));
    return friend?.profiles?.[other]?.displayName ?? 'Someone you linked';
  };
  const tonight = links.filter((l) => l.nightKey === nightKeyOf(Date.now()));

  function confirmUnlink(l: NightLink) {
    Alert.alert('Unlink?', "You'll both stop seeing each other's photos from tonight.", [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Unlink', style: 'destructive', onPress: () => run(() => unlinkNight(l.id), 'Could not unlink') },
    ]);
  }

  return (
    <ScrollView style={styles.root} contentContainerStyle={{ padding: 20, paddingTop: insets.top + 12, paddingBottom: insets.bottom + 24 }}>
      <View style={styles.header}>
        <Pressable onPress={() => navigation.goBack()} hitSlop={12} accessibilityRole="button" accessibilityLabel="Back">
          <Ionicons name="chevron-back" size={26} color={colors.text} />
        </Pressable>
        <Text style={styles.title} accessibilityRole="header">Link my night</Text>
      </View>
      {!scanning && !invite ? (
        <LinearGradient colors={LIT_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.hero}>
          <View style={[styles.print, styles.printLeft]}><Ionicons name="happy" size={46} color={LIT_GRADIENT[0]} /></View>
          <View style={[styles.print, styles.printRight]}><Ionicons name="happy" size={46} color={LIT_GRADIENT[1]} /></View>
          <View style={styles.join}><Ionicons name="link" size={24} color="#FFFFFF" /></View>
        </LinearGradient>
      ) : null}
      <Text style={styles.body}>
        Met someone tonight? Link up and you'll both see every photo the other posts tonight, except private ones. It covers this night only.
      </Text>

      {linkToken ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Link with the person who sent this code?</Text>
          <Pressable style={[styles.primary, busy && styles.dim]} onPress={() => link(linkToken)} disabled={busy} accessibilityRole="button">
            <Text style={styles.primaryText}>Link our nights</Text>
          </Pressable>
        </View>
      ) : null}

      {scanning && isFocused ? (
        <View style={styles.scanner}>
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={({ data }) => onScan(data)}
          />
        </View>
      ) : null}

      {invite ? (
        <View style={styles.card}>
          <LinearGradient colors={LIT_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.qrFrame}>
            <View style={styles.qr} accessible accessibilityRole="image" accessibilityLabel="Your night QR code">
              <QRCode value={nightUrlFor(invite.token)} size={220} color="#000000" backgroundColor="#FFFFFF" />
            </View>
          </LinearGradient>
          <Text style={styles.small}>Works once, for one person, until {new Date(invite.expiresAt).toTimeString().slice(0, 5)}.</Text>
        </View>
      ) : null}

      {busy ? <ActivityIndicator color={colors.primaryText} style={styles.spinner} /> : null}
      {!invite ? (
        <Pressable style={[styles.primary, busy && styles.dim]} onPress={showCode} disabled={busy} accessibilityRole="button">
          <Text style={styles.primaryText}>Show my QR</Text>
        </Pressable>
      ) : null}
      <Pressable
        style={[styles.secondary, busy && styles.dim]}
        onPress={() => (scanning ? setScanning(false) : startScan())}
        disabled={busy}
        accessibilityRole="button"
      >
        <Text style={styles.secondaryText}>{scanning ? 'Stop scanning' : 'Scan their QR'}</Text>
      </Pressable>

      {tonight.length > 0 ? <Text style={styles.section}>Linked tonight</Text> : null}
      {tonight.map((l) => (
        <View key={l.id} style={styles.row}>
          <View style={styles.rowBody}>
            <Text style={styles.name}>{nameOf(l)}</Text>
            <Text style={styles.small}>{l.createdAt ? `Since ${toDate(l.createdAt)?.toTimeString().slice(0, 5) ?? 'just now'}` : 'Just now'}</Text>
          </View>
          <Pressable onPress={() => confirmUnlink(l)} hitSlop={10} accessibilityRole="button">
            <Text style={styles.unlink}>Unlink</Text>
          </Pressable>
        </View>
      ))}
    </ScrollView>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.background },
    header: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 12 },
    title: { color: colors.text, fontSize: 28, fontWeight: '900' },
    body: { color: colors.textMuted, fontSize: 15, lineHeight: 22, marginBottom: 18 },
    card: {
      alignItems: 'center',
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: 18,
      padding: 20,
      marginBottom: 16,
    },
    cardTitle: { color: colors.text, fontSize: 16, fontWeight: '700', marginBottom: 14, textAlign: 'center' },
    qr: { backgroundColor: '#FFFFFF', padding: 18, borderRadius: 18 },
    qrFrame: { borderRadius: 24, padding: 6, marginBottom: 14 },
    hero: { height: 190, borderRadius: 26, marginBottom: 18, alignItems: 'center', justifyContent: 'center' },
    print: { position: 'absolute', width: 96, height: 124, borderRadius: 16, backgroundColor: '#000000', borderWidth: 4, borderColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
    printLeft: { transform: [{ translateX: -46 }, { rotate: '-9deg' }] },
    printRight: { transform: [{ translateX: 46 }, { rotate: '8deg' }] },
    join: { width: 48, height: 48, borderRadius: 24, backgroundColor: '#000000', borderWidth: 3, borderColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
    scanner: { width: '100%', aspectRatio: 1, borderRadius: 18, overflow: 'hidden', marginBottom: 16, backgroundColor: '#000000' },
    spinner: { marginBottom: 12 },
    primary: { alignSelf: 'stretch', backgroundColor: colors.primary, borderRadius: 14, paddingVertical: 14, alignItems: 'center' },
    primaryText: { color: colors.onPrimary, fontSize: 16, fontWeight: '800' },
    secondary: { borderColor: colors.border, borderWidth: 1, borderRadius: 14, paddingVertical: 14, alignItems: 'center', marginTop: 10 },
    secondaryText: { color: colors.text, fontSize: 15, fontWeight: '700' },
    section: { color: colors.text, fontSize: 17, fontWeight: '700', marginTop: 26, marginBottom: 4 },
    row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12 },
    rowBody: { flex: 1 },
    name: { color: colors.text, fontSize: 15, fontWeight: '700' },
    small: { color: colors.textMuted, fontSize: 13, marginTop: 2 },
    unlink: { color: colors.danger, fontSize: 14, fontWeight: '700' },
    dim: { opacity: 0.5 },
  });
