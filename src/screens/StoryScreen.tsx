// Full-screen tap-through story (MEMORY_MAP_WRAPPED_PLAN.md, steps 16, 17, 20).
// Params are contract 2: slice B opens it with kind 'photo' or 'bundle' only.
// Design: one bold colourway per slide, huge type, geometric edge art, light
// entrance motion, auto-advance. Each slide is one shareable 9:16 card.
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Alert, Image, Modal, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import Animated, { FadeInDown, ZoomIn, cancelAnimation, useAnimatedStyle, useSharedValue, withTiming, Easing } from 'react-native-reanimated';
import { captureRef } from 'react-native-view-shot';
import * as Sharing from 'expo-sharing';
import type { RootStackParamList } from '../navigation/AppNavigator';
import ShareCard, { CARD_HEIGHT, CARD_THEMES, CARD_WIDTH, CardImage, colourwayFor, type ArtVariant, type CardThemeName, type Colourway } from '../components/ShareCard';
import Avatar from '../components/Avatar';
import ProUpsellModal from '../components/ProUpsellModal';
import { purchasesSupported } from '../services/purchasesModule';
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
import { photoPages } from '../utils/wrappedPhotos';

type PhotoPages = ReturnType<typeof photoPages<CardPhoto>>;
const NO_PHOTOS: PhotoPages = { solo: [], crew: [], collage: [] };

type Props = NativeStackScreenProps<RootStackParamList, 'Story'>;

const SLIDE_MS = 6500; // auto-advance; a tap skips
const ENTRANCE_MS = 1500; // Share waits for the entrance motion, so the image is the finished frame

interface HideOption {
  kind: 'venues' | 'nights';
  key: string;
  label: string;
}
const hideVenue = (v: { venueKey: string; name: string }): HideOption => ({ kind: 'venues', key: v.venueKey, label: `Hide ${v.name}` });

interface Slide {
  key: string;
  art: ArtVariant;
  /** Number of CardImages on the slide; Share waits until each has settled. */
  images: number;
  locked?: boolean;
  /** The summary slide ends the story with Share + Replay instead of auto-advancing. */
  final?: boolean;
  /** What this slide can hide; several open a picker. */
  hides?: HideOption[];
  render: (c: Colourway, u: number, settled: () => void) => React.ReactNode;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const periodLabel = (p: string) => (p.length === 4 ? p : MONTHS[Number(p.slice(5, 7)) - 1]);
const nightLabel = (nightKey: string, short = false) =>
  new Date(`${nightKey}T12:00:00Z`).toLocaleDateString('en-ZA', short ? { weekday: 'short', day: 'numeric', month: 'short' } : { weekday: 'long', day: 'numeric', month: 'long' });
const initialsOf = (name: string) => name.split(' ').map((p) => p[0]).filter(Boolean).slice(0, 2).join('').toUpperCase();
const pct = (v: number) => `${Math.max(1, Math.round((1 - v) * 100))}%`; // share above you = "top X%"

// ── Motion ─────────────────────────────────────────────────────────────────

const rise = (delay: number) => FadeInDown.duration(550).delay(delay);

// ── Tap to enlarge ─────────────────────────────────────────────────────────
// Any image on a slide opens full screen when tapped. The inner Pressable takes
// the tap before the card's own tap (which steps the story), so images never
// skip a slide. It looks the same in the shared image.
const ZoomContext = createContext<((uri: string) => void) | null>(null);
// Swiping a photo strip holds the story on that slide until the next tap.
const HoldContext = createContext<() => void>(() => {});

function Zoomable({ uri, style, children }: { uri?: string | null; style?: StyleProp<ViewStyle>; children: React.ReactNode }) {
  const zoom = useContext(ZoomContext);
  if (!uri || !zoom) return style ? <View style={style}>{children}</View> : <>{children}</>;
  return (
    <Pressable style={style} onPress={() => zoom(uri)} accessibilityRole="imagebutton" accessibilityLabel="Enlarge photo">
      {children}
    </Pressable>
  );
}

// Counts up to `to` once, as the slide enters.
function CountUp({ to, style }: { to: number; style: object }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const id = setInterval(() => {
      const p = Math.min(1, (Date.now() - started) / 900);
      setN(Math.round(to * (1 - Math.pow(1 - p, 3))));
      if (p === 1) clearInterval(id);
    }, 30);
    return () => clearInterval(id);
  }, [to]);
  return <Text style={style}>{n.toLocaleString('en-ZA')}</Text>;
}

// ── Slide parts ────────────────────────────────────────────────────────────

function Headline({ c, u, text, sub, delay = 150, size = 9, lines }: { c: Colourway; u: number; text: string; sub?: string; delay?: number; size?: number; lines?: number }) {
  return (
    <Animated.View entering={rise(delay)} style={{ alignItems: 'center' }}>
      <Text style={{ color: c.ink, fontSize: u * size, fontWeight: '900', textAlign: 'center', lineHeight: u * size * 1.1, letterSpacing: -u * 0.15 }} numberOfLines={lines}>{text}</Text>
      {sub ? <Text style={{ color: c.muted, fontSize: u * 4, fontWeight: '600', textAlign: 'center', marginTop: u * 3, lineHeight: u * 5.6 }}>{sub}</Text> : null}
    </Animated.View>
  );
}

function BigStat({ c, u, value, before, after, sub }: { c: Colourway; u: number; value: number; before: string; after: string; sub?: string }) {
  return (
    <Animated.View entering={rise(150)} style={{ alignItems: 'center' }}>
      <Text style={{ color: c.ink, fontSize: u * 7, fontWeight: '900', textAlign: 'center' }}>{before}</Text>
      <CountUp to={value} style={{ color: c.ink, fontSize: u * 30, fontWeight: '900', lineHeight: u * 33, letterSpacing: -u * 0.8 }} />
      <Text style={{ color: c.ink, fontSize: u * 7, fontWeight: '900', textAlign: 'center' }}>{after}</Text>
      {sub ? <Text style={{ color: c.muted, fontSize: u * 4, fontWeight: '600', textAlign: 'center', marginTop: u * 3 }}>{sub}</Text> : null}
    </Animated.View>
  );
}

// A photo or, without one, a coloured tile with the initial.
function Tile({ c, u, size, uri, label, settled }: { c: Colourway; u: number; size: number; uri?: string | null; label: string; settled: () => void }) {
  if (uri) {
    return (
      <Zoomable uri={uri}>
        <CardImage uri={uri} style={{ width: u * size, height: u * size, borderRadius: u * 1.2 }} onSettled={settled} />
      </Zoomable>
    );
  }
  return (
    <View style={{ width: u * size, height: u * size, borderRadius: u * 1.2, backgroundColor: c.ink, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: c.bg, fontSize: u * size * 0.45, fontWeight: '900' }}>{initialsOf(label).slice(0, 1)}</Text>
    </View>
  );
}

interface RankRow { key: string; title: string; sub?: string; uri?: string | null; person?: boolean }

function Ranked({ c, u, title, rows, settled }: { c: Colourway; u: number; title: string; rows: RankRow[]; settled: () => void }) {
  return (
    <View>
      <Animated.Text entering={rise(100)} style={{ color: c.ink, fontSize: u * 7.5, fontWeight: '900', marginBottom: u * 5 }}>{title}</Animated.Text>
      {rows.map((r, i) => (
        <Animated.View key={r.key} entering={rise(300 + i * 140)} style={{ flexDirection: 'row', alignItems: 'center', marginBottom: u * 3 }}>
          <Text style={{ color: c.ink, fontSize: u * 7, fontWeight: '900', width: u * 9 }}>{i + 1}</Text>
          {r.person ? (
            <Zoomable uri={r.uri}>
              <Avatar photoURL={r.uri ?? null} initials={initialsOf(r.title)} seed={r.key} size={u * 16} />
            </Zoomable>
          ) : (
            <Tile c={c} u={u} size={16} uri={r.uri} label={r.title} settled={settled} />
          )}
          <View style={{ flex: 1, marginLeft: u * 3.5 }}>
            <Text style={{ color: c.ink, fontSize: u * 4.6, fontWeight: '900' }} numberOfLines={2}>{r.title}</Text>
            {r.sub ? <Text style={{ color: c.muted, fontSize: u * 3.6, fontWeight: '600', marginTop: u * 0.6 }} numberOfLines={1}>{r.sub}</Text> : null}
          </View>
        </Animated.View>
      ))}
    </View>
  );
}

// Back shot with the front shot inset, BeReal style.
function Photo({ p, u, w, settled }: { p: CardPhoto; u: number; w: number; settled: () => void }) {
  return (
    <Animated.View entering={ZoomIn.duration(600).delay(250)} style={{ width: w, height: (w * 4) / 3, alignSelf: 'center' }}>
      <Zoomable uri={p.backUrl}>
        <CardImage uri={p.backUrl} style={{ width: w, height: (w * 4) / 3, borderRadius: u * 2 }} onSettled={settled} />
      </Zoomable>
      <Zoomable uri={p.frontUrl} style={{ position: 'absolute', top: u * 2, left: u * 2 }}>
        <CardImage
          uri={p.frontUrl}
          style={{ width: w * 0.3, height: w * 0.4, borderRadius: u * 1.5, borderWidth: u * 0.6, borderColor: '#000' }}
          onSettled={settled}
        />
      </Zoomable>
    </Animated.View>
  );
}

// The main selfie and up to 3 more, swiped sideways. The next one peeks in at
// the right edge so the strip reads as swipeable; a share captures the one showing.
function SwipePhotos({ c, u, photos, settled }: { c: Colourway; u: number; photos: CardPhoto[]; settled: () => void }) {
  const hold = useContext(HoldContext);
  const [page, setPage] = useState(0);
  const lane = u * 82; // the card's content width
  const w = photos.length > 1 ? u * 72 : u * 76;
  const gap = u * 3;
  const shown = photos[Math.min(page, photos.length - 1)];
  return (
    <Animated.View entering={ZoomIn.duration(600).delay(250)} style={{ alignSelf: 'center', width: lane }}>
      <ScrollView
        horizontal
        scrollEnabled={photos.length > 1}
        showsHorizontalScrollIndicator={false}
        snapToInterval={w + gap}
        decelerationRate="fast"
        onScrollBeginDrag={hold}
        scrollEventThrottle={32}
        onScroll={(e) => setPage(Math.min(photos.length - 1, Math.max(0, Math.round(e.nativeEvent.contentOffset.x / (w + gap)))))}
        contentContainerStyle={photos.length > 1 ? { paddingRight: lane - w - gap } : { width: lane, justifyContent: 'center' }}
      >
        {photos.map((p, i) => (
          <Zoomable key={p.memoryId} uri={p.frontUrl} style={{ marginRight: i < photos.length - 1 ? gap : 0 }}>
            <CardImage uri={p.frontUrl} style={{ width: w, height: (w * 4) / 3, borderRadius: u * 2 }} onSettled={settled} />
          </Zoomable>
        ))}
      </ScrollView>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: u * 2.5 }}>
        <Text style={{ flex: 1, color: c.ink, fontSize: u * 3.6, fontWeight: '800' }} numberOfLines={1}>
          {`${shown.venueName} · ${nightLabel(shown.nightKey, true)}`}
        </Text>
        {photos.length > 1
          ? photos.map((p, i) => (
              <View key={p.memoryId} style={{ width: u * 2, height: u * 2, borderRadius: u, marginLeft: u * 1.2, backgroundColor: c.ink, opacity: i === page ? 1 : 0.35 }} />
            ))
          : null}
      </View>
    </Animated.View>
  );
}

// Up to 9 of your best selfies: 2x2 for four, otherwise rows of three.
function Collage({ u, photos, settled }: { u: number; photos: CardPhoto[]; settled: () => void }) {
  const cols = photos.length === 4 ? 2 : 3;
  const gap = cols === 2 ? u * 3 : u * 2.4;
  const w = cols === 2 ? u * 36 : (u * 82 - gap * 2) / 3;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', columnGap: gap, rowGap: gap, width: u * 82, alignSelf: 'center' }}>
      {photos.map((p, i) => (
        <Animated.View key={p.memoryId} entering={ZoomIn.duration(450).delay(250 + i * 90)}>
          <Zoomable uri={p.frontUrl}>
            <CardImage uri={p.frontUrl} style={{ width: w, height: (w * 4) / 3, borderRadius: u * 1.5 }} onSettled={settled} />
          </Zoomable>
        </Animated.View>
      ))}
    </View>
  );
}

// At most 4 faces (3 and "+N" when more), on one row, so a busy card never wraps into its footer.
function CrewRow({ c, u, crew }: { c: Colourway; u: number; crew: CrewMember[] }) {
  const shown = crew.length > 4 ? crew.slice(0, 3) : crew;
  return (
    <Animated.View entering={rise(500)} style={{ flexDirection: 'row', justifyContent: 'center' }}>
      {shown.map((m) => (
        <View key={m.uid} style={{ alignItems: 'center', width: u * 20 }}>
          <Zoomable uri={m.photo}>
            <Avatar photoURL={m.photo} initials={initialsOf(m.name)} seed={m.uid} size={u * 15} />
          </Zoomable>
          <Text style={{ color: c.ink, fontSize: u * 3.4, fontWeight: '800', marginTop: u * 1.2 }} numberOfLines={1}>{m.name}</Text>
        </View>
      ))}
      {shown.length < crew.length ? (
        <View style={{ width: u * 20, height: u * 15, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: c.ink, fontSize: u * 5, fontWeight: '900' }}>+{crew.length - shown.length}</Text>
        </View>
      ) : null}
    </Animated.View>
  );
}

// ── Slide builders ─────────────────────────────────────────────────────────

const photoSlide = (p: CardPhoto): Slide => ({
  key: `photo:${p.memoryId}`,
  art: 'neon',
  images: 2,
  render: (c, u, s) => (
    <>
      <Photo p={p} u={u} w={u * 78} settled={s} />
      <View style={{ marginTop: u * 4 }}>
        <Headline c={c} u={u} text={p.venueName} sub={nightLabel(p.nightKey)} delay={450} size={8} />
      </View>
    </>
  ),
});

const bundleSlide = (photos: CardPhoto[]): Slide => ({
  key: 'bundle',
  art: 'coasters',
  images: photos.length,
  render: (c, u, s) => (
    <>
      <Headline c={c} u={u} text={photos[0].venueName} sub={nightLabel(photos[0].nightKey)} size={8} lines={1} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', marginTop: u * 4 }}>
        {photos.map((p, i) => (
          <Animated.View key={p.memoryId} entering={ZoomIn.duration(450).delay(300 + i * 120)}>
            <Zoomable uri={p.backUrl}>
              <CardImage uri={p.backUrl} style={{ width: u * 40.5, height: u * 54, borderRadius: u * 2, marginBottom: u * 1 }} onSettled={s} />
            </Zoomable>
          </Animated.View>
        ))}
      </View>
    </>
  ),
});

// At most 3 venue rows: a longer night ends with "+ N more" so the card never overflows.
const nightRows = (venues: { venueKey: string; name: string }[]): RankRow[] =>
  (venues.length <= 3 ? venues : venues.slice(0, 2)).map((v) => ({ key: v.venueKey, title: v.name }))
    .concat(venues.length > 3 ? [{ key: 'more', title: `+ ${venues.length - 2} more` }] : []);

function wrappedSlides(w: WrappedDoc, top: CardPhoto | null, pages: PhotoPages, isPro: boolean, firstName: string): Slide[] {
  const annual = w.period.length === 4;
  const label = periodLabel(w.period);
  const topVenue = w.topVenues[0];
  const slides: Slide[] = [
    {
      key: 'intro',
      art: 'spill',
      images: 0,
      render: (c, u) => (
        <Headline c={c} u={u} size={12} text={firstName ? `Hi ${firstName}` : 'Hi there'}
          sub={annual ? `Your ${label} in nightlife is ready. Are you?` : `Your ${label} Wrapped is ready. Are you?`} />
      ),
    },
    {
      key: 'nights',
      art: 'fizz',
      images: 0,
      render: (c, u) => (
        <BigStat c={c} u={u} value={w.nights} before="You went out" after={annual ? `nights in ${label}` : `nights in ${label}`}
          sub={w.percentiles ? `That's more than ${Math.round(w.percentiles.nights * 100)}% of BarHoppers.` : 'Not bad at all.'} />
      ),
    },
  ];
  if (topVenue) {
    slides.push({
      key: 'top-venue',
      art: 'coasters',
      images: topVenue.photo ? 1 : 0,
      hides: [hideVenue(topVenue)],
      render: (c, u, s) => (
        <>
          <Animated.View entering={ZoomIn.duration(600).delay(150)} style={{ alignSelf: 'center' }}>
            <Tile c={c} u={u} size={70} uri={topVenue.photo} label={topVenue.name} settled={s} />
          </Animated.View>
          <View style={{ marginTop: u * 5 }}>
            <Headline c={c} u={u} size={7.5} delay={450} text={`Your top spot was ${topVenue.name}`}
              sub={`${topVenue.nights} ${topVenue.nights === 1 ? 'night' : 'nights'} there. They know your order.`} />
          </View>
        </>
      ),
    });
    slides.push({
      key: 'venues',
      art: 'route',
      images: w.topVenues.filter((v) => v.photo).length,
      hides: w.topVenues.map(hideVenue),
      render: (c, u, s) => (
        <Ranked c={c} u={u} settled={s} title="Your top spots"
          rows={w.topVenues.map((v) => ({ key: v.venueKey, title: v.name, sub: `${v.nights} ${v.nights === 1 ? 'night' : 'nights'}`, uri: v.photo }))} />
      ),
    });
  }
  slides.push(
    top
      ? {
          key: 'top-photo',
          art: 'neon',
          images: 2,
          render: (c, u, s) => (
            <>
              <Photo p={top} u={u} w={u * 70} settled={s} />
              <View style={{ marginTop: u * 4 }}>
                <Headline c={c} u={u} size={7} delay={450} text={`Your most-liked photo got ${top.likeCount} ${top.likeCount === 1 ? 'like' : 'likes'}`} sub={top.venueName} />
              </View>
            </>
          ),
        }
      : {
          key: 'top-photo',
          art: 'neon',
          images: 0,
          render: (c, u) => <Headline c={c} u={u} size={8} text="Your most-liked photo lands here" sub="Post a public photo at a venue next time you're out." />,
        },
  );
  // Your own selfies only, picked by likes. A page with nothing to show is left out.
  const swipePage = (key: string, art: ArtVariant, title: string, photos: CardPhoto[]): Slide => ({
    key,
    art,
    images: photos.length,
    render: (c, u, s) => (
      <>
        <Animated.Text entering={rise(100)} style={{ color: c.ink, fontSize: u * 7.5, fontWeight: '900', marginBottom: u * 4 }}>{title}</Animated.Text>
        <SwipePhotos c={c} u={u} photos={photos} settled={s} />
      </>
    ),
  });
  if (pages.solo.length) slides.push(swipePage('me-photos', 'route', `Just you, out in ${label}`, pages.solo));
  if (pages.crew.length) slides.push(swipePage('crew-photos', 'fizz', 'You and the crew', pages.crew));
  if (pages.collage.length) {
    slides.push({
      key: 'collage',
      art: 'spill',
      images: pages.collage.length,
      render: (c, u, s) => (
        <>
          <Animated.Text entering={rise(100)} style={{ color: c.ink, fontSize: u * 7.5, fontWeight: '900', textAlign: 'center', marginBottom: u * 4 }}>{`Your best of ${label}`}</Animated.Text>
          <Collage u={u} photos={pages.collage} settled={s} />
        </>
      ),
    });
  }
  if (w.crew.length) {
    slides.push({
      key: 'crew',
      art: 'skyline',
      images: 0,
      render: (c, u, s) => (
        <Ranked c={c} u={u} settled={s} title="Your crew"
          rows={w.crew.map((m) => ({ key: m.uid, title: m.name, sub: m.nightKeys ? `${m.nightKeys.length} ${m.nightKeys.length === 1 ? 'night' : 'nights'} together` : undefined, uri: m.photo, person: true }))} />
      ),
    });
  }
  if (isPro || purchasesSupported) slides.push({
    key: 'deep',
    art: 'route',
    images: 0,
    locked: !isPro,
    render: (c, u, s) => (
      <Ranked c={c} u={u} settled={s} title="The deep cut"
        rows={[
          { key: 'v', title: `${w.deep.distinctVenues} different venues` },
          ...(w.deep.busiestWeekday ? [{ key: 'w', title: `${w.deep.busiestWeekday}s were your night` }] : []),
          ...(w.deep.latestArrival ? [{ key: 'l', title: `Latest arrival ${w.deep.latestArrival}` }] : []),
          { key: 's', title: `${w.deep.squadNights} squad ${w.deep.squadNights === 1 ? 'night' : 'nights'}` },
        ]} />
    ),
  });
  if (w.persona) {
    slides.push({
      key: 'persona',
      art: 'neon',
      images: 0,
      render: (c, u) => <Headline c={c} u={u} size={12} text={w.persona!} sub={`That was your ${label} on a night out.`} />,
    });
  }
  if (w.percentiles) {
    const p = w.percentiles;
    slides.push({
      key: 'pct',
      art: 'fizz',
      images: 0,
      render: (c, u) => (
        <Headline c={c} u={u} size={8.5} text={`You were in the top ${pct(p.nights)} of BarHoppers`}
          sub={`For nights out. And the top ${pct(p.venues)} for different venues.`} />
      ),
    });
  }
  slides.push({
    key: 'outro',
    art: 'skyline',
    images: 0,
    render: (c, u) => <Headline c={c} u={u} size={9.5} text="Thanks for going out with us" sub="See you out there. Here's your summary." />,
  });
  slides.push({
    key: 'summary',
    art: 'spill',
    images: topVenue?.photo ? 1 : 0,
    final: true,
    render: (c, u, s) => (
      <>
        {topVenue ? (
          <Animated.View entering={ZoomIn.duration(500).delay(100)} style={{ alignSelf: 'center', marginBottom: u * 6 }}>
            <Tile c={c} u={u} size={50} uri={topVenue.photo} label={topVenue.name} settled={s} />
          </Animated.View>
        ) : null}
        <Animated.View entering={rise(300)} style={{ flexDirection: 'row' }}>
          <View style={{ flex: 1, marginRight: u * 3 }}>
            <Text style={{ color: c.muted, fontSize: u * 3.4, fontWeight: '800', marginBottom: u * 1.5 }}>Top spots</Text>
            {w.topVenues.slice(0, 5).map((v, i) => (
              <Text key={v.venueKey} style={{ color: c.ink, fontSize: u * 3.8, fontWeight: '800', marginBottom: u * 0.8 }} numberOfLines={1}>{`${i + 1} ${v.name}`}</Text>
            ))}
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ color: c.muted, fontSize: u * 3.4, fontWeight: '800', marginBottom: u * 1.5 }}>{w.crew.length ? 'Crew' : 'Persona'}</Text>
            {w.crew.length
              ? w.crew.slice(0, 5).map((m, i) => (
                  <Text key={m.uid} style={{ color: c.ink, fontSize: u * 3.8, fontWeight: '800', marginBottom: u * 0.8 }} numberOfLines={1}>{`${i + 1} ${m.name}`}</Text>
                ))
              : <Text style={{ color: c.ink, fontSize: u * 3.8, fontWeight: '800' }}>{w.persona ?? 'The Good-Timer'}</Text>}
          </View>
        </Animated.View>
        <Animated.View entering={rise(500)} style={{ marginTop: u * 5 }}>
          <Text style={{ color: c.muted, fontSize: u * 3.4, fontWeight: '800' }}>Nights out</Text>
          <Text style={{ color: c.ink, fontSize: u * 11, fontWeight: '900' }}>{w.nights}</Text>
          <Text style={{ color: c.muted, fontSize: u * 3.2, fontWeight: '800', marginTop: u * 1 }}>{`BARHOP WRAPPED · ${label.toUpperCase()}`}</Text>
        </Animated.View>
      </>
    ),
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

// DEV only: the app icon stands in for every photo, so the photo slides can be previewed offline.
function samplePhotos(): CardPhoto[] {
  // A bundled image is a module id on a phone and a URL (or {uri}) on web, where resolveAssetSource doesn't exist.
  const asset: unknown = require('../../assets/icon.png');
  const uri = typeof asset === 'string' ? asset
    : asset && typeof asset === 'object' && 'uri' in asset ? String((asset as { uri: string }).uri)
    : Image.resolveAssetSource?.(asset as number)?.uri ?? '';
  const people: (CardPhoto['people'])[] = ['solo', 'solo', 'solo', 'crew', 'crew', undefined];
  return people.map((p, i) => ({
    memoryId: `sample${i}`, backUrl: uri, frontUrl: uri, venueKey: 'a', venueName: 'Hallmark House',
    nightKey: `2027-11-0${i + 1}`, likeCount: 9 - i, ...(p ? { people: p } : {}),
  }));
}

// ── Screen ─────────────────────────────────────────────────────────────────

export default function StoryScreen({ navigation, route }: Props) {
  const { kind, id } = route.params;
  const { user, profile } = useAuth();
  const { friends } = useFriends();
  const { isPro } = useConsumerSubscription();
  const insets = useSafeAreaInsets();
  const { width: screenW, height: screenH } = useWindowDimensions();
  // The card fills the width; the bars above and below take what's left.
  const cardW = Math.min(screenW, ((screenH - insets.top - insets.bottom - 110) * 9) / 16);
  const firstName = (profile?.displayName ?? '').trim().split(/\s+/)[0] ?? '';

  const [slides, setSlidesState] = useState<Slide[] | null>(null);
  const [index, setIndex] = useState(0);
  const [settled, setSettled] = useState<Record<string, number>>({});
  const [entered, setEntered] = useState(false);
  const [theme, setTheme] = useState<CardThemeName>('brand');
  // Free accounts always see the BarHop + QR footer; Pro doesn't, except in the shared image.
  const [capturing, setCapturing] = useState(false);
  const [upsell, setUpsell] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [zoomUri, setZoomUri] = useState<string | null>(null);
  const [held, setHeld] = useState(false);
  const [hidePicker, setHidePicker] = useState(false);
  const [screenReader, setScreenReader] = useState(false);
  const activeTheme = isPro ? theme : 'brand';
  const holdSlide = useCallback(() => setHeld(true), []);
  const cardRef = useRef<View>(null);

  // Friendship snapshots replace the array on every update (a push-token refresh,
  // say), so the reload keys on the friend ids and reads the array through a ref.
  const friendsRef = useRef(friends);
  friendsRef.current = friends;
  const friendKey = friends.map((f) => f.id).sort().join();
  const loadSeq = useRef(0);
  const currentKey = useRef<string | undefined>(undefined);

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    const setSlides = (s: Slide[]) => {
      if (seq !== loadSeq.current) return; // a slower, older load never overwrites a newer one
      setSlidesState(s);
      const same = s.findIndex((x) => x.key === currentKey.current);
      if (same >= 0) setIndex(same);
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
        const photo = night.photos[0];
        return setSlides([{
          key: 'night',
          art: 'route',
          images: photo ? 2 : 0,
          hides: [{ kind: 'nights', key: id, label: 'Hide this night' }, ...night.venues.map((v) => hideVenue({ venueKey: v.venueKey, name: v.name }))],
          render: (c, u, s) => (
            <>
              <Animated.Text entering={rise(100)} style={{ color: c.muted, fontSize: u * 3.8, fontWeight: '800', textAlign: 'center' }}>{nightLabel(id).toUpperCase()}</Animated.Text>
              <Headline c={c} u={u} size={11} text="Last night" delay={200} />
              <View style={{ marginTop: u * 4 }}>
                {nightRows(night.venues).map((r, i) => (
                  <Animated.Text key={r.key} entering={rise(350 + i * 120)} style={{ color: c.ink, fontSize: u * 5.4, fontWeight: '900', textAlign: 'center', marginBottom: u * 1.2 }} numberOfLines={1}>{r.title}</Animated.Text>
                ))}
              </View>
              {photo ? <View style={{ marginVertical: u * 4 }}><Photo p={photo} u={u} w={u * (night.crew.length ? 38 : 54)} settled={s} /></View> : null}
              {night.crew.length ? <CrewRow c={c} u={u} crew={night.crew} /> : null}
            </>
          ),
        }]);
      }
      if (__DEV__ && id.startsWith('sample')) {
        const sample = samplePhotos();
        return setSlides(wrappedSlides(sampleWrapped(kind === 'year'), sample[0], photoPages(sample), isPro, firstName));
      }
      markRecapSeen(`${kind}:${id}`);
      const w = await readWrapped(uid, id);
      if (!w) return setSlides([]);
      const view = await viewWrapped(uid, w, friends);
      setSlides(wrappedSlides(view.doc, view.topPhoto, view.photos, isPro, firstName));
    } catch (error) {
      console.warn('[StoryScreen] load failed:', error);
      setSlides([]);
    }
  }, [kind, id, user?.uid, friendKey, isPro, firstName]);

  useEffect(() => {
    load();
  }, [load]);

  // A reload can drop slides (a friend removed, a venue hidden): stay inside the new list.
  const at = slides ? Math.max(0, Math.min(index, slides.length - 1)) : 0;
  const slide = slides?.[at];
  currentKey.current = slide?.key;
  // A one-slide story (photo, bundle, morning-after) waits for the user, like the summary.
  const last = !!slide && (!!slide.final || slides!.length === 1);
  const ready = !!slide && entered && (settled[slide.key] ?? 0) >= slide.images;
  const onSettled = useCallback(() => {
    if (slide) setSettled((s) => ({ ...s, [slide.key]: (s[slide.key] ?? 0) + 1 }));
  }, [slide]);

  const step = useCallback((delta: number) => {
    if (!slides) return;
    const next = at + delta;
    if (next < 0) return;
    if (next >= slides.length) return navigation.goBack();
    setSettled((s) => ({ ...s, [slides[next].key]: 0 }));
    setIndex(next);
  }, [slides, at, navigation]);

  // Entrance gate and auto-advance, restarted on every slide. Paused while the
  // share sheet or the upsell is open; the summary slide waits for the user.
  const progress = useSharedValue(0);
  useEffect(() => {
    AccessibilityInfo.isScreenReaderEnabled().then(setScreenReader).catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener('screenReaderChanged', setScreenReader);
    return () => sub.remove();
  }, []);
  const paused = sharing || upsell || zoomUri !== null || held || hidePicker || screenReader;
  useEffect(() => {
    setEntered(false);
    setHeld(false);
    const t = setTimeout(() => setEntered(true), ENTRANCE_MS);
    return () => clearTimeout(t);
  }, [slide?.key, activeTheme]);
  const shown = useRef({ key: '', ms: 0 }); // time this slide has already been on screen
  useEffect(() => {
    if (!slide || last) {
      cancelAnimation(progress);
      return;
    }
    if (shown.current.key !== slide.key) shown.current = { key: slide.key, ms: 0 };
    if (paused) {
      cancelAnimation(progress);
      return;
    }
    const left = Math.max(0, SLIDE_MS - shown.current.ms);
    const began = Date.now();
    progress.value = shown.current.ms / SLIDE_MS;
    progress.value = withTiming(1, { duration: left, easing: Easing.linear });
    const t = setTimeout(() => step(1), left);
    return () => {
      clearTimeout(t);
      shown.current.ms += Date.now() - began;
    };
  }, [slide?.key, last, paused, step]);
  const fillStyle = useAnimatedStyle(() => ({ width: `${progress.value * 100}%` }));

  async function share() {
    if (!slide || !cardRef.current) return;
    setSharing(true);
    setCapturing(true);
    try {
      // Every share carries the footer, whatever the tier: show it, let it paint, then capture.
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const uri = await captureRef(cardRef, { format: 'png', width: CARD_WIDTH, height: CARD_HEIGHT, result: 'tmpfile' });
      setCapturing(false);
      await Sharing.shareAsync(uri, { mimeType: 'image/png', dialogTitle: 'Share to WhatsApp or Instagram' });
    } catch (error) {
      console.warn('[StoryScreen] share failed:', error);
      Alert.alert("Couldn't share", 'Try again in a moment.');
    } finally {
      setCapturing(false);
      setSharing(false);
    }
  }

  function hide() {
    const hides = slide?.hides ?? [];
    if (hides.length === 1) confirmHide(hides[0]);
    else if (hides.length > 1) setHidePicker(true);
  }

  function confirmHide(h: HideOption) {
    const uid = user?.uid;
    setHidePicker(false);
    if (!uid) return;
    setSharing(true); // pauses auto-advance while the alert is up
    Alert.alert(h.label, 'It will be left out of every recap. Undo it in Profile → Wrapped Settings.', [
      { text: 'Cancel', style: 'cancel', onPress: () => setSharing(false) },
      {
        text: 'Hide',
        style: 'destructive',
        onPress: async () => {
          try {
            await hideFromRecaps(uid, h.kind, h.key);
          } catch (e) {
            console.warn('[StoryScreen] hide failed:', e);
            setSharing(false);
            Alert.alert("Couldn't hide that", 'Try again in a moment.');
            return;
          }
          refreshRecaps();
          setSharing(false);
          setIndex(0);
          setSettled({});
          load();
        },
      },
    ], { cancelable: true, onDismiss: () => setSharing(false) });
  }

  const proOnly = (fn: () => void) => () => (isPro ? fn() : setUpsell(true));
  const themeNames = Object.keys(CARD_THEMES) as CardThemeName[];
  const c = colourwayFor(activeTheme, at);
  // Slide content starts 9% in from the card edge; the strips stop at 8%.
  const zoneW = (screenW - cardW) / 2 + cardW * 0.08;

  return (
    <View style={[styles.root, { paddingTop: insets.top + 6, paddingBottom: insets.bottom + 8 }]}>
      <View style={styles.topBar}>
        <View style={styles.progress}>
          {(slides ?? []).map((s, i) => (
            <View key={s.key} style={styles.dash}>
              {i < at ? <View style={[styles.dashFill, { width: '100%' }]} /> : i === at ? <Animated.View style={[styles.dashFill, last ? { width: '100%' } : fillStyle]} /> : null}
            </View>
          ))}
        </View>
        <Pressable onPress={() => navigation.goBack()} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close">
          <Ionicons name="close" size={26} color="#FFFFFF" />
        </Pressable>
      </View>

      {slides === null ? (
        <ActivityIndicator style={styles.fill} color="#FFFFFF" />
      ) : !slide ? (
        <View style={[styles.fill, styles.center]}>
          <Text style={styles.empty}>Nothing to show here yet.</Text>
        </View>
      ) : (
        <View style={[styles.fill, styles.center]}>
          {/* Tapping the card steps forward. Images inside are their own Pressables,
              so a tap on one enlarges it instead. accessible={false} keeps those image
              buttons reachable by screen readers; the edge strips below are the
              labelled Previous / Next controls. */}
          <Pressable onPress={() => step(1)} accessible={false}>
          <ZoomContext.Provider value={setZoomUri}>
          <HoldContext.Provider value={holdSlide}>
          {/* key remounts the card, so every slide replays its entrance motion. */}
          <ShareCard key={`${slide.key}:${activeTheme}`} ref={cardRef} colourway={c} art={slide.art} watermark={!isPro || capturing} width={cardW}>
            {(cc, u) =>
              slide.locked ? (
                <View style={{ alignItems: 'center' }}>
                  <Ionicons name="lock-closed" size={u * 16} color={cc.ink} />
                  <Headline c={cc} u={u} size={8} text="The deep cut is Pro" sub="Your busiest night, latest arrival and squad nights." />
                </View>
              ) : (
                slide.render(cc, u, onSettled)
              )
            }
          </ShareCard>
          </HoldContext.Provider>
          </ZoomContext.Provider>
          </Pressable>
          {/* Narrow edge strips, clear of the images: left goes back, right goes forward. */}
          <Pressable style={[styles.zone, { left: 0, width: zoneW }]} onPress={() => step(-1)} accessibilityRole="button" accessibilityLabel="Previous slide" />
          <Pressable style={[styles.zone, { right: 0, width: zoneW }]} onPress={() => step(1)} accessibilityRole="button" accessibilityLabel="Next slide" />
        </View>
      )}

      {slide ? (
        <View style={styles.bottomBar}>
          <View style={styles.side}>
            {isPro || purchasesSupported ? <Pressable
              onPress={proOnly(() => {
                setTheme(themeNames[(themeNames.indexOf(theme) + 1) % themeNames.length]);
                setSettled((s) => ({ ...s, [slide.key]: 0 }));
              })}
              hitSlop={8} style={styles.iconButton} accessibilityRole="button" accessibilityLabel={`Change colours${isPro ? '' : ', Pro'}`}
            >
              <Ionicons name="color-palette-outline" size={22} color="#FFFFFF" />
            </Pressable> : null}
          </View>
          <Pressable
            onPress={slide.locked ? () => setUpsell(true) : share}
            disabled={sharing || (!slide.locked && !ready)}
            style={[styles.share, (sharing || (!slide.locked && !ready)) && styles.dim]}
            accessibilityRole="button"
          >
            <Ionicons name={slide.locked ? 'lock-open-outline' : 'share-outline'} size={18} color="#0A0A0A" />
            <Text style={styles.shareText}>{slide.locked ? 'Unlock with Pro' : sharing ? 'Sharing…' : 'Share this story'}</Text>
          </Pressable>
          <View style={[styles.side, { justifyContent: 'flex-end' }]}>
            {slide.final ? (
              <Pressable onPress={() => { setSettled({}); setIndex(0); }} hitSlop={8} style={styles.iconButton} accessibilityRole="button" accessibilityLabel="Replay from the beginning">
                <Ionicons name="refresh" size={22} color="#FFFFFF" />
              </Pressable>
            ) : null}
            {slide.hides?.length ? (
              <Pressable onPress={hide} hitSlop={8} style={styles.iconButton} accessibilityRole="button" accessibilityLabel={slide.hides.length === 1 ? slide.hides[0].label : 'Hide from recaps'}>
                <Ionicons name="eye-off-outline" size={22} color="#FFFFFF" />
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}

      {/* Pick what to hide when a slide offers more than one thing. */}
      <Modal visible={hidePicker} transparent animationType="fade" onRequestClose={() => setHidePicker(false)}>
        <Pressable style={styles.sheetBackdrop} onPress={() => setHidePicker(false)} accessibilityRole="button" accessibilityLabel="Close">
          <View style={[styles.sheet, { paddingBottom: insets.bottom + 12 }]}>
            <Text style={styles.sheetTitle}>Hide from recaps</Text>
            {(slide?.hides ?? []).map((h) => (
              <Pressable key={`${h.kind}:${h.key}`} onPress={() => confirmHide(h)} style={styles.sheetRow} accessibilityRole="button" accessibilityLabel={h.label}>
                <Ionicons name={h.kind === 'nights' ? 'moon-outline' : 'location-outline'} size={20} color="#FFFFFF" />
                <Text style={styles.sheetRowText} numberOfLines={1}>{h.label}</Text>
              </Pressable>
            ))}
            <Pressable onPress={() => setHidePicker(false)} style={styles.sheetRow} accessibilityRole="button">
              <Text style={[styles.sheetRowText, styles.sheetCancel]}>Cancel</Text>
            </Pressable>
          </View>
        </Pressable>
      </Modal>

      {/* Full-screen view of a tapped image; the story is paused until it closes. */}
      <Modal visible={zoomUri !== null} transparent animationType="fade" onRequestClose={() => setZoomUri(null)}>
        <Pressable style={styles.lightbox} onPress={() => setZoomUri(null)} accessibilityRole="button" accessibilityLabel="Close photo">
          {zoomUri ? <Image source={{ uri: zoomUri }} style={styles.lightboxImage} resizeMode="contain" accessibilityIgnoresInvertColors /> : null}
          <View style={[styles.lightboxClose, { top: insets.top + 12 }]}>
            <Ionicons name="close" size={28} color="#FFFFFF" />
          </View>
        </Pressable>
      </Modal>

      <ProUpsellModal
        visible={upsell}
        title="Make your cards yours"
        message="Pro adds Wrapped deep stats, more colour sets and a clean view without the BarHop footer."
        onClose={() => setUpsell(false)}
        source="story"
      />
    </View>
  );
}

// The story chrome is always black, like the cards' own frame, in both app themes.
const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000000' },
  topBar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, marginBottom: 8 },
  progress: { flex: 1, flexDirection: 'row', marginRight: 12 },
  dash: { flex: 1, height: 3, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.3)', marginRight: 4, overflow: 'hidden' },
  dashFill: { height: 3, backgroundColor: '#FFFFFF' },
  fill: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center' },
  empty: { color: '#BBBBBB', fontSize: 16 },
  bottomBar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingTop: 10 },
  side: { flex: 1, flexDirection: 'row' },
  iconButton: { padding: 8 },
  share: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#FFFFFF', borderRadius: 999, paddingVertical: 11, paddingHorizontal: 20 },
  shareText: { color: '#0A0A0A', fontWeight: '800', fontSize: 15 },
  dim: { opacity: 0.5 },
  zone: { position: 'absolute', top: 0, bottom: 0 },
  sheetBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#1A1A1A', borderTopLeftRadius: 18, borderTopRightRadius: 18, paddingTop: 16, paddingHorizontal: 12 },
  sheetTitle: { color: '#B5B5B5', fontSize: 13, fontWeight: '800', marginHorizontal: 8, marginBottom: 6 },
  sheetRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, paddingHorizontal: 8 },
  sheetRowText: { color: '#FFFFFF', fontSize: 16, fontWeight: '600', flexShrink: 1 },
  sheetCancel: { color: '#B5B5B5' },
  lightbox: { flex: 1, backgroundColor: 'rgba(0,0,0,0.95)', alignItems: 'center', justifyContent: 'center' },
  lightboxImage: { width: '100%', height: '85%' },
  lightboxClose: { position: 'absolute', right: 16 },
});
