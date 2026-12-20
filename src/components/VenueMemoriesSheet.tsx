// A venue's photos, opened from its pin on the memory map
// (MEMORY_MAP_WRAPPED_PLAN.md, step 10).
import React, { useEffect, useMemo, useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import ChipSelect from './form/ChipSelect';
import MemoryViewer from './MemoryViewer';
import { nightKeyOf } from '../deck/time';
import { isShown, type MemoryFeed } from '../hooks/useMemoryFeed';
import { listenToPublic, type Memory } from '../services/memoryService';
import { useTheme, useThemedStyles } from '../theme/ThemeContext';
import { inkScrim, type ThemeColors } from '../theme/colors';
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

const newestFirst = (a: Memory, b: Memory) =>
  (toDate(b.createdAt)?.getTime() ?? Infinity) - (toDate(a.createdAt)?.getTime() ?? Infinity) || 0;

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

  return (
    <Modal visible={!!venue} transparent animationType="slide" onRequestClose={() => (open ? setOpenId(null) : onClose())}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close" />
        <View style={styles.sheet}>
          <View style={styles.header}>
            <Text style={styles.title} numberOfLines={1} accessibilityRole="header">{venue?.name}</Text>
            <Pressable onPress={onClose} hitSlop={12} accessibilityRole="button" accessibilityLabel="Close">
              <Ionicons name="close" size={24} color={colors.textMuted} />
            </Pressable>
          </View>
          <ChipSelect options={TABS} selected={tab} onToggle={(v) => setTab(v as Tab)} />
          {tab === 'mine' && bundle.length >= 2 ? (
            <Pressable style={styles.bundle} onPress={() => onShare('bundle', `${venueKey}_${tonight}`)} accessibilityRole="button">
              <Ionicons name="grid-outline" size={16} color={colors.onPrimary} />
              <Text style={styles.bundleText}>Share bundle</Text>
            </Pressable>
          ) : null}
          <FlatList
            data={lists[tab]}
            keyExtractor={(m) => m.id}
            numColumns={3}
            columnWrapperStyle={styles.columns}
            contentContainerStyle={styles.grid}
            ListEmptyComponent={<Text style={styles.empty}>{TABS.find((t) => t.value === tab)?.empty}</Text>}
            renderItem={({ item }) => (
              <Pressable
                style={styles.cell}
                onPress={() => setOpenId(item.id)}
                accessibilityRole="imagebutton"
                accessibilityLabel={`Photo by ${item.ownerId === uid ? 'you' : item.ownerName}`}
              >
                <Image source={{ uri: item.backUrl }} style={StyleSheet.absoluteFill} contentFit="cover" />
                {item.visibility === 'public' && item.likeCount ? (
                  <View style={styles.likes}>
                    <Ionicons name="heart" size={11} color="#FFFFFF" />
                    <Text style={styles.likesText}>{item.likeCount}</Text>
                  </View>
                ) : null}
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
      height: '75%',
      backgroundColor: colors.background,
      borderTopLeftRadius: 28,
      borderTopRightRadius: 28,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 20,
      paddingBottom: 0,
    },
    header: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 14 },
    title: { flex: 1, color: colors.text, fontSize: 24, fontWeight: '800' },
    bundle: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      backgroundColor: colors.primary,
      borderRadius: 999,
      paddingVertical: 11,
      marginBottom: 14,
    },
    bundleText: { color: colors.onPrimary, fontSize: 14, fontWeight: '700' },
    grid: { paddingBottom: 40 },
    columns: { gap: 6, marginBottom: 6 },
    cell: { width: '32%', aspectRatio: 3 / 4, borderRadius: 10, overflow: 'hidden', backgroundColor: colors.surfaceLight },
    likes: {
      position: 'absolute',
      left: 5,
      bottom: 5,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      backgroundColor: inkScrim(0.6),
      borderRadius: 999,
      paddingHorizontal: 7,
      paddingVertical: 3,
    },
    likesText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700' },
    empty: { color: colors.textMuted, fontSize: 14, textAlign: 'center', paddingVertical: 40 },
  });
