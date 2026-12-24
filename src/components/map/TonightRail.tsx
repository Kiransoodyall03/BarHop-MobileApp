// Tonight's lit venues along the bottom of the map, so ones off screen are a tap away.
import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, { FadeInRight } from 'react-native-reanimated';
import type { Memory } from '../../services/memoryService';
import { LIT_GRADIENT, inkScrim } from '../../theme/colors';
import type { VenuePin } from '../../utils/memoryPins';
import type { VisitVenue } from '../../utils/visits';

export default function TonightRail({ pins, onOpen }: { pins: VenuePin<VisitVenue, Memory>[]; onOpen: (venue: VisitVenue) => void }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rail}>
      {pins.map(({ venue, photos, tonight }, i) => (
        <Animated.View key={venue.venueKey} entering={FadeInRight.delay(Math.min(i, 6) * 70).springify().damping(16)}>
          <Pressable
            onPress={() => onOpen(venue)}
            style={({ pressed }) => pressed && styles.pressed}
            accessibilityRole="button"
            accessibilityLabel={`Open ${venue.name}, ${tonight} ${tonight === 1 ? 'photo' : 'photos'} tonight`}
          >
            <LinearGradient colors={LIT_GRADIENT} style={styles.ring}>
              <View style={styles.card}>
                <Image source={{ uri: photos[0].backUrl }} style={StyleSheet.absoluteFill} contentFit="cover" />
                <LinearGradient colors={['transparent', inkScrim(0.88)]} style={styles.shade} />
                <Text style={styles.name} numberOfLines={2}>{venue.name}</Text>
                <Text style={styles.count}>{tonight} tonight</Text>
              </View>
            </LinearGradient>
          </Pressable>
        </Animated.View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  rail: { gap: 10, paddingHorizontal: 16 },
  pressed: { transform: [{ scale: 0.95 }] },
  ring: { borderRadius: 18, padding: 2.5 },
  card: { width: 96, height: 124, borderRadius: 15.5, overflow: 'hidden', justifyContent: 'flex-end', padding: 9, backgroundColor: '#262626' },
  shade: { ...StyleSheet.absoluteFillObject, top: '35%' },
  name: { color: '#FFFFFF', fontSize: 13, lineHeight: 16, fontWeight: '800' },
  count: { color: '#D9D9D9', fontSize: 11, fontWeight: '600', marginTop: 2 },
});
