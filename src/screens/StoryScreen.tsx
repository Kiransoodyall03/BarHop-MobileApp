// Full-screen tap-through cards (MEMORY_MAP_WRAPPED_PLAN.md, steps 16, 17, 20).
// Params are contract 2: slice B opens it with kind 'photo' or 'bundle' only.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Switch, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { captureRef } from 'react-native-view-shot';
import * as Sharing from 'expo-sharing';
import type { RootStackParamList } from '../navigation/AppNavigator';
import ShareCard, { CARD_HEIGHT, CARD_THEMES, CARD_WIDTH, CardImage, type CardTheme, type CardThemeName } from '../components/ShareCard';
import Avatar from '../components/Avatar';
import ProUpsellModal from '../components/ProUpsellModal';
import { useAuth } from '../context/AuthContext';
import { useFriends } from '../context/FriendsContext';
import { useConsumerSubscription } from '../hooks/useConsumerSubscription';
import { markRecapSeen, refreshRecaps } from '../hooks/useRecaps';
import {
  buildNightRecap,
  hideFromRecaps,
  ownNightPhotos,
  ownPhoto,
  readWrapped,
  viewWrapped,
  type CardPhoto,
  type CrewMember,
  type WrappedDoc,
} from '../services/recapService';
import { useTheme, useThemedStyles } from '../theme/ThemeContext';
import type { ThemeColors } from '../theme/colors';

type Props = NativeStackScreenProps<RootStackParamList, 'Story'>;

interface Slide {
  key: string;
  /** Number of CardImages on the slide; Share waits until each has settled. */
  images: number;
  locked?: boolean;
  hide?: { kind: 'venues' | 'nights'; key: string; label: string };
  render: (t: CardTheme, u: number, settled: () => void) => React.ReactNode;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const periodLabel = (p: string) => (p.length === 4 ? p : `${MONTHS[Number(p.slice(5, 7)) - 1]} ${p.slice(0, 4)}`);
const nightLabel = (nightKey: string) =>
  new Date(`${nightKey}T12:00:00Z`).toLocaleDateString('en-ZA', { weekday: 'long', day: 'numeric', month: 'long' });
const initialsOf = (name: string) => name.split(' ').map((p) => p[0]).filter(Boolean).slice(0, 2).join('').toUpperCase();

// ── Slide parts ────────────────────────────────────────────────────────────

function Heading({ t, u, kicker, title }: { t: CardTheme; u: number; kicker: string; title: string }) {
  return (
    <View style={{ marginBottom: u * 5 }}>
      <Text style={{ color: t.accent, fontSize: u * 4, fontWeight: '800', letterSpacing: u * 0.3 }}>{kicker.toUpperCase()}</Text>
      <Text style={{ color: t.text, fontSize: u * 8, fontWeight: '900', marginTop: u * 1.5 }}>{title}</Text>
    </View>
  );
}

function Big({ t, u, value, label }: { t: CardTheme; u: number; value: string; label: string }) {
  return (
    <View style={{ flex: 1, justifyContent: 'center' }}>
      <Text style={{ color: t.accent, fontSize: u * 34, fontWeight: '900' }}>{value}</Text>
      <Text style={{ color: t.text, fontSize: u * 6, fontWeight: '700' }}>{label}</Text>
    </View>
  );
}

function Lines({ t, u, rows, compact }: { t: CardTheme; u: number; rows: { left: string; right?: string }[]; compact?: boolean }) {
  return (
    <View>
      {rows.map((r, i) => (
        <View key={i} style={{ flexDirection: 'row', justifyContent: 'space-between', backgroundColor: t.panel, borderRadius: u * 3, padding: u * (compact ? 2.6 : 4), marginBottom: u * (compact ? 1.6 : 2.5) }}>
          <Text style={{ color: t.text, fontSize: u * 5, fontWeight: '800', flex: 1 }} numberOfLines={1}>{r.left}</Text>
          {r.right ? <Text style={{ color: t.muted, fontSize: u * 4.4, fontWeight: '700', marginLeft: u * 2 }}>{r.right}</Text> : null}
        </View>
      ))}
    </View>
  );
}

// Back shot with the front shot inset, BeReal style.
function Photo({ p, u, w, settled }: { p: CardPhoto; u: number; w: number; settled: () => void }) {
  return (
    <View style={{ width: w, height: (w * 4) / 3 }}>
      <CardImage uri={p.backUrl} style={{ width: w, height: (w * 4) / 3, borderRadius: u * 3 }} onSettled={settled} />
      <CardImage
        uri={p.frontUrl}
        style={{ position: 'absolute', top: u * 2, left: u * 2, width: w * 0.3, height: w * 0.4, borderRadius: u * 2, borderWidth: u * 0.6, borderColor: '#000' }}
        onSettled={settled}
      />
    </View>
  );
}

// oneRow: at most 4 faces (3 + "+N" when more) so a busy card never wraps into its footer.
function Crew({ t, u, crew, size = 18, oneRow }: { t: CardTheme; u: number; crew: CrewMember[]; size?: number; oneRow?: boolean }) {
  const shown = oneRow && crew.length > 4 ? crew.slice(0, 3) : crew;
  const width = u * (oneRow ? 21 : size + 10);
  return (
    <View style={{ flexDirection: 'row', flexWrap: oneRow ? 'nowrap' : 'wrap' }}>
      {shown.map((c) => (
        <View key={c.uid} style={{ alignItems: 'center', width, marginBottom: u * 3 }}>
          <Avatar photoURL={c.photo} initials={initialsOf(c.name)} seed={c.uid} size={u * size} />
          <Text style={{ color: t.text, fontSize: u * 4, fontWeight: '700', marginTop: u * 1.5 }} numberOfLines={1}>{c.name}</Text>
        </View>
      ))}
      {shown.length < crew.length ? (
        <View style={{ width, height: u * size, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: t.muted, fontSize: u * 5, fontWeight: '800' }}>+{crew.length - shown.length}</Text>
        </View>
      ) : null}
    </View>
  );
}

// At most 3 venue rows: a longer night ends with "+ N more" so the card never overflows.
const nightRows = (venues: { name: string }[]) =>
  venues.length <= 3
    ? venues.map((v) => ({ left: v.name }))
    : [...venues.slice(0, 2).map((v) => ({ left: v.name })), { left: `+ ${venues.length - 2} more` }];

// ── Slide builders ─────────────────────────────────────────────────────────

const photoSlide = (p: CardPhoto): Slide => ({
  key: `photo:${p.memoryId}`,
  images: 2,
  render: (t, u, settled) => (
    <>
      <Heading t={t} u={u} kicker={nightLabel(p.nightKey)} title={p.venueName} />
      <Photo p={p} u={u} w={u * 88} settled={settled} />
    </>
  ),
});

const bundleSlide = (photos: CardPhoto[]): Slide => ({
  key: 'bundle',
  images: photos.length,
  render: (t, u, settled) => (
    <>
      <Heading t={t} u={u} kicker={nightLabel(photos[0].nightKey)} title={photos[0].venueName} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' }}>
        {photos.map((p) => (
          <CardImage key={p.memoryId} uri={p.backUrl} style={{ width: u * 43, height: u * 57, borderRadius: u * 3, marginBottom: u * 2 }} onSettled={settled} />
        ))}
      </View>
    </>
  ),
});

function wrappedSlides(w: WrappedDoc, top: CardPhoto | null, isPro: boolean): Slide[] {
  const label = periodLabel(w.period);
  const slides: Slide[] = [
    { key: 'nights', images: 0, render: (t, u) => (<><Heading t={t} u={u} kicker={`Your ${label}`} title="Nights out" /><Big t={t} u={u} value={String(w.nights)} label={w.nights === 1 ? 'night out' : 'nights out'} /></>) },
  ];
  if (w.topVenues.length) {
    slides.push({
      key: 'venues',
      images: 0,
      hide: { kind: 'venues', key: w.topVenues[0].venueKey, label: `Hide ${w.topVenues[0].name}` },
      render: (t, u) => (<><Heading t={t} u={u} kicker={label} title="Your top spots" /><Lines t={t} u={u} rows={w.topVenues.map((v) => ({ left: v.name, right: `${v.nights} ${v.nights === 1 ? 'night' : 'nights'}` }))} /></>),
    });
  }
  slides.push(
    top
      ? { key: 'top', images: 2, render: (t, u, s) => (<><Heading t={t} u={u} kicker={`${label} · ${top.likeCount} likes`} title="Your most-liked photo" /><Photo p={top} u={u} w={u * 88} settled={s} /></>) }
      : { key: 'top', images: 0, render: (t, u) => (<><Heading t={t} u={u} kicker={label} title="Your most-liked photo" /><Text style={{ color: t.muted, fontSize: u * 5 }}>Post a public photo at a venue and the most-liked one lands here.</Text></>) },
  );
  if (w.crew.length) slides.push({ key: 'crew', images: 0, render: (t, u) => (<><Heading t={t} u={u} kicker={label} title="Your crew" /><Crew t={t} u={u} crew={w.crew} /></>) });
  slides.push({
    key: 'deep',
    images: 0,
    locked: !isPro,
    render: (t, u) => (<><Heading t={t} u={u} kicker={`${label} · Pro`} title="The deep cut" /><Lines t={t} u={u} rows={[
      { left: 'Different venues', right: String(w.deep.distinctVenues) },
      ...(w.deep.busiestWeekday ? [{ left: 'Busiest night', right: w.deep.busiestWeekday }] : []),
      ...(w.deep.latestArrival ? [{ left: 'Latest arrival', right: w.deep.latestArrival }] : []),
      { left: 'Squad nights', right: String(w.deep.squadNights) },
    ]} /></>),
  });
  if (w.persona) slides.push({ key: 'persona', images: 0, render: (t, u) => (<><Heading t={t} u={u} kicker={label} title="You are" /><View style={{ flex: 1, justifyContent: 'center' }}><Text style={{ color: t.accent, fontSize: u * 13, fontWeight: '900' }}>{w.persona}</Text></View></>) });
  const pct = w.percentiles;
  if (pct) {
    slides.push({ key: 'pct', images: 0, render: (t, u) => (<><Heading t={t} u={u} kicker={label} title="Among BarHoppers" /><Lines t={t} u={u} rows={[
      { left: 'More nights out than', right: `${Math.round(pct.nights * 100)}%` },
      { left: 'More venues than', right: `${Math.round(pct.venues * 100)}%` },
    ]} /></>) });
  }
  slides.push({
    key: 'summary',
    images: 0,
    render: (t, u) => (<><Heading t={t} u={u} kicker="BarHop Wrapped" title={label} /><Lines t={t} u={u} rows={[
      { left: 'Nights out', right: String(w.nights) },
      ...(w.topVenues[0] ? [{ left: 'Top spot', right: w.topVenues[0].name }] : []),
      ...(w.persona ? [{ left: 'Persona', right: w.persona }] : []),
    ]} /></>),
  });
  return slides;
}

// Profile's DEV-only "Preview sample Wrapped": every slide without real data.
function sampleWrapped(annual: boolean): WrappedDoc {
  return {
    ownerId: 'sample', period: annual ? '2027' : '2027-11', nights: annual ? 48 : 6,
    topVenues: [
      { venueKey: 'a', name: 'Hallmark House', nights: 3 },
      { venueKey: 'b', name: 'Great Dane', nights: 2 },
      { venueKey: 'c', name: 'Poison Bar', nights: 1 },
    ],
    topPhoto: null,
    crew: [{ uid: 'x', name: 'Thandi M', photo: null }, { uid: 'y', name: 'Kellen', photo: null }],
    deep: { distinctVenues: 9, busiestWeekday: 'Friday', latestArrival: '01:40', squadNights: 4 },
    ...(annual ? { persona: 'The Night Owl', percentiles: { nights: 0.82, venues: 0.67 } } : {}),
  };
}

// ── Screen ─────────────────────────────────────────────────────────────────

export default function StoryScreen({ navigation, route }: Props) {
  const { kind, id } = route.params;
  const { user } = useAuth();
  const { friends } = useFriends();
  const { isPro } = useConsumerSubscription();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const insets = useSafeAreaInsets();
  const { width: screenW, height: screenH } = useWindowDimensions();
  const cardW = Math.min(screenW - 32, ((screenH - insets.top - insets.bottom - 150) * 9) / 16);

  const [slides, setSlidesState] = useState<Slide[] | null>(null);
  const [index, setIndex] = useState(0);
  const [settled, setSettled] = useState<Record<string, number>>({});
  const [theme, setTheme] = useState<CardThemeName>('sodium');
  const [watermark, setWatermark] = useState(true);
  const [upsell, setUpsell] = useState(false);
  const [sharing, setSharing] = useState(false);
  const cardRef = useRef<View>(null);

  // Friendship snapshots replace the array on every update (a push-token refresh,
  // say), so the reload keys on the friend ids and reads the array through a ref.
  const friendsRef = useRef(friends);
  friendsRef.current = friends;
  const friendKey = friends.map((f) => f.id).sort().join();
  const loadSeq = useRef(0);

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    const setSlides = (s: Slide[]) => {
      if (seq === loadSeq.current) setSlidesState(s); // a slower, older load never overwrites a newer one
    };
    const friends = friendsRef.current;
    const uid = user?.uid;
    if (!uid) return setSlides([]);
    try {
      if (kind === 'photo') {
        const p = await ownPhoto(uid, id);
        return setSlides(p ? [photoSlide(p)] : []);
      }
      if (kind === 'bundle') {
        const cut = id.lastIndexOf('_');
        const photos = (await ownNightPhotos(uid, id.slice(cut + 1), id.slice(0, cut))).slice(0, 4);
        return setSlides(photos.length ? [bundleSlide(photos)] : []);
      }
      if (kind === 'night') {
        markRecapSeen(`night:${id}`);
        const night = await buildNightRecap(uid, id, friends);
        if (!night) return setSlides([]);
        return setSlides([{
          key: 'night',
          images: night.photos[0] ? 2 : 0,
          hide: { kind: 'nights', key: id, label: 'Hide this night' },
          render: (t, u, s) => (
            <>
              <Heading t={t} u={u} kicker={nightLabel(id)} title="Last night" />
              <Lines t={t} u={u} compact rows={nightRows(night.venues)} />
              {night.photos[0] ? <View style={{ alignItems: 'center', marginVertical: u * 2 }}><Photo p={night.photos[0]} u={u} w={u * (night.crew.length ? 36 : 52)} settled={s} /></View> : null}
              {night.crew.length ? (<><Text style={{ color: t.muted, fontSize: u * 4, fontWeight: '700', marginBottom: u * 2 }}>With</Text><Crew t={t} u={u} crew={night.crew} size={13} oneRow /></>) : null}
            </>
          ),
        }]);
      }
      if (__DEV__ && id.startsWith('sample')) return setSlides(wrappedSlides(sampleWrapped(kind === 'year'), null, isPro));
      markRecapSeen(`${kind}:${id}`);
      const w = await readWrapped(uid, id);
      if (!w) return setSlides([]);
      const view = await viewWrapped(uid, w, friends);
      setSlides(wrappedSlides(view.doc, view.topPhoto, isPro));
    } catch (error) {
      console.warn('[StoryScreen] load failed:', error);
      setSlides([]);
    }
  }, [kind, id, user?.uid, friendKey, isPro]);

  useEffect(() => {
    load();
  }, [load]);

  // A reload can drop slides (a friend removed, a venue hidden): stay inside the new list.
  const at = slides ? Math.max(0, Math.min(index, slides.length - 1)) : 0;
  const slide = slides?.[at];
  const ready = !!slide && (settled[slide.key] ?? 0) >= slide.images;
  const onSettled = useCallback(() => {
    if (slide) setSettled((s) => ({ ...s, [slide.key]: (s[slide.key] ?? 0) + 1 }));
  }, [slide]);

  function step(delta: number) {
    if (!slides) return;
    const next = at + delta;
    if (next < 0) return;
    if (next >= slides.length) return navigation.goBack();
    setSettled((s) => ({ ...s, [slides[next].key]: 0 }));
    setIndex(next);
  }

  async function share() {
    if (!slide || !cardRef.current) return;
    setSharing(true);
    try {
      const uri = await captureRef(cardRef, { format: 'png', width: CARD_WIDTH, height: CARD_HEIGHT, result: 'tmpfile' });
      await Sharing.shareAsync(uri, { mimeType: 'image/png', dialogTitle: 'Share to WhatsApp or Instagram' });
    } catch (error) {
      console.warn('[StoryScreen] share failed:', error);
      Alert.alert("Couldn't share", 'Try again in a moment.');
    } finally {
      setSharing(false);
    }
  }

  function hide() {
    const h = slide?.hide;
    const uid = user?.uid;
    if (!h || !uid) return;
    Alert.alert(h.label, 'It will be left out of every recap. Undo it in Profile → Hidden from recaps.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Hide',
        style: 'destructive',
        onPress: async () => {
          await hideFromRecaps(uid, h.kind, h.key).catch((e) => console.warn('[StoryScreen] hide failed:', e));
          refreshRecaps();
          setIndex(0);
          setSettled({});
          load();
        },
      },
    ]);
  }

  const proOnly = (fn: () => void) => () => (isPro ? fn() : setUpsell(true));

  return (
    <View style={[styles.root, { paddingTop: insets.top + 8, paddingBottom: insets.bottom + 8 }]}>
      <View style={styles.topBar}>
        <View style={styles.progress}>
          {(slides ?? []).map((s, i) => <View key={s.key} style={[styles.dash, i <= at && styles.dashOn]} />)}
        </View>
        <Pressable onPress={() => navigation.goBack()} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close">
          <Ionicons name="close" size={26} color={colors.text} />
        </Pressable>
      </View>

      {slides === null ? (
        <ActivityIndicator style={styles.fill} color={colors.primary} />
      ) : !slide ? (
        <View style={[styles.fill, styles.center]}>
          <Text style={styles.empty}>Nothing to show here yet.</Text>
        </View>
      ) : (
        <View style={[styles.fill, styles.center]}>
          <ShareCard ref={cardRef} theme={isPro ? theme : 'sodium'} watermark={!isPro || watermark} width={cardW}>
            {(t, u) =>
              slide.locked ? (
                <View style={[styles.fill, styles.center]}>
                  <Ionicons name="lock-closed" size={u * 14} color={t.accent} />
                  <Text style={{ color: t.text, fontSize: u * 6, fontWeight: '800', marginTop: u * 3, textAlign: 'center' }}>Deep stats are a Pro feature</Text>
                </View>
              ) : (
                slide.render(t, u, onSettled)
              )
            }
          </ShareCard>
          {/* Tap zones: left goes back, right goes forward. */}
          <Pressable style={[styles.zone, { left: 0 }]} onPress={() => step(-1)} accessibilityLabel="Previous" />
          <Pressable style={[styles.zone, { right: 0 }]} onPress={() => step(1)} accessibilityLabel="Next" />
        </View>
      )}

      {slide ? (
        <View style={styles.controls}>
          <View style={styles.row}>
            {(Object.keys(CARD_THEMES) as CardThemeName[]).map((name) => (
              <Pressable
                key={name}
                onPress={proOnly(() => setTheme(name))}
                style={[styles.swatch, { backgroundColor: CARD_THEMES[name].bg, borderColor: CARD_THEMES[name].accent }, (isPro ? theme : 'sodium') === name && styles.swatchOn]}
                accessibilityRole="button"
                accessibilityLabel={`${name} card theme${isPro ? '' : ', Pro'}`}
              />
            ))}
            <View style={styles.spacer} />
            <Text style={styles.label}>Watermark</Text>
            <Switch value={!isPro || watermark} onValueChange={(v) => (isPro ? setWatermark(v) : setUpsell(true))} />
          </View>
          <View style={styles.row}>
            {slide.hide ? (
              <Pressable onPress={hide} style={styles.secondary} accessibilityRole="button">
                <Text style={styles.secondaryText}>{slide.hide.label}</Text>
              </Pressable>
            ) : <View style={styles.spacer} />}
            <Pressable
              onPress={slide.locked ? () => setUpsell(true) : share}
              disabled={sharing || (!slide.locked && !ready)}
              style={[styles.share, (sharing || (!slide.locked && !ready)) && styles.dim]}
              accessibilityRole="button"
            >
              <Text style={styles.shareText}>{slide.locked ? 'Unlock with Pro' : sharing ? 'Sharing…' : 'Share'}</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      <ProUpsellModal
        visible={upsell}
        title="Make your cards yours"
        message="Pro adds Wrapped deep stats, card themes and shares without the watermark."
        onClose={() => setUpsell(false)}
        source="story"
      />
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.background, paddingHorizontal: 16 },
    topBar: { flexDirection: 'row', alignItems: 'center', marginBottom: 8 },
    progress: { flex: 1, flexDirection: 'row', marginRight: 12 },
    dash: { flex: 1, height: 3, borderRadius: 2, backgroundColor: colors.border, marginRight: 4 },
    dashOn: { backgroundColor: colors.primary },
    fill: { flex: 1 },
    center: { alignItems: 'center', justifyContent: 'center' },
    empty: { color: colors.textMuted, fontSize: 16 },
    zone: { position: 'absolute', top: 0, bottom: 0, width: '35%' },
    controls: { paddingTop: 10 },
    row: { flexDirection: 'row', alignItems: 'center', marginTop: 8 },
    swatch: { width: 30, height: 30, borderRadius: 15, borderWidth: 2, marginRight: 10 },
    swatchOn: { borderWidth: 4 },
    spacer: { flex: 1 },
    label: { color: colors.textMuted, marginRight: 6 },
    secondary: { flex: 1, paddingVertical: 12 },
    secondaryText: { color: colors.textMuted, fontWeight: '700' },
    share: { backgroundColor: colors.primary, borderRadius: 14, paddingVertical: 12, paddingHorizontal: 28 },
    shareText: { color: colors.onPrimary, fontWeight: '800', fontSize: 16 },
    dim: { opacity: 0.5 },
  });
