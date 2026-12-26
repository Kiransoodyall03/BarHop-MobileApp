import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import MapView, { Marker, Polyline } from 'react-native-maps';
import * as Location from 'expo-location';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useBottomTabBarHeight } from '@react-navigation/bottom-tabs';
import { useIsFocused, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import Avatar from '../components/Avatar';
import FoursquareCredit from '../components/FoursquareCredit';
import MemoryFab from '../components/MemoryFab';
import { EmberPin, MemoryPin } from '../components/map/MapPins';
import PlanSheet from '../components/map/PlanSheet';
import TonightRail from '../components/map/TonightRail';
import ProUpsellModal from '../components/ProUpsellModal';
import VenueMemoriesSheet from '../components/VenueMemoriesSheet';
import WrappedLocationSheet from '../components/WrappedLocationSheet';
import { shouldAskForAutomaticNights } from '../components/WrappedProfileSection';
import { useAuth } from '../context/AuthContext';
import { useFriends } from '../context/FriendsContext';
import { useSquad } from '../context/SquadContext';
import { useConsumerSubscription } from '../hooks/useConsumerSubscription';
import { useLiveLocationTracking } from '../hooks/useLiveLocationTracking';
import { nightKeyOf } from '../deck/time';
import { useMemoryFeed } from '../hooks/useMemoryFeed';
import { usePlanRoute } from '../hooks/usePlanRoute';
import type { RootStackParamList } from '../navigation/AppNavigator';
import {
  addStop,
  ItineraryLimitError,
  itineraryKeyFor,
  listenToItinerary,
  removeStop,
} from '../services/itineraryService';
import type { Memory } from '../services/memoryService';
import { isStubVenueId } from '../services/districtService';
import { fetchLikedVenueIds, fetchVenuesByIds } from '../services/venueService';
import { automaticNightsAvailable, automaticNightsOn, listedVenues } from '../services/visitService';
import { estimateTravel } from '../utils/geo';
import { openInMaps, openInUber } from '../utils/deepLinks';
import { useTheme, useThemedStyles } from '../theme/ThemeContext';
import { LIT_GRADIENT, inkScrim, withAlpha, type ThemeColors } from '../theme/colors';
import { MAP_STYLE } from '../theme/mapStyle';
import { friendUidOf, type Itinerary, type ItineraryStop, type VenueWithId } from '../types';
import { unlitVenues, venuePins } from '../utils/memoryPins';
import type { VisitVenue } from '../utils/visits';
import { LIVE } from '../utils/liveFeatures';

// Fallback map center: Johannesburg CBD (launch market).
const DEFAULT_REGION = {
  latitude: -26.2041,
  longitude: 28.0473,
  latitudeDelta: 0.09,
  longitudeDelta: 0.09,
};

const ROUTE = LIT_GRADIENT[0]; // the plan is orange, so it never reads as a photo
const NOBODY: string[] = []; // one array, so the feed isn't recomputed on every render

// shortcut: only the nearest venues get an ember, cluster them if people want to browse further out.
const MAX_EMBERS = 40;
const RAIL_HEIGHT = 143; // TonightRail and its margin
const PLAN_BAR = 84; // the closed plan sheet, above the tab bar

export default function ItineraryScreen() {
  const { user, profile } = useAuth();
  const { squadId, isInSquad, matchedVenueIds, squad } = useSquad();
  const { friends } = useFriends();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const insets = useSafeAreaInsets();
  const tabBarHeight = useBottomTabBarHeight();
  const { height: windowHeight } = useWindowDimensions();
  const { colors, mode } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { tier, maxItineraryStops, showPro, upgradeCtaLabel } = useConsumerSubscription();

  // The one-itinerary rule: squad plan while in a squad, else personal plan.
  const planKey = user ? itineraryKeyFor(user.uid, isInSquad ? squadId : null) : null;
  const planType: Itinerary['type'] = isInSquad ? 'squad' : 'solo';

  const [itinerary, setItinerary] = useState<Itinerary | null>(null);
  const [planLoading, setPlanLoading] = useState(true);
  const [pickerVisible, setPickerVisible] = useState(false);
  const [upsellVisible, setUpsellVisible] = useState(false);
  const [candidates, setCandidates] = useState<VenueWithId[] | null>(null);
  const [hasLocationPermission, setHasLocationPermission] = useState(false);

  const mapRef = useRef<MapView>(null);
  const isFocused = useIsFocused();

  useLiveLocationTracking({
    uid: user?.uid ?? null,
    squadId: isInSquad ? squadId : null,
    enabled: isFocused && hasLocationPermission,
  });

  // ── Memory map ──
  const [planVisible, setPlanVisible] = useState(true);
  const [planOpen, setPlanOpen] = useState(false);
  const [venues, setVenues] = useState<VisitVenue[]>([]);
  const [openVenue, setOpenVenue] = useState<VisitVenue | null>(null);
  const [askAutoNights, setAskAutoNights] = useState(false);
  const uid = user?.uid ?? null;
  const activeSquadId = isInSquad ? squadId : null;
  const blocked = profile?.blockedUids ?? NOBODY;
  const friendUids = useMemo(() => friends.map((f) => friendUidOf(f, uid ?? '')), [friends, uid]);
  const feed = useMemoryFeed({ active: isFocused, uid, friendUids, squadId: activeSquadId, blocked });

  const storedLocation = useRef(profile?.location);
  storedLocation.current = profile?.location;
  useEffect(() => {
    if (!isFocused) return;
    let live = true;
    listedVenues(storedLocation.current ?? null).then((v) => live && setVenues(v));
    // Asked once, the first time the map opens. The fallback build can't track, so it never asks.
    Promise.all([automaticNightsAvailable(), shouldAskForAutomaticNights(), automaticNightsOn()]).then(
      ([available, ask, on]) => live && available && ask && !on && setAskAutoNights(true)
    );
    return () => {
      live = false;
    };
  }, [isFocused]);

  const tonightKey = nightKeyOf(Date.now());
  const pins = useMemo(
    () => venuePins(Object.values(feed).flat() as Memory[], venues, tonightKey),
    [feed, venues, tonightKey]
  );
  const lit = pins.filter((p) => p.tonight > 0);
  const latitude = profile?.location?.latitude ?? DEFAULT_REGION.latitude;
  const longitude = profile?.location?.longitude ?? DEFAULT_REGION.longitude;
  const embers = useMemo(
    () => unlitVenues(venues, pins, { latitude, longitude }, MAX_EMBERS),
    [venues, pins, latitude, longitude]
  );

  useEffect(() => {
    if (!planKey) return;
    setPlanLoading(true);
    const unsubscribe = listenToItinerary(planKey, (plan) => {
      setItinerary(plan);
      setPlanLoading(false);
    });
    return unsubscribe;
  }, [planKey]);

  // Only CHECK permission (granted during onboarding/profile) — never prompt here.
  useEffect(() => {
    Location.getForegroundPermissionsAsync()
      .then((permission) => setHasLocationPermission(permission.status === 'granted'))
      .catch(() => {});
  }, []);

  const selfInitials = useMemo(() => {
    const name =
      profile?.displayName ||
      [profile?.firstName, profile?.lastName].filter(Boolean).join(' ') ||
      user?.displayName ||
      '';
    return `${(profile?.firstName || name)[0] ?? ''}${(profile?.lastName || '')[0] ?? ''}`.toUpperCase();
  }, [profile?.displayName, profile?.firstName, profile?.lastName, user?.displayName]);

  const stops = useMemo(() => itinerary?.stops ?? [], [itinerary]);
  const mappedStops = useMemo(() => stops.filter((stop) => stop.coords), [stops]);
  const routeLine = useMemo(
    () => mappedStops.map((stop) => ({ latitude: stop.coords!.latitude, longitude: stop.coords!.longitude })),
    [mappedStops]
  );
  // Along the streets once it arrives. Straight lines until then.
  const route = usePlanRoute(routeLine, isFocused);
  const drawnLine = route?.points ?? routeLine;
  // Finite on both tiers — free (3) and pro (5).
  const atCap = stops.length >= maxItineraryStops;

  // Keep every pin (and route) in frame as the plan evolves.
  useEffect(() => {
    if (drawnLine.length === 0) return;
    const timer = setTimeout(() => {
      mapRef.current?.fitToCoordinates(drawnLine, {
        edgePadding: { top: 70, right: 70, bottom: 70, left: 70 },
        animated: true,
      });
    }, 350);
    return () => clearTimeout(timer);
  }, [drawnLine]);

  const initialRegion = useMemo(() => {
    const first = mappedStops[0]?.coords;
    if (first) {
      return { ...DEFAULT_REGION, latitude: first.latitude, longitude: first.longitude };
    }
    if (profile?.location) {
      return {
        ...DEFAULT_REGION,
        latitude: profile.location.latitude,
        longitude: profile.location.longitude,
      };
    }
    return DEFAULT_REGION;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // initialRegion is only read on first mount

  const openPicker = useCallback(async () => {
    if (!user) return;
    setPickerVisible(true);
    setCandidates(null);
    try {
      const ids = isInSquad ? matchedVenueIds : await fetchLikedVenueIds(user.uid);
      const venues = await fetchVenuesByIds(ids);
      const stopIds = new Set(stops.map((stop) => stop.venueId));
      setCandidates(venues.filter((venue) => !stopIds.has(venue.id)));
    } catch (error) {
      console.warn('[ItineraryScreen] failed to load candidates:', error);
      setCandidates([]);
    }
  }, [user, isInSquad, matchedVenueIds, stops]);

  function handleAddStopPress() {
    if (atCap) {
      setUpsellVisible(true);
      return;
    }
    openPicker();
  }

  async function handleAddVenue(venue: VenueWithId) {
    if (!user || !planKey) return;
    if (atCap) {
      setPickerVisible(false);
      setUpsellVisible(true);
      return;
    }
    setPickerVisible(false);
    setPlanOpen(true); // show it landing in the plan
    try {
      // Cap re-checked inside the transaction: catches races where another
      // squad member filled the plan while this picker was open.
      await addStop(planKey, planType, venue, user.uid, maxItineraryStops);
    } catch (error) {
      if (error instanceof ItineraryLimitError) {
        setUpsellVisible(true);
        return;
      }
      console.warn('[ItineraryScreen] failed to add stop:', error);
    }
  }

  function handleRemove(venueId: string) {
    if (!planKey) return;
    removeStop(planKey, venueId).catch((error) =>
      console.warn('[ItineraryScreen] failed to remove stop:', error)
    );
  }

  const closedHeight = PLAN_BAR + tabBarHeight;
  const railShown = lit.length > 0 && !planOpen;
  const openHeight = Math.max(closedHeight, Math.round(windowHeight * 0.52));

  return (
    <View style={styles.container}>
      {/* ── Map: the whole screen, under the plan sheet ─────────────────── */}
      <MapView
        ref={mapRef}
        style={StyleSheet.absoluteFill}
        initialRegion={initialRegion}
        customMapStyle={MAP_STYLE[mode]}
        userInterfaceStyle={mode}
        showsPointsOfInterest={false}
        toolbarEnabled={false}
        mapPadding={{ top: insets.top + 56, right: 0, bottom: planOpen ? openHeight : closedHeight + (railShown ? RAIL_HEIGHT : 0), left: 0 }}
      >
        {embers.map((venue) => (
          <EmberPin key={venue.venueKey} venue={venue} onPress={() => setOpenVenue(venue)} />
        ))}
        {planVisible && mappedStops.map((stop, index) => (
          <Marker
            key={stop.venueId}
            coordinate={{
              latitude: stop.coords!.latitude,
              longitude: stop.coords!.longitude,
            }}
            title={`${index + 1}. ${stop.name}`}
            description={stop.address}
          >
            <View style={styles.pin}>
              <Text style={styles.pinText}>{index + 1}</Text>
            </View>
          </Marker>
        ))}
        {profile?.location && user && (
          <Marker
            key="self"
            coordinate={{
              latitude: profile.location.latitude,
              longitude: profile.location.longitude,
            }}
            title="You"
            anchor={{ x: 0.5, y: 0.5 }}
          >
            <View style={styles.personPin}>
              <Avatar
                photoURL={profile.photoURL}
                initials={selfInitials}
                seed={user.uid}
                size={30}
              />
            </View>
          </Marker>
        )}
        {isInSquad &&
          squad?.members
            .filter((memberUid) => memberUid !== user?.uid)
            .map((memberUid) => {
              const memberLocation = squad.memberLocations?.[memberUid];
              if (!memberLocation) return null;
              const memberName = squad.memberNames?.[memberUid] ?? '';
              const memberInitials = memberName
                .split(' ')
                .map((part) => part[0])
                .filter(Boolean)
                .slice(0, 2)
                .join('')
                .toUpperCase();
              return (
                <Marker
                  key={memberUid}
                  coordinate={{
                    latitude: memberLocation.latitude,
                    longitude: memberLocation.longitude,
                  }}
                  title={memberName || 'Squad member'}
                  anchor={{ x: 0.5, y: 0.5 }}
                >
                  <View style={styles.personPin}>
                    <Avatar
                      photoURL={squad.memberPhotos?.[memberUid]}
                      initials={memberInitials}
                      seed={memberUid}
                      size={30}
                    />
                  </View>
                </Marker>
              );
            })}
        {planVisible && mappedStops.length >= 2 && (
          <>
            {/* A neon tube: a wide glow under a thin bright line. */}
            <Polyline coordinates={drawnLine} strokeColor={withAlpha(ROUTE, 0.3)} strokeWidth={12} />
            <Polyline coordinates={drawnLine} strokeColor={ROUTE} strokeWidth={3} />
          </>
        )}
        {pins.map((pin) => (
          <MemoryPin
            // Its photos and count are in the key: a drawn marker never redraws on Android.
            key={[pin.venue.venueKey, pin.tonight, ...pin.photos.slice(0, 2).map((m) => m.id)].join(':')}
            pin={pin}
            onPress={() => setOpenVenue(pin.venue)}
          />
        ))}
      </MapView>

      <LinearGradient
        colors={[withAlpha(colors.background, 0.9), withAlpha(colors.background, 0)]}
        style={[styles.topShade, { height: insets.top + 84 }]}
        pointerEvents="none"
      />
      <View style={[styles.mapHeader, { top: insets.top + 8 }]}>
        <View style={styles.litPill}>
          <LinearGradient colors={lit.length ? LIT_GRADIENT : [colors.surfaceLight, colors.surfaceLight]} style={styles.litIcon}>
            <Ionicons name="flame" size={15} color={lit.length ? colors.onPrimary : colors.textMuted} />
          </LinearGradient>
          <Text style={styles.litText} numberOfLines={1}>
            {lit.length ? `${lit.length} ${lit.length === 1 ? 'spot' : 'spots'} lit tonight` : 'Light up the first spot'}
          </Text>
        </View>
        <MapButton
          icon={planVisible ? 'eye-outline' : 'eye-off-outline'}
          label={planVisible ? 'Hide the plan on the map' : 'Show the plan on the map'}
          onPress={() => setPlanVisible((v) => !v)}
          styles={styles}
          colors={colors}
        />
        {LIVE.leaderboard ? (
          <MapButton icon="trophy-outline" label="Leaderboard" onPress={() => navigation.navigate('Leaderboard')} styles={styles} colors={colors} />
        ) : null}
        <MapButton icon="qr-code-outline" label="Link my night" onPress={() => navigation.navigate('NightLink')} styles={styles} colors={colors} />
      </View>
      {venues.length > 0 ? <FoursquareCredit style={[styles.mapCredit, { top: insets.top + 54 }]} /> : null}
      {/* ── Dock: tonight's photos, the button, then the plan ───────────── */}
      <View style={styles.dock} pointerEvents="box-none">
        <MemoryFab
          active={isFocused}
          style={styles.fab}
          onOpenCamera={(venueKey) => navigation.navigate('Capture', { venueKey })}
        />
        {railShown ? (
          <View style={styles.rail}><TonightRail pins={lit} onOpen={setOpenVenue} /></View>
        ) : null}
        <PlanSheet
          open={planOpen}
          onToggle={() => setPlanOpen((v) => !v)}
          closedHeight={closedHeight}
          openHeight={openHeight}
          header={
            <View style={styles.listHeader}>
              <Pressable style={styles.listHeading} onPress={() => setPlanOpen((v) => !v)} importantForAccessibility="no">
                <Text style={styles.listTitle}>Tonight&apos;s Plan</Text>
                <Text style={styles.listCount} numberOfLines={1}>
                  {isInSquad ? `Squad of ${squad?.members.length ?? 0} · live` : 'Just you'} · {stops.length}/
                  {Number.isFinite(maxItineraryStops) ? maxItineraryStops : '∞'} stops
                </Text>
              </Pressable>
              <Pressable
                style={({ pressed }) => [
                  styles.addButton,
                  atCap && styles.addButtonLocked,
                  pressed && styles.dim,
                ]}
                onPress={handleAddStopPress}
              >
                <Ionicons
                  name={atCap ? 'lock-closed' : 'add'}
                  size={16}
                  color={atCap ? colors.textMuted : colors.onPrimary}
                />
                <Text style={[styles.addButtonText, atCap && styles.addButtonTextLocked]}>
                  {atCap
                    ? showPro
                      ? `${tier === 'free' ? 'Free' : 'Pro'} plan · ${maxItineraryStops} stops`
                      : 'Plan full'
                    : 'Add Stop'}
                </Text>
              </Pressable>
            </View>
          }
        >
          {planLoading ? (
            <View style={styles.listEmpty}>
              <ActivityIndicator color={colors.primaryText} />
            </View>
          ) : stops.length === 0 ? (
            <View style={styles.listEmpty}>
              <Text style={styles.emptyTitle}>No stops yet</Text>
              <Text style={styles.emptyText}>
                {isInSquad
                  ? 'Add venues your squad matched on to map out the night.'
                  : 'Add venues you swiped right on to map out your night.'}
              </Text>
            </View>
          ) : (
            <ScrollView
              contentContainerStyle={{ paddingBottom: tabBarHeight + 16 }}
              showsVerticalScrollIndicator={false}
            >
              {stops.map((stop, index) => (
                <View key={stop.venueId}>
                  <StopRow
                    stop={stop}
                    index={index}
                    onRemove={() => handleRemove(stop.venueId)}
                    styles={styles}
                    colors={colors}
                  />
                  {index < stops.length - 1 && (
                    <TransitRow
                      from={stop}
                      to={stops[index + 1]}
                      seconds={route?.legSeconds[mappedStops.indexOf(stop)]}
                      walkRoute={!!route?.walk}
                      styles={styles}
                    />
                  )}
                </View>
              ))}
              {/* Google asks for this wherever its walking routes are shown. */}
              {route?.walk ? <Text style={styles.walkNote}>Walking routes may be missing clear pavements. Watch your step.</Text> : null}
              {stops.some((stop) => isStubVenueId(stop.venueId)) ? <FoursquareCredit style={styles.listCredit} /> : null}
            </ScrollView>
          )}
        </PlanSheet>
      </View>

      <AddStopModal
        visible={pickerVisible}
        candidates={candidates}
        isSquad={isInSquad}
        onAdd={handleAddVenue}
        onClose={() => setPickerVisible(false)}
        styles={styles}
        colors={colors}
      />

      <ProUpsellModal
        visible={upsellVisible}
        title="Your plan is full"
        message={
          tier === 'free'
            ? `Free plans hold ${maxItineraryStops} stops. BarHop Pro takes you to 5.`
            : `Plans hold up to ${maxItineraryStops} stops. Remove one to add another.`
        }
        limitMessage={`Your plan holds ${maxItineraryStops} stops. Remove one to add another.`}
        ctaLabel={upgradeCtaLabel}
        source="itinerary"
        onClose={() => setUpsellVisible(false)}
      />

      {uid ? (
        <VenueMemoriesSheet
          venue={isFocused ? openVenue : null} // a modal would cover a screen opened from a link or notification
          feed={feed}
          uid={uid}
          squadId={activeSquadId}
          blocked={blocked}
          onClose={() => setOpenVenue(null)}
          onShare={(kind, id) => {
            setOpenVenue(null);
            navigation.navigate('Story', { kind, id });
          }}
        />
      ) : null}
      <WrappedLocationSheet visible={askAutoNights} onDone={() => setAskAutoNights(false)} />
    </View>
  );
}

function MapButton({ icon, label, onPress, styles, colors }: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  onPress: () => void;
  styles: ReturnType<typeof createStyles>;
  colors: ThemeColors;
}) {
  return (
    <Pressable
      style={({ pressed }) => [styles.mapButton, pressed && styles.dim]}
      onPress={onPress}
      hitSlop={5}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <Ionicons name={icon} size={18} color={colors.text} />
    </Pressable>
  );
}

function StopRow({
  stop,
  index,
  onRemove,
  styles,
  colors,
}: {
  stop: ItineraryStop;
  index: number;
  onRemove: () => void;
  styles: ReturnType<typeof createStyles>;
  colors: ThemeColors;
}) {
  return (
    <View style={styles.stopRow}>
      <View style={styles.stopNumber}>
        <Text style={styles.stopNumberText}>{index + 1}</Text>
      </View>
      {stop.imageUrl ? (
        <Image source={{ uri: stop.imageUrl }} style={styles.stopThumb} />
      ) : (
        <View style={[styles.stopThumb, styles.stopThumbFallback]}>
          <Text>🍸</Text>
        </View>
      )}
      <View style={styles.stopBody}>
        <Text style={styles.stopName} numberOfLines={1}>
          {stop.name}
        </Text>
        <Text style={styles.stopMeta} numberOfLines={1}>
          {stop.category ? `${stop.category} · ` : ''}
          {stop.address}
        </Text>
      </View>
      <Pressable onPress={onRemove} hitSlop={10}>
        <Ionicons name="close-circle" size={22} color={colors.textFaint} />
      </Pressable>
    </View>
  );
}

function TransitRow({
  from,
  to,
  seconds,
  walkRoute,
  styles,
}: {
  from: ItineraryStop;
  to: ItineraryStop;
  /** Google's time for this hop, when the map has the real route. */
  seconds?: number;
  walkRoute: boolean;
  styles: ReturnType<typeof createStyles>;
}) {
  if (!from.coords || !to.coords) {
    return <View style={styles.transitConnector} />;
  }
  const estimate = estimateTravel(from.coords, to.coords);
  // A short hop inside a driving route keeps its walking estimate: Google's time there is for a car.
  const real = seconds && walkRoute === (estimate.mode === 'walk') ? Math.max(1, Math.round(seconds / 60)) : null;
  const label = real ? (walkRoute ? `🚶 ${real} min walk` : `🚗 ${real} min drive`) : estimate.label;
  return (
    <View style={styles.transitRow}>
      <View style={styles.transitConnector} />
      <Text style={styles.transitLabel}>{label}</Text>
      <Pressable
        style={styles.transitButton}
        onPress={() => openInUber(to.coords!.latitude, to.coords!.longitude, to.name)}
      >
        <Text style={styles.transitButtonText}>Uber</Text>
      </Pressable>
      <Pressable
        style={styles.transitButton}
        onPress={() => openInMaps(to.coords!.latitude, to.coords!.longitude, to.name)}
      >
        <Text style={styles.transitButtonText}>Maps</Text>
      </Pressable>
    </View>
  );
}

function AddStopModal({
  visible,
  candidates,
  isSquad,
  onAdd,
  onClose,
  styles,
  colors,
}: {
  visible: boolean;
  candidates: VenueWithId[] | null;
  isSquad: boolean;
  onAdd: (venue: VenueWithId) => void;
  onClose: () => void;
  styles: ReturnType<typeof createStyles>;
  colors: ThemeColors;
}) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.pickerBackdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={styles.pickerSheet}>
          <View style={styles.pickerHeader}>
            <Text style={styles.pickerTitle}>Add a stop</Text>
            <Pressable onPress={onClose} hitSlop={10}>
              <Ionicons name="close" size={22} color={colors.textMuted} />
            </Pressable>
          </View>
          <Text style={styles.pickerSubtitle}>
            {isSquad ? 'Venues your squad matched on' : 'Venues you swiped right on'}
          </Text>

          {!candidates ? (
            <View style={styles.pickerEmpty}>
              <ActivityIndicator color={colors.primaryText} />
            </View>
          ) : candidates.length === 0 ? (
            <View style={styles.pickerEmpty}>
              <Text style={styles.emptyTitle}>
                {isSquad ? 'No squad matches yet' : 'Nothing liked yet'}
              </Text>
              <Text style={styles.emptyText}>
                {isSquad
                  ? 'When your whole squad swipes right on a venue, it lands here.'
                  : 'Swipe right on venues in Discover and they show up here.'}
              </Text>
            </View>
          ) : (
            <FlatList
              data={candidates}
              keyExtractor={(venue) => venue.id}
              ListFooterComponent={candidates.some((v) => v.autoCreated) ? <FoursquareCredit style={styles.listCredit} /> : null}
              renderItem={({ item }) => (
                <View style={styles.candidateRow}>
                  {item.images?.[0] ? (
                    <Image source={{ uri: item.images[0] }} style={styles.stopThumb} />
                  ) : (
                    <View style={[styles.stopThumb, styles.stopThumbFallback]}>
                      <Text>🍸</Text>
                    </View>
                  )}
                  <View style={styles.stopBody}>
                    <Text style={styles.stopName} numberOfLines={1}>
                      {item.name}
                    </Text>
                    <Text style={styles.stopMeta} numberOfLines={1}>
                      {item.category}
                    </Text>
                  </View>
                  <Pressable style={styles.candidateAdd} onPress={() => onAdd(item)}>
                    <Text style={styles.candidateAddText}>Add</Text>
                  </Pressable>
                </View>
              )}
            />
          )}
        </View>
      </View>
    </Modal>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },

    topShade: { position: 'absolute', top: 0, left: 0, right: 0 },
    dock: { position: 'absolute', left: 0, right: 0, bottom: 0 },
    rail: { marginBottom: 14 },
    mapHeader: { position: 'absolute', left: 16, right: 16, flexDirection: 'row', alignItems: 'center', gap: 8 },
    mapCredit: { position: 'absolute', left: 16, paddingHorizontal: 10, borderRadius: 14, overflow: 'hidden', backgroundColor: colors.tabBarBg },
    listCredit: { textAlign: 'center', marginTop: 10 },
    mapButton: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.tabBarBg,
      borderColor: colors.border,
      borderWidth: 1,
    },
    fab: { alignSelf: 'flex-end', marginRight: 16, marginBottom: 14 },
    litPill: {
      flexShrink: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 9,
      marginRight: 'auto',
      backgroundColor: colors.tabBarBg,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: 999,
      padding: 4,
      paddingRight: 15,
    },
    litIcon: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
    litText: { flexShrink: 1, color: colors.text, fontSize: 14, fontWeight: '800' },
    pin: {
      width: 34,
      height: 34,
      borderRadius: 17,
      backgroundColor: ROUTE,
      borderWidth: 2,
      borderColor: '#FFFFFF',
      alignItems: 'center',
      justifyContent: 'center',
    },
    pinText: { color: colors.onPrimary, fontSize: 15, fontWeight: '800' },
    personPin: {
      width: 34,
      height: 34,
      borderRadius: 17,
      borderWidth: 2,
      borderColor: '#FFFFFF',
      overflow: 'hidden',
    },

    listHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: 12,
      paddingBottom: 14,
    },
    listHeading: { flex: 1 },
    listTitle: { color: colors.text, fontSize: 20, fontWeight: '800' },
    listCount: { color: colors.textMuted, fontSize: 13, marginTop: 2 },
    addButton: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      backgroundColor: colors.primary,
      borderRadius: 999,
      paddingHorizontal: 16,
      paddingVertical: 9,
    },
    addButtonLocked: {
      backgroundColor: colors.surfaceLight,
      borderWidth: 1,
      borderColor: colors.border,
    },
    addButtonText: { color: colors.onPrimary, fontSize: 14, fontWeight: '700' },
    addButtonTextLocked: { color: colors.textMuted },
    dim: { opacity: 0.7 },

    listEmpty: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
    emptyTitle: { color: colors.text, fontSize: 17, fontWeight: '700', textAlign: 'center' },
    emptyText: {
      color: colors.textMuted,
      fontSize: 14,
      lineHeight: 20,
      textAlign: 'center',
      marginTop: 6,
    },

    stopRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: 16,
      padding: 12,
    },
    stopNumber: {
      width: 26,
      height: 26,
      borderRadius: 13,
      backgroundColor: ROUTE,
      alignItems: 'center',
      justifyContent: 'center',
    },
    stopNumberText: { color: colors.onPrimary, fontSize: 13, fontWeight: '800' },
    stopThumb: { width: 44, height: 44, borderRadius: 10 },
    stopThumbFallback: {
      backgroundColor: colors.surfaceLight,
      alignItems: 'center',
      justifyContent: 'center',
    },
    stopBody: { flex: 1 },
    stopName: { color: colors.text, fontSize: 15, fontWeight: '700' },
    stopMeta: {
      color: colors.textMuted,
      fontSize: 12,
      marginTop: 2,
      textTransform: 'capitalize',
    },

    transitRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingVertical: 8,
      paddingLeft: 24,
    },
    transitConnector: {
      width: 2,
      height: 22,
      backgroundColor: colors.borderStrong,
      borderRadius: 1,
      marginRight: 2,
    },
    transitLabel: { color: colors.textMuted, fontSize: 13, fontWeight: '600', flex: 1 },
    walkNote: { color: colors.textMuted, fontSize: 12, textAlign: 'center', marginTop: 14 },
    transitButton: {
      borderColor: colors.primary,
      borderWidth: 1,
      borderRadius: 999,
      paddingHorizontal: 12,
      paddingVertical: 5,
    },
    transitButtonText: { color: colors.primaryText, fontSize: 12, fontWeight: '700' },

    pickerBackdrop: {
      flex: 1,
      backgroundColor: inkScrim(0.55),
      justifyContent: 'flex-end',
    },
    pickerSheet: {
      maxHeight: '70%',
      backgroundColor: colors.background,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 20,
      paddingBottom: 34,
    },
    pickerHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
    },
    pickerTitle: { color: colors.text, fontSize: 20, fontWeight: '800' },
    pickerSubtitle: { color: colors.textMuted, fontSize: 13, marginTop: 4, marginBottom: 14 },
    pickerEmpty: { alignItems: 'center', paddingVertical: 36, paddingHorizontal: 16 },
    candidateRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingVertical: 10,
    },
    candidateAdd: {
      backgroundColor: colors.primary,
      borderRadius: 999,
      paddingHorizontal: 16,
      paddingVertical: 7,
    },
    candidateAddText: { color: colors.onPrimary, fontSize: 13, fontWeight: '700' },
  });
