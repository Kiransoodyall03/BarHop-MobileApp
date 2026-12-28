import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import OutOfSwipesModal, { grantRewardSwipes, spendSwipe, useRemainingSwipes } from '../ads/OutOfSwipesModal';
import MatchModal from '../components/MatchModal';
import SwipeDeck, { type SwipeDeckHandle } from '../components/SwipeDeck';
import VenueCard from '../components/VenueCard';
import VenueDetailsSheet from '../components/VenueDetailsSheet';
import { useAuth } from '../context/AuthContext';
import { useSquad } from '../context/SquadContext';
import { useConsumerSubscription } from '../hooks/useConsumerSubscription';
import { useLinkedVenues } from '../hooks/useLinkedVenues';
import type { RootStackParamList } from '../navigation/AppNavigator';
import { announceOffDeckSwipe, completesMatch, fetchSquadSeen, squadChoice } from '../services/squadService';
import { recordSquadDeckSwipe, recordVenueClickThrough } from '../services/swipeService';
import { useTheme, useThemedStyles } from '../theme/ThemeContext';
import type { ThemeColors } from '../theme/colors';
import type { DeckItem, SwipeDirection } from '../types';

type Props = NativeStackScreenProps<RootStackParamList, 'Venue'>;

/** One venue's card, opened from squad chat or a match list. With a squad it can be swiped on, once. */
export default function VenueScreen({ navigation, route }: Props) {
  const { venueId, squadId } = route.params;
  const { user } = useAuth();
  const { mySquads } = useSquad();
  const squad = mySquads.find((s) => s.id === squadId) ?? null;
  const { hasUnlimitedSwipes } = useConsumerSubscription();
  const outOfSwipes = useRemainingSwipes() <= 0 && !hasUnlimitedSwipes;
  const { venues, failed, retry } = useLinkedVenues([venueId], squad?.deckDistrictIds);
  const venue = venues[venueId];
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const insets = useSafeAreaInsets();
  const deckRef = useRef<SwipeDeckHandle>(null);

  // undefined until read; null when it couldn't be (then only a yes is known).
  const [seen, setSeen] = useState<string[] | null | undefined>(undefined);
  const [swiped, setSwiped] = useState<SwipeDirection | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [matched, setMatched] = useState(false);
  const [swipesModalVisible, setSwipesModalVisible] = useState(false);

  const uid = user?.uid;
  useEffect(() => {
    if (uid && squadId) void fetchSquadSeen(uid, squadId).then(setSeen);
  }, [uid, squadId]);

  const items = useMemo<DeckItem[]>(() => (venue ? [{ kind: 'venue', id: venue.id, venue }] : []), [venue]);

  const choice = swiped ?? (squad && venue && uid ? squadChoice(squad, seen ?? null, venue.id, uid) : null);
  const canSwipe = !!squad && !choice && !outOfSwipes;

  function handleSwiped(_item: DeckItem, direction: SwipeDirection) {
    if (!squad || !venue || !uid) return;
    const isMatch = direction === 'right' && completesMatch(squad, venue.id, uid);
    setSwiped(direction);
    recordSquadDeckSwipe(squad.id, venue.id, uid, direction).catch((error) => {
      console.warn('[VenueScreen] failed to record swipe:', error);
      if ((error as { code?: string })?.code === 'permission-denied') {
        Alert.alert('Swipe not recorded', 'This squad may have ended, or you may no longer be in it.');
      }
    });
    announceOffDeckSwipe({ squadId: squad.id, venueId: venue.id, matched: isMatch });
    if (isMatch) setMatched(true);
    if (!hasUnlimitedSwipes) spendSwipe();
  }

  function openDetails() {
    if (!venue) return;
    setDetailsOpen(true);
    void recordVenueClickThrough(venue.id);
  }

  return (
    <View style={[styles.container, { paddingTop: insets.top + 8, paddingBottom: insets.bottom + 16 }]}>
      <View style={styles.header}>
        <Pressable onPress={() => navigation.goBack()} hitSlop={12} accessibilityRole="button" accessibilityLabel="Back">
          <Ionicons name="chevron-back" size={26} color={colors.text} />
        </Pressable>
        {venue ? (
          <Pressable style={styles.details} onPress={openDetails} hitSlop={8} accessibilityRole="button">
            <Text style={styles.detailsText}>More details</Text>
          </Pressable>
        ) : null}
      </View>

      {venue && (!squad || seen !== undefined) ? (
        <>
          <View style={styles.card}>
            {canSwipe ? (
              <SwipeDeck ref={deckRef} items={items} onSwiped={handleSwiped} onSwipeUp={openDetails} />
            ) : (
              <VenueCard venue={venue} hideSwipeHint />
            )}
          </View>
          <View style={styles.actions}>
            {choice ? (
              <Text style={[styles.choice, { color: choice === 'right' ? colors.like : colors.nope }]}>
                {choice === 'right' ? '♥ You said yes' : '✕ You said no'}
              </Text>
            ) : squad && outOfSwipes ? (
              <Pressable style={styles.button} onPress={() => setSwipesModalVisible(true)} accessibilityRole="button">
                <Text style={styles.buttonText}>Get more swipes</Text>
              </Pressable>
            ) : squad ? (
              <>
                <Pressable
                  style={[styles.actionButton, { borderColor: colors.nope }]}
                  onPress={() => deckRef.current?.swipeLeft()}
                  accessibilityRole="button"
                  accessibilityLabel="No"
                >
                  <Text style={[styles.actionIcon, { color: colors.nope }]}>✕</Text>
                </Pressable>
                <Pressable
                  style={[styles.actionButton, { borderColor: colors.like }]}
                  onPress={() => deckRef.current?.swipeRight()}
                  accessibilityRole="button"
                  accessibilityLabel="Yes"
                >
                  <Text style={[styles.actionIcon, { color: colors.like }]}>♥</Text>
                </Pressable>
              </>
            ) : null}
          </View>
        </>
      ) : (
        <View style={styles.centered}>
          {venue === null ? (
            <Text style={styles.message}>This place is no longer on BarHop.</Text>
          ) : failed ? (
            <>
              <Text style={styles.message}>Could not load this place. Check your connection and try again.</Text>
              <Pressable style={styles.button} onPress={retry} accessibilityRole="button">
                <Text style={styles.buttonText}>Try again</Text>
              </Pressable>
            </>
          ) : (
            <ActivityIndicator size="large" color={colors.primaryText} />
          )}
        </View>
      )}

      <VenueDetailsSheet venue={detailsOpen && venue ? venue : null} onClose={() => setDetailsOpen(false)} />
      <OutOfSwipesModal
        visible={swipesModalVisible}
        onClose={() => setSwipesModalVisible(false)}
        onRewardEarned={() => {
          grantRewardSwipes();
          setSwipesModalVisible(false);
        }}
      />
      <MatchModal
        venue={matched && venue ? venue : null}
        memberCount={squad?.members.length ?? 0}
        onDismiss={() => setMatched(false)}
      />
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingBottom: 12,
    },
    details: {
      borderColor: colors.primary,
      borderWidth: 1,
      borderRadius: 999,
      paddingHorizontal: 14,
      paddingVertical: 7,
    },
    detailsText: { color: colors.primaryText, fontSize: 14, fontWeight: '700' },
    card: { flex: 1, marginHorizontal: 16 },
    actions: {
      minHeight: 60,
      marginTop: 16,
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
    actionIcon: { fontSize: 26, fontWeight: '700' },
    choice: { fontSize: 18, fontWeight: '800' },
    centered: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 40, gap: 20 },
    message: { color: colors.textMuted, fontSize: 16, lineHeight: 23, textAlign: 'center' },
    button: { backgroundColor: colors.primary, borderRadius: 14, paddingHorizontal: 28, paddingVertical: 13 },
    buttonText: { color: colors.onPrimary, fontSize: 16, fontWeight: '700' },
  });
