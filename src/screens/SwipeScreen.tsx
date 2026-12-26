import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useBottomTabBarHeight } from '@react-navigation/bottom-tabs';
import { useIsFocused, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import BarHopLogo from '../components/BarHopLogo';
import SwipeDeck, { type SwipeDeckHandle } from '../components/SwipeDeck';
import MatchModal from '../components/MatchModal';
import VenueDetailsSheet from '../components/VenueDetailsSheet';
import VenueFiltersModal from '../components/VenueFiltersModal';
import ProUpsellModal from '../components/ProUpsellModal';
import SquadSwitcherSheet from '../components/SquadSwitcherSheet';
import TuneDeckSheet from '../components/TuneDeckSheet';
import LgbtqConsentSheet from '../components/LgbtqConsentSheet';
import DeckBanner from '../components/DeckBanner';
import DeckDebugOverlay from '../components/DeckDebugOverlay';
import OutOfSwipesModal, {
  canWatchAd,
  rollFreeSwipeBudget,
  SWIPES_PER_REWARD,
} from '../ads/OutOfSwipesModal';
import { useAuth } from '../context/AuthContext';
import { useSquad } from '../context/SquadContext';
import { useFriends } from '../context/FriendsContext';
import { useAreaSelection } from '../context/AreaSelectionContext';
import { useConsumerSubscription } from '../hooks/useConsumerSubscription';
import { useDeckSession } from '../hooks/useDeckSession';
import {
  recordSwipe,
  recordVenueClickThrough,
  recordSquadSwipeActivity,
  undoSwipeRecord,
} from '../services/swipeService';
import {
  addSquadSeen,
  recordSquadSwipe,
  removeSquadLike,
  removeSquadSeen,
  updateSquadFilters,
} from '../services/squadService';
import { tasteStore } from '../services/tasteStore';
import { useDeckConfig } from '../services/deckConfigService';
import { VIBE_MODES } from '../deck/vocab';
import { isSensitiveVenue } from '../deck/features';
import type { SessionDebug, VibeMode } from '../deck/types';
import {
  countActiveFilters,
  normalizeFilters,
  sanitizeFiltersForTier,
} from '../utils/venueFilters';
import { useTheme, useThemedStyles } from '../theme/ThemeContext';
import type { ThemeColors } from '../theme/colors';
import {
  EMPTY_FILTERS,
  type DeckItem,
  type SwipeDirection,
  type VenueFilters,
  type VenueWithId,
} from '../types';
import type { RootStackParamList } from '../navigation/AppNavigator';

// Clearance between the deck's bottom edge and the action buttons row.
const ACTION_BUTTON_CLEARANCE = 86;
// Extra clearance while the "N left" pill sits above the action buttons. It
// lives there, not in the header, so the header fits a 360 dp screen.
const SWIPES_PILL_SPACE = 32;

export default function SwipeScreen() {
  const { user, profile } = useAuth();
  const { squad, squadId, mySquads, isInSquad, isHost, matchedVenueIds, switchTo } = useSquad();
  const { announceLike } = useFriends();
  const { selectedDistrictIds, hasManualAreas } = useAreaSelection();
  const {
    hasUnlimitedSwipes,
    hasAdvancedFilters,
    canRewind,
    hasAreaSelector,
    canTuneDeck,
    showPro,
    upgradeCtaLabel,
  } = useConsumerSubscription();
  const deckConfig = useDeckConfig();
  // The area picker lives on the ROOT stack (like the Paywall), so it needs
  // root typing rather than this tab's navigation prop.
  const rootNavigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const isFocused = useIsFocused();
  const insets = useSafeAreaInsets();
  // A smaller logo below 400 dp keeps the header on one line at 360 dp (squad pill + 3 buttons).
  const logoWidth = useWindowDimensions().width < 400 ? 88 : 104;
  const tabBarHeight = useBottomTabBarHeight();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const deckRef = useRef<SwipeDeckHandle>(null);

  // Swipe-up "About this place" sheet.
  const [detailsVenue, setDetailsVenue] = useState<VenueWithId | null>(null);
  const warnedWriteFailure = useRef(false);

  // ── Deck filters ───────────────────────────────────────────────────────────
  // Solo: personal/local. Squad: the HOST's filters stored on the squad doc,
  // inherited live by every member so decks stay identical for consensus.
  //
  // The solo dietary filter starts from the user's saved profile preference.
  // After that it's fully editable (edits and clears stick), so it's a
  // starting point, not a lock. Squad decks use the host's filters.
  const [soloFilters, setSoloFilters] = useState<VenueFilters>(() => {
    const prefs = profile?.dietaryPreferences;
    return prefs && prefs.length > 0 ? { ...EMPTY_FILTERS, dietary: prefs } : EMPTY_FILTERS;
  });
  const [filtersVisible, setFiltersVisible] = useState(false);
  const [switcherVisible, setSwitcherVisible] = useState(false);
  const [tuneVisible, setTuneVisible] = useState(false);
  const [consentVisible, setConsentVisible] = useState(false);
  const [debugInfo, setDebugInfo] = useState<{ debug: SessionDebug | null; flushMs: number | null } | null>(
    null
  );

  // Squad filters are NEVER sanitized: every member must apply the identical
  // host-set filters or their decks diverge and consensus matching breaks. Solo
  // filters are, so a lapsed subscriber stops getting Pro dimensions for free.
  const activeFilters = isInSquad
    ? normalizeFilters(squad?.filters)
    : sanitizeFiltersForTier(soloFilters, hasAdvancedFilters);

  // The deck: fetching, ranking, live re-ranks and rebuilds all live in the hook.
  // ── Free-tier swipe budget + rewarded gateway ─────────────────────────────
  // Venue swipes decrement it (solo AND squad); ad-card dismissals never do.
  // Pro: unlimited. The budget and the per-ad reward both live in
  // OutOfSwipesModal, which is where a free user meets the limit.
  //
  // Rolled via a lazy initializer, so the 45–55 draw happens ONCE when the tab
  // first mounts. Passing rollFreeSwipeBudget() instead would re-roll on every
  // render and hand the user a different budget mid-session.
  const [remainingSwipes, setRemainingSwipes] = useState(rollFreeSwipeBudget);
  const [swipesModalVisible, setSwipesModalVisible] = useState(false);
  const outOfSwipes = !hasUnlimitedSwipes && remainingSwipes <= 0;

  // Match celebration state — driven by the squad listener so EVERY member's
  // device fires the modal, not just the final swiper's.
  const [matchVenue, setMatchVenue] = useState<VenueWithId | null>(null);
  // Dwell pauses while an overlay or sheet covers the top card.
  const deck = useDeckSession({
    filters: activeFilters,
    focused: isFocused,
    paused: outOfSwipes || !!matchVenue || tuneVisible || filtersVisible || consentVisible,
  });

  useEffect(() => {
    if (!hasUnlimitedSwipes && remainingSwipes === 0) setSwipesModalVisible(true);
  }, [remainingSwipes, hasUnlimitedSwipes]);

  // ── Pro Rewind ────────────────────────────────────────────────────────────
  const [lastSwiped, setLastSwiped] = useState<{
    venue: VenueWithId;
    direction: SwipeDirection;
    inSquad: boolean;
  } | null>(null);
  const [upsell, setUpsell] = useState<{ title: string; message: string; source: string } | null>(
    null
  );

  // A new deck (rebuild) has nothing to rewind into.
  useEffect(() => {
    setLastSwiped(null);
  }, [deck.deckKey]);

  // Set only for SOLO friend matches, where the headcount is me + the friends
  // who already liked it rather than the squad's size.
  const [friendMatchCount, setFriendMatchCount] = useState(0);
  // Venues whose details sheet has already been counted this session. Without
  // this, swiping up on the same card repeatedly inflates the owner's "Profile
  // Expansions" KPI into meaninglessness.
  const countedClickThroughsRef = useRef<Set<string>>(new Set());
  // Venues whose friend-match celebration has already fired this session. A
  // rewind followed by a second right-swipe on the same venue would otherwise
  // replay the modal and re-push every friend who matched on the first one.
  const announcedLikesRef = useRef<Set<string>>(new Set());
  const seenMatchesRef = useRef<Set<string>>(new Set());
  const seededSquadRef = useRef<string | null>(null);

  // Watch for freshly-completed consensus. The first snapshot of a squad seeds
  // the seen-set so pre-existing matches don't replay after an app restart
  // (and never anchor the next-stop lean).
  const { venueById, anchorMatch } = deck;
  useEffect(() => {
    if (!squadId || !squad) {
      seededSquadRef.current = null;
      seenMatchesRef.current = new Set();
      return;
    }
    if (seededSquadRef.current !== squadId) {
      seededSquadRef.current = squadId;
      seenMatchesRef.current = new Set(matchedVenueIds);
      return;
    }
    const fresh = matchedVenueIds.find((id) => !seenMatchesRef.current.has(id));
    if (fresh) {
      matchedVenueIds.forEach((id) => seenMatchesRef.current.add(id));
      // The raw fetched list, so a match on a card filtered out here still finds its venue.
      const venue = venueById(fresh);
      if (venue) setMatchVenue(venue);
      anchorMatch(fresh);
    }
  }, [squadId, squad, matchedVenueIds, venueById, anchorMatch]);

  // Opening the details sheet IS the "profile expansion" the B2B dashboard
  // reports. Counted once per venue per session, and never allowed to block the
  // sheet from opening.
  function openVenueDetails(venue: VenueWithId) {
    setDetailsVenue(venue);
    deck.openDetails(venue);
    if (countedClickThroughsRef.current.has(venue.id)) return;
    countedClickThroughsRef.current.add(venue.id);
    void recordVenueClickThrough(venue.id);
  }

  const deckOnSwiped = deck.onSwiped;
  const handleSwiped = useCallback(
    (item: DeckItem, direction: SwipeDirection, index: number) => {
      const outcome = deckOnSwiped(item, direction, index);
      // Ad cards: dismissal only. No Firestore writes, no ad SDK interaction,
      // and it never costs the user a swipe.
      if (item.kind === 'ad') return;
      if (!user) return;

      const venue = item.venue;
      setLastSwiped({ venue, direction, inSquad: isInSquad });

      const onWriteError = (error: unknown) => {
        console.warn('[SwipeScreen] failed to record swipe:', error);
        if (
          !warnedWriteFailure.current &&
          (error as { code?: string })?.code === 'permission-denied'
        ) {
          warnedWriteFailure.current = true;
          Alert.alert(
            'Swipe not recorded',
            'Firestore rejected the write — the security rules need to allow this. See firestore.rules.example in the project root.'
          );
        }
      };

      // Fire-and-forget: the gesture must never wait on the network.
      if (isInSquad && squadId) {
        // Venue analytics still count squad activity; personal history doesn't.
        recordSquadSwipeActivity(venue.id, direction).catch(onWriteError);
        if (direction === 'right') {
          // The listener effect above raises the match modal for everyone.
          recordSquadSwipe(squadId, venue.id, user.uid).catch(onWriteError);
        }
        // Separate, never awaited before or batched with the writes above.
        addSquadSeen(user.uid, squadId, venue.id);
      } else {
        // Solo right-swipes feed friend matching, but ONLY under the explicit
        // opt-in. Squad swipes never do (see the branch above): a group
        // consensus pick isn't a reliable signal of personal taste.
        // LGBTQ+ and adult venues are never shared, whatever the opt-in says.
        const shareable = !isSensitiveVenue(venue);
        recordSwipe(
          user.uid,
          venue.id,
          direction,
          shareable && profile?.socialDiscoveryEnabled === true,
          outcome?.write ?? undefined
        ).catch(onWriteError);

        // Friends who already liked this venue match instantly — no server
        // round-trip, since their likes are already in memory here. Announced
        // at most once per venue per session; a re-like after a rewind must
        // not re-notify friends who were already told.
        if (shareable && direction === 'right' && !announcedLikesRef.current.has(venue.id)) {
          announcedLikesRef.current.add(venue.id);
          const matchedFriends = announceLike(venue.id);
          if (matchedFriends.length > 0) {
            setFriendMatchCount(matchedFriends.length + 1);
            setMatchVenue(venue);
          }
        }
      }

      // Free-tier budget (venue swipes only); Pro/Elite are unlimited.
      if (!hasUnlimitedSwipes) {
        setRemainingSwipes((current) => Math.max(0, current - 1));
      }
    },
    [
      deckOnSwiped,
      user,
      isInSquad,
      squadId,
      hasUnlimitedSwipes,
      profile?.socialDiscoveryEnabled,
      announceLike,
    ]
  );

  function handleRewind() {
    if (!lastSwiped) return; // nothing cached — safe no-op
    if (!canRewind) {
      setUpsell({
        title: 'Rewind that swipe',
        message: 'Accidental left-swipe? Pro members get unlimited do-overs.',
        source: 'rewind',
      });
      return;
    }
    // 0 is a valid target (the first card), so compare with null.
    const target = deckRef.current?.rewind();
    if (target == null) return;
    const outcome = deck.rewind(target);

    // Undo the swipe's side-effects (venue analytics deliberately stay).
    const { venue, direction, inSquad } = lastSwiped;
    if (user) {
      if (inSquad && squadId) {
        if (direction === 'right') {
          removeSquadLike(squadId, venue.id, user.uid).catch((error) =>
            console.warn('[SwipeScreen] failed to undo squad like:', error)
          );
        }
        removeSquadSeen(user.uid, squadId, venue.id);
      } else {
        // A second look writes its prior record back; a first swipe is deleted.
        const prior = outcome?.venue?.id === venue.id ? outcome.prior : null;
        undoSwipeRecord(user.uid, venue.id, prior).catch((error) =>
          console.warn('[SwipeScreen] failed to undo swipe record:', error)
        );
      }
    }
    setLastSwiped(null);
  }

  function handleAreaPress() {
    if (!hasAreaSelector) {
      setUpsell({
        title: 'Pick your own areas',
        message:
          'Pro members choose exactly which neighbourhoods to swipe in — perfect for planning a night across town.',
        source: 'area-selector',
      });
      return;
    }
    rootNavigation.navigate('AreaSelector');
  }

  function handleTunePress() {
    if (!canTuneDeck) {
      setUpsell({
        title: 'Tune your deck',
        message:
          "Tune your deck to tonight's vibe — chill drinks, dinner first, a big night and more. Pro members pick the mood.",
        source: 'tune-deck',
      });
      return;
    }
    setTuneVisible(true);
  }

  function handleTuneSelect(mode: VibeMode | null) {
    // The one-time consent prompt comes first, the first time LGBTQ+ is picked.
    if (mode === 'lgbtq' && (tasteStore.get().doc?.lgbtq?.consent ?? null) === null) {
      // iOS can't present the consent Modal while the Tune Modal is still dismissing.
      setTimeout(() => setConsentVisible(true), 350);
      return;
    }
    tasteStore.setVibe(mode);
  }

  function handleApplyFilters(filters: VenueFilters) {
    if (isInSquad) {
      if (isHost && squadId) {
        updateSquadFilters(squadId, filters).catch((error) =>
          console.warn('[SwipeScreen] failed to update squad filters:', error)
        );
      }
    } else {
      setSoloFilters(filters);
    }
  }

  if (deck.loading || deck.error) {
    return (
      <View style={[styles.centered, { paddingBottom: tabBarHeight }]}>
        {deck.error ? (
          <>
            <Text style={styles.emptyTitle}>Something went wrong</Text>
            <Text style={styles.emptySubtitle}>{deck.error}</Text>
            <Pressable style={styles.retryButton} onPress={deck.refresh}>
              <Text style={styles.retryButtonText}>Try Again</Text>
            </Pressable>
          </>
        ) : (
          <>
            <ActivityIndicator size="large" color={colors.primaryText} />
            <Text style={styles.loadingText}>Finding tonight&apos;s spots…</Text>
          </>
        )}
      </View>
    );
  }

  const deckExhausted = deck.exhausted;
  const activeFilterCount = countActiveFilters(activeFilters);
  const showSwipesPill = !hasUnlimitedSwipes && remainingSwipes <= 5 && !outOfSwipes && !deckExhausted;

  return (
    <View style={styles.container}>
      <View style={[styles.header, { top: insets.top + 8 }]}>
        {/* Dev builds: long-press the logo for the "why this card" overlay. */}
        <Pressable
          disabled={!__DEV__}
          onLongPress={() => setDebugInfo({ debug: deck.debug(), flushMs: deck.flushMs() })}
        >
          <BarHopLogo width={logoWidth} />
        </Pressable>
        <View style={styles.headerPills}>
          {/* Solo/squad switcher. Hidden entirely for users with no squads —
              there is nothing to switch between, and solo is the only mode. */}
          {mySquads.length > 0 && (
            <Pressable
              style={({ pressed }) => [styles.pill, pressed && styles.pillPressed]}
              onPress={() => setSwitcherVisible(true)}
              hitSlop={6}
            >
              <Text style={styles.pillText}>
                {isInSquad && squad
                  ? `🍻 ${squad.pin} · ${squad.members.length}`
                  : '🕺 Solo'}
              </Text>
              <Ionicons name="chevron-down" size={13} color={colors.text} />
            </Pressable>
          )}
          {/* Area picker — Pro. Hidden in squad mode: a squad's deck is the
              union of its members' districts and must stay identical for
              everyone, so one member re-pointing it would break consensus. */}
          {!isInSquad && showPro && (
            <Pressable style={styles.filterButton} onPress={handleAreaPress}>
              <Ionicons
                name={hasManualAreas ? 'location' : 'map-outline'}
                size={18}
                color={hasManualAreas ? colors.primaryText : colors.text}
              />
              {hasManualAreas && (
                <View style={styles.filterBadge}>
                  <Text style={styles.filterBadgeText}>{selectedDistrictIds.length}</Text>
                </View>
              )}
            </Pressable>
          )}
          {/* Tune my deck — Pro. Only reorders the deck, so it is safe in squads too. */}
          {showPro && (
            <Pressable
              style={styles.filterButton}
              onPress={handleTunePress}
              accessibilityRole="button"
              accessibilityLabel="Tune my deck"
            >
              <Ionicons
                name="color-wand-outline"
                size={18}
                color={deck.vibe ? colors.primaryText : colors.text}
              />
            </Pressable>
          )}
          <Pressable style={styles.filterButton} onPress={() => setFiltersVisible(true)}>
            <Ionicons name="options-outline" size={18} color={colors.text} />
            {activeFilterCount > 0 && (
              <View style={styles.filterBadge}>
                <Text style={styles.filterBadgeText}>{activeFilterCount}</Text>
              </View>
            )}
          </Pressable>
        </View>
      </View>

      {/*
        The deck stays mounted (below the loading guard) for the life of a deck
        key, so it keeps its internal card position. The out-of-swipes and
        exhausted states render as overlays ON TOP — a full-cover View that
        captures touches, freezing the deck without unmounting it. Previously the
        out-of-swipes case swapped the whole deck out; remounting after the
        rewarded ad reset the position to 0 and replayed already-swiped cards.
      */}
      <View
        style={[
          styles.deckColumn,
          {
            marginTop: insets.top + 52,
            marginBottom:
              tabBarHeight + ACTION_BUTTON_CLEARANCE + (showSwipesPill ? SWIPES_PILL_SPACE : 0),
          },
        ]}
      >
        {deck.banner && (
          <DeckBanner
            banner={deck.banner}
            onUseLocation={deck.requestLocation}
            onPickAreas={() => rootNavigation.navigate('AreaSelector')}
          />
        )}
        <View style={styles.deckArea}>
          <SwipeDeck
            key={deck.deckKey}
            ref={deckRef}
            items={deck.items}
            onSwiped={handleSwiped}
            onSwipeUp={openVenueDetails}
            onGestureSignal={deck.onGestureSignal}
            onMediaTap={deck.onMediaTap}
          />
        </View>
      </View>

      {outOfSwipes ? (
        // Budget exhausted — overlay blocks swiping (and hides the action
        // buttons) while the deck stays mounted behind it, so watching an ad
        // resumes from the next unseen card instead of the start.
        <View style={[styles.emptyOverlay, { paddingBottom: tabBarHeight }]}>
          <Text style={styles.emptyEmoji}>🥃</Text>
          <Text style={styles.emptyTitle}>You&apos;re out of swipes</Text>
          <Text style={styles.emptySubtitle}>
            {canWatchAd
              ? `Watch a quick ad for ${SWIPES_PER_REWARD} more swipes, or go unlimited with Pro.`
              : 'Go unlimited with Pro.'}
          </Text>
          <Pressable style={styles.retryButton} onPress={() => setSwipesModalVisible(true)}>
            <Text style={styles.retryButtonText}>Get More Swipes</Text>
          </Pressable>
        </View>
      ) : deckExhausted ? (
        <View style={[styles.emptyOverlay, { paddingBottom: tabBarHeight }]}>
          <Text style={styles.emptyEmoji}>🌙</Text>
          <Text style={styles.emptyTitle}>No more venues tonight</Text>
          <Text style={styles.emptySubtitle}>
            {activeFilterCount > 0
              ? 'Nothing else matches the current filters. Loosen them or check back later.'
              : isInSquad && !squad?.deckDistrictIds?.length
                ? // Nobody in the squad has a stored location, so there are no
                  // districts to draw venues from — distinct from having seen
                  // them all, and fixable by the user.
                  'Turn on location (Profile → Account Settings → Location) so BarHop can find spots near your squad.'
                : isInSquad
                  ? 'Your squad has seen every spot in town. Fingers crossed a match landed.'
                  : "You've seen every spot in town. Check back soon — new venues join BarHop all the time."}
          </Text>
          <Pressable style={styles.retryButton} onPress={deck.refresh}>
            <Text style={styles.retryButtonText}>Refresh</Text>
          </Pressable>
          {lastSwiped && showPro && (
            <Pressable style={styles.rewindLink} onPress={handleRewind}>
              <Ionicons name="arrow-undo" size={16} color={colors.accent} />
              <Text style={styles.rewindLinkText}>Rewind last swipe</Text>
            </Pressable>
          )}
        </View>
      ) : (
        <>
          {showSwipesPill && (
            <View style={[styles.swipesPillRow, { bottom: tabBarHeight + 12 + 60 + 8 }]}>
              <View style={styles.pill}>
                <Text style={styles.pillText}>🔥 {remainingSwipes} left</Text>
              </View>
            </View>
          )}
          <View style={[styles.actions, { bottom: tabBarHeight + 12 }]}>
            {/* Pro Rewind — accent colour, visually distinct, disabled with no cache */}
            {showPro && (
              <Pressable
                style={[
                  styles.actionButton,
                  styles.actionRewind,
                  !lastSwiped && styles.actionDisabled,
                ]}
                onPress={handleRewind}
                disabled={!lastSwiped}
              >
                <Ionicons name="arrow-undo" size={24} color={colors.accent} />
              </Pressable>
            )}
            <Pressable
              style={[styles.actionButton, styles.actionNope]}
              onPress={() => deckRef.current?.swipeLeft()}
            >
              <Text style={[styles.actionIcon, { color: colors.nope }]}>✕</Text>
            </Pressable>
            <Pressable
              style={[styles.actionButton, styles.actionLike]}
              onPress={() => deckRef.current?.swipeRight()}
            >
              <Text style={[styles.actionIcon, { color: colors.like }]}>♥</Text>
            </Pressable>
          </View>
        </>
      )}

      <VenueDetailsSheet
        venue={detailsVenue}
        onClose={() => {
          setDetailsVenue(null);
          deck.closeDetails();
        }}
        onLinkTap={deck.onLinkTap}
      />

      <SquadSwitcherSheet
        visible={switcherVisible}
        squads={mySquads}
        activeSquadId={squadId}
        currentUserId={user?.uid}
        onSelect={switchTo}
        onClose={() => setSwitcherVisible(false)}
      />

      <VenueFiltersModal
        visible={filtersVisible}
        initialFilters={activeFilters}
        readOnly={isInSquad && !isHost}
        hasLocation={!!profile?.location}
        onApply={handleApplyFilters}
        onClose={() => setFiltersVisible(false)}
      />

      <TuneDeckSheet
        visible={tuneVisible}
        value={deck.vibe}
        modes={VIBE_MODES.filter((m) => deckConfig.modes[m.id])}
        onSelect={handleTuneSelect}
        onClose={() => setTuneVisible(false)}
      />

      {/* The sheet stores the consent answer itself; the mode applies either way. */}
      <LgbtqConsentSheet
        visible={consentVisible}
        onGrant={() => {
          setConsentVisible(false);
          tasteStore.setVibe('lgbtq');
        }}
        onDecline={() => {
          setConsentVisible(false);
          tasteStore.setVibe('lgbtq');
        }}
        onClose={() => setConsentVisible(false)}
      />

      <ProUpsellModal
        visible={!!upsell}
        title={upsell?.title}
        message={upsell?.message}
        ctaLabel={upgradeCtaLabel}
        source={upsell?.source}
        onClose={() => setUpsell(null)}
      />

      <OutOfSwipesModal
        visible={swipesModalVisible}
        onClose={() => setSwipesModalVisible(false)}
        onRewardEarned={() => {
          setRemainingSwipes((current) => current + SWIPES_PER_REWARD);
          setSwipesModalVisible(false);
        }}
      />

      <MatchModal
        venue={matchVenue}
        memberCount={isInSquad ? (squad?.members.length ?? 0) : friendMatchCount}
        onDismiss={() => {
          setMatchVenue(null);
          setFriendMatchCount(0);
        }}
      />

      {__DEV__ && (
        <DeckDebugOverlay
          visible={!!debugInfo}
          debug={debugInfo?.debug ?? null}
          flushMs={debugInfo?.flushMs ?? null}
          onClose={() => setDebugInfo(null)}
        />
      )}
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.background,
    },
    header: {
      position: 'absolute',
      left: 20,
      right: 20,
      zIndex: 10,
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
    },
    headerPills: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    pillPressed: { opacity: 0.7 },
    pill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      backgroundColor: colors.chipActiveBg,
      borderColor: colors.primary,
      borderWidth: 1,
      borderRadius: 999,
      paddingHorizontal: 12,
      paddingVertical: 5,
    },
    pillAlert: { borderColor: colors.nope },
    pillText: { color: colors.text, fontSize: 12, fontWeight: '700' },
    filterButton: {
      width: 34,
      height: 34,
      borderRadius: 17,
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
      alignItems: 'center',
      justifyContent: 'center',
    },
    filterBadge: {
      position: 'absolute',
      top: -4,
      right: -4,
      minWidth: 16,
      height: 16,
      borderRadius: 8,
      backgroundColor: colors.primary,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 3,
    },
    filterBadgeText: { color: colors.onPrimary, fontSize: 10, fontWeight: '800' },

    deckColumn: {
      flex: 1,
      marginHorizontal: 16,
      gap: 8,
    },
    deckArea: { flex: 1 },

    centered: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 40,
      backgroundColor: colors.background,
    },
    emptyOverlay: {
      ...StyleSheet.absoluteFillObject,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 40,
      backgroundColor: colors.background,
    },
    loadingText: { color: colors.textMuted, marginTop: 16, fontSize: 15 },
    emptyEmoji: { fontSize: 56, marginBottom: 16 },
    emptyTitle: {
      color: colors.text,
      fontSize: 22,
      fontWeight: '700',
      textAlign: 'center',
    },
    emptySubtitle: {
      color: colors.textMuted,
      fontSize: 15,
      textAlign: 'center',
      marginTop: 10,
      lineHeight: 22,
    },
    retryButton: {
      marginTop: 24,
      backgroundColor: colors.primary,
      borderRadius: 14,
      paddingHorizontal: 28,
      paddingVertical: 13,
    },
    retryButtonText: { color: colors.onPrimary, fontSize: 16, fontWeight: '700' },
    rewindLink: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      marginTop: 18,
    },
    rewindLinkText: { color: colors.accent, fontSize: 15, fontWeight: '700' },

    swipesPillRow: {
      position: 'absolute',
      left: 0,
      right: 0,
      zIndex: 10,
      alignItems: 'center',
    },
    actions: {
      position: 'absolute',
      left: 0,
      right: 0,
      zIndex: 10,
      flexDirection: 'row',
      justifyContent: 'center',
      alignItems: 'center',
      gap: 26,
    },
    actionButton: {
      width: 60,
      height: 60,
      borderRadius: 30,
      backgroundColor: colors.actionButtonBg,
      borderWidth: 2,
      alignItems: 'center',
      justifyContent: 'center',
    },
    actionRewind: {
      width: 50,
      height: 50,
      borderRadius: 25,
      borderColor: colors.accent,
    },
    actionDisabled: { opacity: 0.35 },
    actionNope: { borderColor: colors.nope },
    actionLike: { borderColor: colors.like },
    actionIcon: { fontSize: 26, fontWeight: '700' },
  });
