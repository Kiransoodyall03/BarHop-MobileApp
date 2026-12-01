// One-time notices shown from MainTabs (plan 1e). Owner: F (SCREENS & COPY).
// - learning: existing users, on the first launch of the Night Engine release.
// - friendNaming: users who already share likes; acknowledging it lets chips
//   name them (userLikes/{uid}.nameInChips = true).

import React, { useEffect, useRef, useState } from 'react';
import { Linking, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useAuth } from '../../context/AuthContext';
import { setNameInChips } from '../../services/friendService';
import { PRIVACY_URL } from '../../utils/links';
import { toDate } from '../../utils/timestamps';
import { useThemedStyles } from '../../theme/ThemeContext';
import { inkScrim, type ThemeColors } from '../../theme/colors';

type NoticeId = 'learning' | 'friendNaming';

const noticeKey = (id: NoticeId, uid: string) => `barhop.notice.${id}.v1.${uid}`;

// An account created after this launch (minus clock-skew slack) is new: it
// learns about personalisation at sign-up, so it never gets the "now learns" notice.
const LAUNCHED_AT = Date.now();
const NEW_ACCOUNT_SLACK_MS = 10 * 60 * 1000;

function markSeen(id: NoticeId, uid: string): Promise<void> {
  return AsyncStorage.setItem(noticeKey(id, uid), '1').catch((error) => {
    console.warn('[OneTimeNotices] could not store notice state:', error);
  });
}

/** Call when the user opts in to sharing under the naming wording, so the notice never repeats it. */
export function markFriendNamingSeen(uid: string): Promise<void> {
  return markSeen('friendNaming', uid);
}

const COPY: Record<NoticeId, { title: string; body: string; ok: string; no?: string }> = {
  learning: {
    title: 'Your deck, tuned to you',
    body: 'BarHop now learns from how you swipe — manage it in Profile.',
    ok: 'Got it',
  },
  friendNaming: {
    title: 'Friends can see your name',
    body: 'Friends who also share now see places you liked, with your first name.',
    ok: 'Got it',
    no: "Don't show my name",
  },
};

export default function OneTimeNotices() {
  const { user, profile } = useAuth();
  const styles = useThemedStyles(createStyles);
  const [queue, setQueue] = useState<NoticeId[]>([]);
  const [busy, setBusy] = useState(false);
  const checkedUid = useRef<string | null>(null);
  const uid = user?.uid ?? null;

  // Decided once per signed-in uid, from the first loaded profile. Turning
  // sharing on later goes through FriendsScreen, which marks the naming notice.
  useEffect(() => {
    if (!uid) {
      checkedUid.current = null;
      setQueue([]);
      return;
    }
    if (!profile || checkedUid.current === uid) return;
    checkedUid.current = uid;
    const createdAt = toDate(profile.createdAt)?.getTime() ?? null;
    const sharing = profile.socialDiscoveryEnabled === true;
    AsyncStorage.multiGet([noticeKey('learning', uid), noticeKey('friendNaming', uid)])
      .then(([[, learningSeen], [, namingSeen]]) => {
        if (checkedUid.current !== uid) return; // signed out meanwhile
        const next: NoticeId[] = [];
        if (!learningSeen) {
          if (createdAt != null && createdAt >= LAUNCHED_AT - NEW_ACCOUNT_SLACK_MS) {
            void markSeen('learning', uid);
          } else {
            next.push('learning');
          }
        }
        if (!namingSeen && sharing) next.push('friendNaming');
        setQueue(next);
      })
      .catch((error) => console.warn('[OneTimeNotices] could not read notice state:', error));
  }, [uid, profile]);

  const current = queue[0] ?? null;
  const next = () => setQueue((q) => q.slice(1));

  async function handleOk() {
    if (!uid || !current || busy) return;
    if (current === 'friendNaming') {
      setBusy(true);
      try {
        await setNameInChips(uid);
        await markSeen('friendNaming', uid);
      } catch (error) {
        // Not stored, so it asks again next launch. Unnamed is the safe side.
        console.warn('[OneTimeNotices] nameInChips write failed:', error);
      } finally {
        setBusy(false);
      }
    } else {
      void markSeen(current, uid);
    }
    next();
  }

  function handleNo() {
    if (!uid || !current) return;
    void markSeen(current, uid);
    next();
  }

  if (!current) return null;
  const copy = COPY[current];

  return (
    <Modal
      visible
      transparent
      animationType="fade"
      // Back dismisses for this launch only, without answering.
      onRequestClose={next}
    >
      <View style={styles.scrim}>
        <View style={styles.card} accessibilityViewIsModal>
          <Text style={styles.title} accessibilityRole="header">
            {copy.title}
          </Text>
          <Text style={styles.body}>{copy.body}</Text>

          <Pressable
            style={({ pressed }) => [styles.okButton, (pressed || busy) && styles.dim]}
            onPress={handleOk}
            disabled={busy}
            accessibilityRole="button"
          >
            <Text style={styles.okText}>{copy.ok}</Text>
          </Pressable>

          {copy.no ? (
            <Pressable style={styles.textButton} onPress={handleNo} hitSlop={8} accessibilityRole="button">
              <Text style={styles.noText}>{copy.no}</Text>
            </Pressable>
          ) : null}

          <Pressable
            style={styles.textButton}
            onPress={() => Linking.openURL(PRIVACY_URL)}
            hitSlop={8}
            accessibilityRole="link"
          >
            <Text style={styles.linkText}>Privacy policy</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    scrim: {
      flex: 1,
      backgroundColor: inkScrim(0.8),
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 32,
    },
    card: {
      width: '100%',
      backgroundColor: colors.background,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: 24,
      padding: 26,
      alignItems: 'center',
    },
    title: { color: colors.text, fontSize: 22, fontWeight: '800', textAlign: 'center' },
    body: {
      color: colors.textMuted,
      fontSize: 15,
      lineHeight: 22,
      textAlign: 'center',
      marginTop: 8,
      marginBottom: 22,
    },
    okButton: {
      alignSelf: 'stretch',
      alignItems: 'center',
      borderRadius: 14,
      paddingVertical: 15,
      backgroundColor: colors.primary,
    },
    okText: { color: colors.onPrimary, fontSize: 16, fontWeight: '700' },
    textButton: { marginTop: 14 },
    noText: { color: colors.textMuted, fontSize: 15, fontWeight: '600' },
    linkText: { color: colors.primaryText, fontSize: 14, fontWeight: '600' },
    dim: { opacity: 0.7 },
  });
