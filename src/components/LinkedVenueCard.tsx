import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import FoursquareCredit from './FoursquareCredit';
import { useDistanceLabel } from '../hooks/useDistanceLabel';
import { isStubVenueId } from '../services/districtService';
import { useThemedStyles } from '../theme/ThemeContext';
import type { ThemeColors } from '../theme/colors';
import { getOpenStatus } from '../utils/openStatus';
import type { VenueWithId } from '../types';

interface LinkedVenueCardProps {
  venueId: string;
  /** The name to show until the venue loads. */
  name?: string;
  /** undefined while loading, null when it is no longer on BarHop (see useLinkedVenues). */
  venue: VenueWithId | null | undefined;
  /** A full-width list row instead of a chat card. */
  row?: boolean;
  onPress: () => void;
}

/** A venue in squad chat or a match list. Tapping it opens VenueScreen. */
export default function LinkedVenueCard({ venueId, name, venue, row, onPress }: LinkedVenueCardProps) {
  const styles = useThemedStyles(createStyles);
  const title = venue?.name ?? name ?? 'Venue';
  const photo = venue?.images?.[0];
  return (
    <Pressable
      style={({ pressed }) => [styles.card, row ? styles.cardRow : styles.cardChat, pressed && styles.dim]}
      onPress={onPress}
      disabled={venue === null}
      accessibilityRole="button"
      accessibilityLabel={venue === null ? `${title}, no longer on BarHop` : `${title}, view details`}
    >
      {photo ? (
        <Image source={photo} style={row ? styles.thumb : styles.photo} contentFit="cover" />
      ) : (
        <View style={[row ? styles.thumb : styles.photo, styles.photoFallback]}>
          <Text style={styles.fallbackEmoji}>🍸</Text>
        </View>
      )}
      <View style={[styles.body, row && styles.bodyRow]}>
        <Text style={styles.name} numberOfLines={2}>
          {title}
        </Text>
        {venue ? (
          <Details venue={venue} />
        ) : venue === null ? (
          <Text style={styles.meta}>No longer on BarHop</Text>
        ) : null}
        {venue?.autoCreated || (!venue && isStubVenueId(venueId)) ? <FoursquareCredit /> : null}
      </View>
    </Pressable>
  );
}

function Details({ venue }: { venue: VenueWithId }) {
  const styles = useThemedStyles(createStyles);
  const distance = useDistanceLabel(venue);
  const { state } = getOpenStatus(venue.hours);
  const category = venue.categories?.[0] || venue.category;
  const line = [state === 'open' ? 'Open now' : state === 'closed' ? 'Closed' : null, distance].filter(Boolean).join(' · ');
  return (
    <>
      {category ? <Text style={[styles.meta, styles.category]}>{category}</Text> : null}
      {line ? <Text style={styles.meta}>{line}</Text> : null}
      {venue.address ? (
        <Text style={styles.meta} numberOfLines={1}>
          📍 {venue.address}
        </Text>
      ) : null}
    </>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    card: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: 16,
      overflow: 'hidden',
    },
    cardChat: { width: 230 },
    cardRow: { flexDirection: 'row', alignItems: 'center' },
    photo: { width: '100%', height: 130 },
    thumb: { width: 84, alignSelf: 'stretch', minHeight: 84 },
    photoFallback: { backgroundColor: colors.surfaceLight, alignItems: 'center', justifyContent: 'center' },
    fallbackEmoji: { fontSize: 32 },
    body: { padding: 12, gap: 2 },
    bodyRow: { flex: 1 },
    name: { color: colors.text, fontSize: 16, fontWeight: '700' },
    meta: { color: colors.textMuted, fontSize: 13 },
    category: { textTransform: 'capitalize' },
    dim: { opacity: 0.6 },
  });
