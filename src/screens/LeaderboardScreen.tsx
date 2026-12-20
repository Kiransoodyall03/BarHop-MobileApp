// This week's most-liked venues and people (MEMORY_MAP_WRAPPED_PLAN.md, step 12).
// The rankings come from publishLeaderboard only, never from this phone.
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import type { RootStackParamList } from '../navigation/AppNavigator';
import Avatar from '../components/Avatar';
import ChipSelect from '../components/form/ChipSelect';
import { useAuth } from '../context/AuthContext';
import { readLeaderboard, type LeaderboardRow } from '../services/memoryService';
import { listedVenues } from '../services/visitService';
import { useTheme, useThemedStyles } from '../theme/ThemeContext';
import type { ThemeColors } from '../theme/colors';

type Props = NativeStackScreenProps<RootStackParamList, 'Leaderboard'>;
type Board = 'venues' | 'users';

export default function LeaderboardScreen({ navigation }: Props) {
  const { user, profile } = useAuth();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const insets = useSafeAreaInsets();
  const [board, setBoard] = useState<Board>('venues');
  const [boards, setBoards] = useState<Record<Board, LeaderboardRow[]> | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setFailed(false);
    Promise.all([readLeaderboard('venues'), readLeaderboard('users'), listedVenues(null)])
      .then(([venues, users, listed]) => {
        const names = new Map(listed.map((v) => [v.venueKey, v.name]));
        // A venue that isn't in this phone's list has no name to show, so it is skipped.
        if (live) setBoards({ venues: venues.filter((r) => names.has(r.key)).map((r) => ({ ...r, name: names.get(r.key) })), users });
      })
      .catch((error) => {
        console.warn('[LeaderboardScreen] load failed:', error);
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [attempt]);

  const rows = boards?.[board].filter((r) => board === 'venues' || !profile?.blockedUids?.includes(r.key));

  return (
    <View style={[styles.root, { paddingTop: insets.top + 12 }]}>
      <View style={styles.header}>
        <Pressable onPress={() => navigation.goBack()} hitSlop={12} accessibilityRole="button" accessibilityLabel="Back">
          <Ionicons name="chevron-back" size={26} color={colors.text} />
        </Pressable>
        <View>
          <Text style={styles.title} accessibilityRole="header">Leaderboard</Text>
          <Text style={styles.meta}>Likes on public photos this week</Text>
        </View>
      </View>
      <ChipSelect
        options={[{ value: 'venues', label: 'Venues' }, { value: 'users', label: 'Users' }]}
        selected={board}
        onToggle={(v) => setBoard(v as Board)}
      />
      {failed ? (
        <View style={styles.empty}>
          <Text style={styles.name}>Couldn't load the leaderboard</Text>
          <Pressable onPress={() => setAttempt((n) => n + 1)} hitSlop={10} accessibilityRole="button">
            <Text style={styles.retry}>Try again</Text>
          </Pressable>
        </View>
      ) : !rows ? (
        <ActivityIndicator color={colors.primaryText} style={styles.empty} />
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(r) => r.key}
          contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
          ListEmptyComponent={
            <View style={styles.empty}>
              <Text style={styles.name}>Nothing ranked yet</Text>
              <Text style={styles.meta}>Post a public photo at a venue to get it on the board.</Text>
            </View>
          }
          renderItem={({ item, index }) => (
            <View style={styles.row}>
              <Text style={styles.rank}>{index + 1}</Text>
              {board === 'users' ? (
                <Avatar photoURL={item.photo} initials={(item.name ?? '').slice(0, 1).toUpperCase()} seed={item.key} size={38} />
              ) : null}
              <Text style={styles.name} numberOfLines={1}>
                {item.name}
                {item.key === user?.uid ? ' (you)' : ''}
              </Text>
              <Ionicons name="heart" size={15} color={colors.primaryText} />
              <Text style={styles.likes} accessibilityLabel={`${item.likes} likes`}>{item.likes}</Text>
            </View>
          )}
        />
      )}
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.background, paddingHorizontal: 20 },
    header: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 16 },
    title: { color: colors.text, fontSize: 24, fontWeight: '800' },
    meta: { color: colors.textMuted, fontSize: 13, marginTop: 2 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: colors.border },
    rank: { width: 30, color: colors.textMuted, fontSize: 16, fontWeight: '800' },
    name: { flexShrink: 1, flexGrow: 1, color: colors.text, fontSize: 15, fontWeight: '700' },
    likes: { color: colors.text, fontSize: 15, fontWeight: '700' },
    empty: { alignItems: 'center', paddingTop: 48, gap: 6 },
    retry: { color: colors.primaryText, fontSize: 15, fontWeight: '700' },
  });
