// A venue's photos, opened from its pin on the memory map
// (MEMORY_MAP_WRAPPED_PLAN.md, step 10).
import React, { useEffect, useMemo, useState } from 'react';
import { FlatList, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import MemoryViewer from './MemoryViewer';
import { nightKeyOf } from '../deck/time';
import { isShown, type MemoryFeed } from '../hooks/useMemoryFeed';
import { listenToPublic, type Memory } from '../services/memoryService';
import { useTheme, useThemedStyles } from '../theme/ThemeContext';
import { LIT_GRADIENT, inkScrim, withAlpha, type ThemeColors } from '../theme/colors';
import { newestFirst } from '../utils/memoryPins';
import { toDate } from '../utils/timestamps';

type Tab = keyof MemoryFeed;

const TABS: { value: Tab; label: string; empty: string }[] = [
  { value: 'public', label: 'Public', empty: 'No public photos here yet.' },
  { value: 'friends', label: 'Friends', empty: 'None of your friends have posted here yet.' },
  { value: 'squad', label: 'Squad', empty: 'Your squad has not posted here yet.' },
  { value: 'mine', label: 'Mine', empty: 'Check in here, wait 15 minutes, then take a photo.' },
  { value: 'linked', label: 'Linked', empty: 'Link your night with someone to see their photos here.' },
];

interface VenueMemoriesSheetProps {
  venue: { venueKey: string; name: string } | null;
  feed: MemoryFeed;
  uid: string;
  squadId: string | null;
  blocked: string[];
  onClose: () => void;
  /** Opens a share card. The sheet closes first, because a modal covers pushed screens. */
  onShare: (kind: 'photo' | 'bundle', id: string) => void;
}

/** '23:14' for tonight, '14 Dec' for older ones. */
function when(m: Memory, tonight: string): string {
  const date = toDate(m.createdAt);
  if (!date) return 'Just now';
  return m.nightKey === tonight ? date.toTimeString().slice(0, 5) : date.toLocaleDateString('en-ZA', { day: 'numeric', month: 'short' });
}

export default function VenueMemoriesSheet({ venue, feed, uid, squadId, blocked, onClose, onShare }: VenueMemoriesSheetProps) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [tab, setTab] = useState<Tab>('public');
  const [openId, setOpenId] = useState<string | null>(null);
  // The map's public list is only the newest 100 anywhere, so the tab asks for this venue's own.
  const [publicHere, setPublicHere] = useState<Memory[]>([]);
  const venueKey = venue?.venueKey ?? null;

  useEffect(() => {
    setOpenId(null);
    setPublicHere([]);
    setTab('public');
    if (venueKey) return listenToPublic(setPublicHere, venueKey);
  }, [venueKey]);

  const lists = useMemo<MemoryFeed>(() => {
    const here = (photos: Memory[]) => photos.filter((m) => m.venueKey === venueKey).sort(newestFirst);
    return {
      public: publicHere.filter((m) => isShown(m, uid, blocked)),
      friends: here(feed.friends),
      squad: here(feed.squad),
      mine: here(feed.mine),
      linked: here(feed.linked),
    };
  }, [feed, publicHere, venueKey, uid, blocked]);

  // Looked up live, so a photo that is deleted, blocked or made private closes itself.
  const open = openId ? Object.values(lists).flat().find((m) => m.id === openId) : undefined;
  const tonight = nightKeyOf(Date.now());
  const bundle = lists.mine.filter((m) => m.nightKey === tonight && m.visibility !== 'private' && !m.hidden);

  // Everyone's photos here, each once, for the header.
  const all = [...new Map(Object.values(lists).flat().map((m: Memory) => [m.id, m])).values()].sort(newestFirst);
  const litCount = all.filter((m) => m.nightKey === tonight).length;

  return (
    <Modal visible={!!venue} transparent animationType="slide" onRequestClose={() => (open ? setOpenId(null) : onClose())}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close" />
        <View style={styles.sheet}>
          <View style={styles.hero}>
            {all[0] ? (
              <Image source={{ uri: all[0].backUrl }} style={StyleSheet.absoluteFill} contentFit="cover" transition={250} />
            ) : (
              <LinearGradient colors={LIT_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[StyleSheet.absoluteFill, styles.unlit]} />
            )}
            <LinearGradient
              colors={[withAlpha(colors.background, 0), withAlpha(colors.background, 0.88), colors.background]}
              locations={[0, 0.5, 1]}
              style={styles.heroShade}
            />
            <Text style={styles.title} numberOfLines={2} accessibilityRole="header">{venue?.name}</Text>
            <View style={styles.stats}>
              {litCount > 0 ? (
                <LinearGradient colors={LIT_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={styles.lit}>
                  <Ionicons name="flame" size={13} color={colors.onPrimary} />
                  <Text style={styles.litText}>{litCount} tonight</Text>
                </LinearGradient>
              ) : null}
              {all.length === 0 ? <Text style={styles.stat}>Waiting for its first photo</Text> : null}
              {all.length > litCount ? <Text style={styles.stat}>{all.length} {all.length === 1 ? 'photo' : 'photos'} in total</Text> : null}
            </View>
            <Pressable style={styles.close} onPress={onClose} hitSlop={8} accessibilityRole="button" accessibilityLabel="Close">
              <Ionicons name="close" size={22} color="#FFFFFF" />
            </Pressable>
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.tabs} contentContainerStyle={styles.tabRow}>
            {TABS.map(({ value, label }) => {
              const active = tab === value;
              return (
                <Pressable
                  key={value}
                  style={[styles.tab, active && styles.tabActive]}
                  onPress={() => setTab(value)}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active }}
                >
                  <Text style={[styles.tabText, active && styles.tabTextActive]}>{label}</Text>
                  {lists[value].length > 0 ? <Text style={[styles.tabCount, active && styles.tabTextActive]}>{lists[value].length}</Text> : null}
                </Pressable>
              );
            })}
          </ScrollView>
          {tab === 'mine' && bundle.length >= 2 ? (
            <Pressable style={styles.bundle} onPress={() => onShare('bundle', `${venueKey}_${tonight}`)} accessibilityRole="button">
              <Ionicons name="grid-outline" size={16} color={colors.onPrimary} />
              <Text style={styles.bundleText}>Share bundle</Text>
            </Pressable>
          ) : null}
          <FlatList
            data={lists[tab]}
            keyExtractor={(m) => m.id}
            numColumns={2}
            columnWrapperStyle={styles.columns}
            contentContainerStyle={styles.grid}
            ListEmptyComponent={
              <View style={styles.empty}>
                <View style={styles.emptyFrame}><Ionicons name="camera-outline" size={34} color={colors.primaryText} /></View>
                <Text style={styles.emptyText}>{TABS.find((t) => t.value === tab)?.empty}</Text>
              </View>
            }
            renderItem={({ item }) => (
              <Pressable
                style={styles.cell}
                onPress={() => setOpenId(item.id)}
                accessibilityRole="imagebutton"
                accessibilityLabel={`Photo by ${item.ownerId === uid ? 'you' : item.ownerName}`}
              >
                <Image source={{ uri: item.backUrl }} style={StyleSheet.absoluteFill} contentFit="cover" />
                <LinearGradient colors={['transparent', inkScrim(0.8)]} style={styles.cellShade} />
                <Image source={{ uri: item.frontUrl }} style={styles.selfie} contentFit="cover" />
                <View style={styles.by}>
                  <View style={styles.byText}>
                    <Text style={styles.byName} numberOfLines={1}>{item.ownerId === uid ? 'You' : item.ownerName}</Text>
                    <Text style={styles.byWhen}>{when(item, tonight)}</Text>
                  </View>
                  {item.visibility === 'public' && item.likeCount ? (
                    <View style={styles.likes}>
                      <Ionicons name="heart" size={13} color="#FF5191" />
                      <Text style={styles.likesText}>{item.likeCount}</Text>
                    </View>
                  ) : null}
                </View>
              </Pressable>
            )}
          />
        </View>
        {open ? (
          <MemoryViewer
            key={open.id}
            memory={open}
            uid={uid}
            squadId={squadId}
            onClose={() => setOpenId(null)}
            onShare={() => onShare('photo', open.id)}
          />
        ) : null}
      </View>
    </Modal>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: inkScrim(0.55), justifyContent: 'flex-end' },
    sheet: {
      height: '90%',
      backgroundColor: colors.background,
      borderTopLeftRadius: 28,
      borderTopRightRadius: 28,
      borderWidth: 1,
      borderBottomWidth: 0,
      borderColor: colors.border,
      overflow: 'hidden',
    },
    hero: { height: 230, justifyContent: 'flex-end', paddingHorizontal: 18, backgroundColor: colors.surface },
    unlit: { opacity: 0.35 },
    heroShade: { ...StyleSheet.absoluteFillObject, top: '25%' },
    title: { color: colors.text, fontSize: 32, lineHeight: 36, fontWeight: '900', letterSpacing: -0.5 },
    stats: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 8 },
    lit: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
    litText: { color: colors.onPrimary, fontSize: 13, fontWeight: '900' },
    stat: { color: colors.textMuted, fontSize: 14, fontWeight: '600' },
    close: {
      position: 'absolute',
      top: 14,
      right: 14,
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: inkScrim(0.6),
    },
    tabs: { flexGrow: 0, flexShrink: 0, marginTop: 14, marginBottom: 14 },
    tabRow: { gap: 8, paddingHorizontal: 18 },
    tab: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      minHeight: 40,
      paddingHorizontal: 15,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
    },
    tabActive: { backgroundColor: colors.primary, borderColor: colors.primary },
    tabText: { color: colors.textMuted, fontSize: 14, fontWeight: '700' },
    tabCount: { color: colors.textMuted, fontSize: 13, fontWeight: '600' },
    tabTextActive: { color: colors.onPrimary },
    bundle: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      backgroundColor: colors.primary,
      borderRadius: 999,
      paddingVertical: 12,
      marginBottom: 14,
      marginHorizontal: 18,
    },
    bundleText: { color: colors.onPrimary, fontSize: 14, fontWeight: '700' },
    grid: { paddingHorizontal: 18, paddingBottom: 40 },
    columns: { justifyContent: 'space-between', marginBottom: 10 },
    cell: { width: '48.6%', aspectRatio: 3 / 4, borderRadius: 18, overflow: 'hidden', backgroundColor: colors.surfaceLight },
    cellShade: { ...StyleSheet.absoluteFillObject, top: '60%' },
    selfie: {
      position: 'absolute',
      top: 9,
      left: 9,
      width: '32%',
      aspectRatio: 3 / 4,
      borderRadius: 11,
      borderWidth: 2,
      borderColor: '#FFFFFF',
      backgroundColor: '#262626',
    },
    by: { position: 'absolute', left: 11, right: 11, bottom: 10, flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
    byText: { flex: 1 },
    byName: { color: '#FFFFFF', fontSize: 14, fontWeight: '800' },
    byWhen: { color: '#D9D9D9', fontSize: 12, marginTop: 1 },
    likes: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    likesText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
    empty: { alignItems: 'center', paddingVertical: 34, paddingHorizontal: 24, gap: 18 },
    emptyFrame: {
      width: 96,
      height: 120,
      borderRadius: 18,
      borderWidth: 2,
      borderStyle: 'dashed',
      borderColor: colors.borderStrong,
      alignItems: 'center',
      justifyContent: 'center',
      transform: [{ rotate: '-5deg' }],
    },
    emptyText: { color: colors.textMuted, fontSize: 15, lineHeight: 21, textAlign: 'center' },
  });
