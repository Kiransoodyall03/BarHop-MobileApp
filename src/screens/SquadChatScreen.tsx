import React, { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Image } from 'expo-image';
import { useAuth } from '../context/AuthContext';
import { useFriends } from '../context/FriendsContext';
import { useSquad } from '../context/SquadContext';
import {
  listenToMessages,
  MAX_MESSAGE_LENGTH,
  reportMessage,
  sendMessage,
  type MessageExtras,
} from '../services/chatService';
import { setOpenChat } from '../services/pushService';
import ChatTray from '../components/ChatTray';
import LinkedVenueCard from '../components/LinkedVenueCard';
import ProUpsellModal from '../components/ProUpsellModal';
import { useConsumerSubscription } from '../hooks/useConsumerSubscription';
import { useLinkedVenues } from '../hooks/useLinkedVenues';
import { findSticker } from '../chat/stickers';
import { BUBBLE_STYLES, DEFAULT_BUBBLE, bubbleColors } from '../chat/bubbles';
import { GIPHY_ENABLED, type Gif } from '../chat/giphy';
import { useTheme, useThemedStyles } from '../theme/ThemeContext';
import { inkScrim, type ThemeColors } from '../theme/colors';
import type { RootStackParamList } from '../navigation/AppNavigator';
import type { SquadMessage } from '../types';
import { hasBlockedWords } from '../utils/blockedWords';
import { describeFirebaseError } from '../utils/firebaseErrors';

type Props = NativeStackScreenProps<RootStackParamList, 'SquadChat'>;

const BUBBLE_KEY = 'barhop.chatBubble';
const GIF_WIDTH = 200;

export default function SquadChatScreen({ navigation, route }: Props) {
  const { squadId } = route.params;
  const { user, profile } = useAuth();
  const { mySquads } = useSquad();
  const { block } = useFriends();
  const squad = mySquads.find((s) => s.id === squadId) ?? null;
  const { colors, mode } = useTheme();
  const { chatGifs, chatAllStickers, chatBubbles, showPro, upgradeCtaLabel } = useConsumerSubscription();
  const styles = useThemedStyles(createStyles);
  const insets = useSafeAreaInsets();

  const [messages, setMessages] = useState<SquadMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [trayOpen, setTrayOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [bubble, setBubble] = useState(DEFAULT_BUBBLE);
  const [upsell, setUpsell] = useState<{ title: string; message: string } | null>(null);

  useEffect(() => listenToMessages(squadId, setMessages), [squadId]);

  useFocusEffect(
    useCallback(() => {
      setOpenChat(squadId);
      return () => setOpenChat(null);
    }, [squadId])
  );

  useEffect(() => {
    AsyncStorage.getItem(BUBBLE_KEY)
      .then((v) => v && setBubble(v))
      .catch(() => {});
  }, []);

  const chooseBubble = (id: string) => {
    setBubble(id);
    setPickerOpen(false);
    AsyncStorage.setItem(BUBBLE_KEY, id).catch(() => {});
  };

  const myName = (user && squad?.memberNames[user.uid]) || 'Me';

  // A lapsed Pro keeps their saved pick locally but sends plain bubbles, or rules would reject.
  const sendBubble = chatBubbles && BUBBLE_STYLES[bubble] ? bubble : undefined;

  const handleSend = () => {
    if (!squad || !user || !draft.trim()) return;
    if (hasBlockedWords(draft)) {
      setError("That message breaks BarHop's community rules, so it wasn't sent.");
      return;
    }
    const text = draft;
    setDraft('');
    setError(null);
    sendMessage(squadId, user.uid, myName, text, undefined, { bubble: sendBubble }).catch(() => {
      setDraft(text);
      setError("Couldn't send. Check your connection and try again.");
    });
  };

  const sendExtra = (extras: MessageExtras) => {
    if (!squad || !user) return;
    setError(null);
    setTrayOpen(false);
    sendMessage(squadId, user.uid, myName, '', undefined, extras).catch(() =>
      setError("Couldn't send. Check your connection and try again.")
    );
  };

  const showLocked = (what: 'stickers' | 'gifs' | 'bubbles') =>
    setUpsell({
      title: what === 'gifs' ? 'GIFs are Pro' : what === 'bubbles' ? 'Bubble styles are Pro' : 'That pack is Pro',
      message: `BarHop Pro unlocks ${GIPHY_ENABLED ? 'GIFs, ' : ''}every sticker pack and custom chat bubbles. Your squad sees them free.`,
    });

  const blocked = profile?.blockedUids ?? [];
  const { venues } = useLinkedVenues(
    messages.flatMap((m) => (m.venueId && !blocked.includes(m.senderId) ? [m.venueId] : [])),
    squad?.deckDistrictIds
  );

  const report = (message: SquadMessage) => {
    if (!user) return;
    reportMessage(squadId, message, user.uid).then(
      () => Alert.alert('Thanks for telling us', 'We review reported messages. Block this person to stop seeing them now.'),
      (e) =>
        // One report per person per message, so the rules refuse a second.
        (e as { code?: string }).code === 'permission-denied'
          ? Alert.alert("We couldn't add this report", 'You may have already reported this message.')
          : Alert.alert('Could not send the report', describeFirebaseError(e, 'Try again in a moment.'))
    );
  };

  const confirmBlock = ({ senderId, senderName }: SquadMessage) =>
    Alert.alert(
      `Block ${senderName}?`,
      `You won't see their messages or photos, and they can't send you friend requests. This also ends any friendship or night link${
        squad?.hostId === user?.uid ? ' and removes them from this squad.' : '. You can then choose to leave this squad.'
      }`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Block',
          style: 'destructive',
          onPress: () => {
            block(senderId).catch((e) => Alert.alert('Could not block', describeFirebaseError(e, 'Try again in a moment.')));
          },
        },
      ]
    );

  const openMessageMenu = (message: SquadMessage) =>
    Alert.alert(message.senderName, undefined, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Report message', onPress: () => report(message) },
      { text: 'Block', style: 'destructive', onPress: () => confirmBlock(message) },
    ]);

  const renderItem = ({ item }: { item: SquadMessage }) => {
    const mine = item.senderId === user?.uid;
    const custom = bubbleColors(item.bubble, mode);
    const colorStyle = [mine && styles.textMine, custom && { color: custom.text }];
    let body: React.ReactNode;
    if (item.kind === 'gif' && item.gifUrl) {
      // Clamped: gifW/gifH come from the message, not from GIPHY.
      const ratio =
        item.gifW && item.gifH && item.gifW > 0 && item.gifH > 0
          ? Math.min(Math.max(item.gifH / item.gifW, 0.25), 3)
          : 1;
      body = (
        <Image
          source={item.gifUrl}
          style={[styles.gif, { width: GIF_WIDTH, height: GIF_WIDTH * ratio }]}
          contentFit="cover"
          accessibilityLabel="GIF"
        />
      );
    } else if (item.kind === 'sticker') {
      const sticker = findSticker(item.sticker);
      body = (
        <View style={styles.stickerMsg}>
          <Text style={styles.stickerGlyph}>{sticker?.glyph ?? '❔'}</Text>
          {sticker?.label ? <Text style={styles.stickerCaption}>{sticker.label}</Text> : null}
        </View>
      );
    } else if (item.venueId) {
      const { venueId } = item;
      body = (
        <>
          <LinkedVenueCard
            venueId={venueId}
            name={item.venueName}
            venue={venues[venueId]}
            onPress={() => navigation.navigate('Venue', { venueId, squadId })}
          />
          {item.text ? <Text style={styles.text}>{item.text}</Text> : null}
        </>
      );
    } else {
      body = (
        <View
          style={[
            styles.bubble,
            mine ? styles.bubbleMine : styles.bubbleTheirs,
            custom && { backgroundColor: custom.bg, borderWidth: 0 },
          ]}
        >
          {item.venueName ? (
            <Text style={[styles.venue, ...colorStyle]}>📍 {item.venueName}</Text>
          ) : null}
          {item.text ? <Text style={[styles.text, ...colorStyle]}>{item.text}</Text> : null}
        </View>
      );
    }
    return (
      <View style={[styles.row, mine && styles.rowMine]}>
        {!mine && (
          <Pressable
            onPress={() => openMessageMenu(item)}
            hitSlop={10}
            style={styles.senderRow}
            accessibilityRole="button"
            accessibilityLabel={`${item.senderName}, report or block`}
          >
            <Text style={styles.sender}>{item.senderName}</Text>
            <Ionicons name="ellipsis-horizontal" size={14} color={colors.textMuted} />
          </Pressable>
        )}
        {body}
      </View>
    );
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <Pressable onPress={() => navigation.goBack()} hitSlop={12} accessibilityLabel="Back">
          <Ionicons name="chevron-back" size={26} color={colors.text} />
        </Pressable>
        <Text style={styles.title}>Squad {squad?.pin ?? ''}</Text>
        {showPro ? (
          <Pressable
            onPress={() => (chatBubbles ? setPickerOpen(true) : showLocked('bubbles'))}
            hitSlop={12}
            accessibilityLabel="Bubble style"
          >
            <Ionicons name="color-palette-outline" size={24} color={colors.text} />
          </Pressable>
        ) : (
          <View style={styles.headerGap} />
        )}
      </View>

      {!squad ? (
        <Text style={styles.empty}>This squad has ended, or you're no longer in it.</Text>
      ) : (
        <FlatList
          inverted
          data={messages.filter((m) => !blocked.includes(m.senderId))}
          keyExtractor={(m) => m.id}
          renderItem={renderItem}
          contentContainerStyle={styles.list}
          // The inverted list flips this back itself; an extra flip mirrors it on Android.
          ListEmptyComponent={<Text style={styles.empty}>Say hi and plan the night here.</Text>}
        />
      )}

      {error ? <Text style={styles.error}>{error}</Text> : null}
      {squad && trayOpen && (
        <ChatTray
          canAllStickers={chatAllStickers}
          canGifs={chatGifs}
          onSticker={(ref) => sendExtra({ kind: 'sticker', sticker: ref })}
          onGif={(g: Gif) => sendExtra({ kind: 'gif', gifUrl: g.url, gifW: g.width, gifH: g.height })}
          onLocked={showLocked}
        />
      )}
      {squad && (
        <View style={[styles.inputBar, { paddingBottom: insets.bottom + 8 }]}>
          <Pressable
            onPress={() => {
              // Tray and keyboard together leave no room for the list on small phones.
              Keyboard.dismiss();
              setTrayOpen((o) => !o);
            }}
            style={styles.trayButton}
            accessibilityLabel={`${trayOpen ? 'Close stickers' : 'Stickers'}${GIPHY_ENABLED ? ' and GIFs' : ''}`}
          >
            <Ionicons name={trayOpen ? 'close' : 'happy-outline'} size={24} color={colors.textMuted} />
          </Pressable>
          <TextInput
            style={styles.input}
            value={draft}
            onChangeText={setDraft}
            onFocus={() => setTrayOpen(false)}
            placeholder="Message your squad"
            placeholderTextColor={colors.textFaint}
            maxLength={MAX_MESSAGE_LENGTH}
            multiline
          />
          <Pressable
            onPress={handleSend}
            disabled={!draft.trim()}
            style={({ pressed }) => [styles.send, (pressed || !draft.trim()) && styles.dim]}
            accessibilityLabel="Send"
          >
            <Ionicons name="send" size={18} color={colors.onPrimary} />
          </Pressable>
        </View>
      )}

      <Modal visible={pickerOpen} transparent animationType="fade" onRequestClose={() => setPickerOpen(false)}>
        <Pressable style={styles.scrim} onPress={() => setPickerOpen(false)}>
          <View style={styles.picker}>
            <Text style={styles.pickerTitle}>Bubble style</Text>
            {[DEFAULT_BUBBLE, ...Object.keys(BUBBLE_STYLES)].map((id) => {
              const c = bubbleColors(id, mode);
              return (
                <Pressable
                  key={id}
                  onPress={() => chooseBubble(id)}
                  style={styles.pickerRow}
                  accessibilityState={{ selected: bubble === id }}
                >
                  <View style={[styles.bubble, styles.bubbleMine, c && { backgroundColor: c.bg }]}>
                    <Text style={[styles.text, styles.textMine, c && { color: c.text }]}>
                      {BUBBLE_STYLES[id]?.name ?? 'Default'}
                    </Text>
                  </View>
                  {bubble === id && <Ionicons name="checkmark" size={20} color={colors.primaryText} />}
                </Pressable>
              );
            })}
          </View>
        </Pressable>
      </Modal>

      <ProUpsellModal
        visible={!!upsell}
        title={upsell?.title}
        message={upsell?.message}
        ctaLabel={upgradeCtaLabel}
        source="squad-chat"
        onClose={() => setUpsell(null)}
      />
    </KeyboardAvoidingView>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingBottom: 10,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    title: { color: colors.text, fontSize: 17, fontWeight: '700' },
    headerGap: { width: 24 }, // keeps the title centred
    list: { padding: 16, gap: 8, flexGrow: 1 },
    row: { alignItems: 'flex-start', maxWidth: '80%' },
    rowMine: { alignSelf: 'flex-end', alignItems: 'flex-end' },
    senderRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 2, marginLeft: 4 },
    sender: { color: colors.textMuted, fontSize: 12 },
    bubble: { borderRadius: 18, paddingHorizontal: 14, paddingVertical: 9 },
    bubbleMine: { backgroundColor: colors.primary },
    bubbleTheirs: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
    text: { color: colors.text, fontSize: 15 },
    textMine: { color: colors.onPrimary },
    venue: { color: colors.text, fontSize: 15, fontWeight: '700' },
    empty: { color: colors.textMuted, textAlign: 'center', marginTop: 40 },
    error: { color: colors.danger, textAlign: 'center', paddingHorizontal: 16 },
    inputBar: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: 8,
      paddingHorizontal: 12,
      paddingTop: 8,
      borderTopWidth: 1,
      borderTopColor: colors.border,
    },
    input: {
      flex: 1,
      maxHeight: 120,
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: 20,
      paddingHorizontal: 14,
      paddingVertical: 10,
      color: colors.text,
      fontSize: 15,
    },
    send: {
      backgroundColor: colors.primary,
      width: 42,
      height: 42,
      borderRadius: 21,
      alignItems: 'center',
      justifyContent: 'center',
    },
    dim: { opacity: 0.5 },
    trayButton: { height: 42, justifyContent: 'center' },
    gif: { borderRadius: 14, backgroundColor: colors.surfaceLight },
    stickerMsg: { alignItems: 'center' },
    stickerGlyph: { fontSize: 64 },
    stickerCaption: { color: colors.textMuted, fontSize: 13, fontWeight: '700' },
    scrim: { flex: 1, backgroundColor: inkScrim(0.5), justifyContent: 'center', padding: 24 },
    picker: { backgroundColor: colors.surface, borderRadius: 16, padding: 16, gap: 8 },
    pickerTitle: { color: colors.text, fontSize: 17, fontWeight: '700', marginBottom: 4 },
    pickerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  });
}
