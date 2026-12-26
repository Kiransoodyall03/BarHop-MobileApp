import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { STICKER_PACKS } from '../chat/stickers';
import { useConsumerSubscription } from '../hooks/useConsumerSubscription';
import { fetchGifs, GIPHY_ENABLED, type Gif } from '../chat/giphy';
import { useTheme, useThemedStyles } from '../theme/ThemeContext';
import type { ThemeColors } from '../theme/colors';

interface ChatTrayProps {
  canAllStickers: boolean;
  canGifs: boolean;
  onSticker: (ref: string) => void;
  onGif: (gif: Gif) => void;
  /** A locked pack or the locked GIF tab was tapped. */
  onLocked: (what: 'stickers' | 'gifs') => void;
}

/** Stickers | GIFs picker shown above the chat input. */
export default function ChatTray({ canAllStickers, canGifs, onSticker, onGif, onLocked }: ChatTrayProps) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { showPro } = useConsumerSubscription();
  const [tab, setTab] = useState<'stickers' | 'gifs'>('stickers');
  const [packId, setPackId] = useState(STICKER_PACKS[0].id);
  const pack = STICKER_PACKS.find((p) => p.id === packId) ?? STICKER_PACKS[0];
  const packLocked = pack.pro && !canAllStickers;

  const [query, setQuery] = useState('');
  const [gifs, setGifs] = useState<Gif[]>([]);
  const [loading, setLoading] = useState(false);
  const [gifError, setGifError] = useState(false);

  useEffect(() => {
    if (tab !== 'gifs') return;
    const ctrl = new AbortController();
    // Debounced so each keystroke doesn't spend an API call.
    const t = setTimeout(() => {
      setLoading(true);
      setGifError(false);
      fetchGifs(query, ctrl.signal)
        .then(setGifs)
        .catch((e) => {
          if (!ctrl.signal.aborted) setGifError(true);
          if (__DEV__ && !ctrl.signal.aborted) console.warn('[ChatTray] GIPHY:', e);
        })
        .finally(() => !ctrl.signal.aborted && setLoading(false));
    }, 350);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [tab, query]);

  const selectGifs = () => (canGifs ? setTab('gifs') : onLocked('gifs'));

  return (
    <View style={styles.tray}>
      <View style={styles.tabs}>
        <Pressable
          onPress={() => setTab('stickers')}
          style={[styles.tab, tab === 'stickers' && styles.tabActive]}
          accessibilityRole="tab"
          accessibilityState={{ selected: tab === 'stickers' }}
        >
          <Text style={[styles.tabText, tab === 'stickers' && styles.tabTextActive]}>Stickers</Text>
        </Pressable>
        {GIPHY_ENABLED && (canGifs || showPro) && (
          <Pressable
            onPress={selectGifs}
            style={[styles.tab, tab === 'gifs' && styles.tabActive]}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === 'gifs' }}
            accessibilityLabel={canGifs ? 'GIFs' : 'GIFs, Pro feature'}
          >
            {!canGifs && <Ionicons name="lock-closed" size={12} color={colors.textMuted} />}
            <Text style={[styles.tabText, tab === 'gifs' && styles.tabTextActive]}>GIFs</Text>
          </Pressable>
        )}
      </View>

      {tab === 'stickers' ? (
        <>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.packs}>
            {STICKER_PACKS.filter((p) => !p.pro || canAllStickers || showPro).map((p) => {
              const locked = p.pro && !canAllStickers;
              return (
                <Pressable
                  key={p.id}
                  onPress={() => setPackId(p.id)}
                  style={[styles.pack, p.id === pack.id && styles.packActive]}
                  accessibilityLabel={locked ? `${p.name}, Pro pack` : p.name}
                >
                  {locked && <Ionicons name="lock-closed" size={11} color={colors.textMuted} />}
                  <Text style={styles.packText}>{p.name}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
          <View style={styles.grid}>
            {pack.stickers.map((s) => (
              <Pressable
                key={s.id}
                onPress={() => (packLocked ? onLocked('stickers') : onSticker(`${pack.id}/${s.id}`))}
                style={({ pressed }) => [styles.sticker, (pressed || packLocked) && styles.dim]}
                accessibilityLabel={`${s.label ?? s.id} sticker${packLocked ? ', Pro' : ''}`}
              >
                <Text style={styles.glyph}>{s.glyph}</Text>
                {s.label ? <Text style={styles.caption}>{s.label}</Text> : null}
              </Pressable>
            ))}
          </View>
        </>
      ) : (
        <>
          <TextInput
            style={styles.search}
            value={query}
            onChangeText={setQuery}
            placeholder="Search GIPHY"
            placeholderTextColor={colors.textFaint}
            autoCorrect={false}
          />
          {loading && gifs.length === 0 ? (
            <ActivityIndicator style={styles.status} color={colors.primaryText} />
          ) : gifError ? (
            <Text style={styles.status}>Couldn't load GIFs.</Text>
          ) : (
            <FlatList
              data={gifs}
              keyExtractor={(g) => g.id}
              numColumns={3}
              style={styles.gifList}
              keyboardShouldPersistTaps="handled"
              renderItem={({ item }) => (
                <Pressable onPress={() => onGif(item)} style={styles.gifCell} accessibilityLabel="Send GIF">
                  <Image source={item.url} style={styles.gifThumb} contentFit="cover" />
                </Pressable>
              )}
              ListEmptyComponent={<Text style={styles.status}>No GIFs found.</Text>}
            />
          )}
          <Text style={styles.attribution}>Powered by GIPHY</Text>
        </>
      )}
    </View>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    tray: {
      borderTopWidth: 1,
      borderTopColor: colors.border,
      backgroundColor: colors.surface,
      paddingTop: 8,
      height: 300,
    },
    tabs: { flexDirection: 'row', gap: 8, paddingHorizontal: 12 },
    tab: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 14,
      paddingVertical: 6,
      borderRadius: 16,
    },
    tabActive: { backgroundColor: colors.chipActiveBg },
    tabText: { color: colors.textMuted, fontWeight: '600' },
    tabTextActive: { color: colors.text },
    packs: { gap: 6, paddingHorizontal: 12, paddingVertical: 8 },
    pack: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 12,
      paddingVertical: 5,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: colors.border,
    },
    packActive: { borderColor: colors.primary },
    packText: { color: colors.text, fontSize: 13 },
    grid: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 8 },
    sticker: { width: '25%', alignItems: 'center', paddingVertical: 6 },
    glyph: { fontSize: 40 },
    caption: { color: colors.textMuted, fontSize: 11, fontWeight: '700' },
    dim: { opacity: 0.5 },
    search: {
      marginHorizontal: 12,
      marginVertical: 8,
      backgroundColor: colors.background,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: 16,
      paddingHorizontal: 12,
      paddingVertical: 7,
      color: colors.text,
    },
    gifList: { flex: 1, paddingHorizontal: 10 },
    gifCell: { width: '33.33%', padding: 2 },
    gifThumb: { width: '100%', aspectRatio: 1, borderRadius: 6, backgroundColor: colors.surfaceLight },
    status: { color: colors.textMuted, textAlign: 'center', marginTop: 24 },
    attribution: { color: colors.textFaint, fontSize: 11, textAlign: 'center', paddingVertical: 4 },
  });
}
