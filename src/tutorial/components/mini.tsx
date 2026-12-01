import React, { type PropsWithChildren } from 'react';
import {
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextProps,
  type ViewStyle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme, useThemedStyles } from '../../theme/ThemeContext';
import { darkColors, inkScrim, withAlpha, type ThemeColors } from '../../theme/colors';
import { MINI_TAB_BAR_H } from '../layout';

// Building blocks for the mini screens — small look-alikes of the real UI,
// drawn with the same colours, borders and radii rather than screenshots, so
// they follow the theme and never go stale.

export type IconName = React.ComponentProps<typeof Ionicons>['name'];

/** What every demo receives: whether its step is the one on screen. */
export interface DemoProps {
  active: boolean;
}

/**
 * Text inside a mini screen. Font scaling is off because the demos are laid out
 * with fixed numbers that the arrows depend on.
 */
export function MiniText(props: TextProps) {
  return <Text allowFontScaling={false} {...props} />;
}

export interface MiniVenue {
  name: string;
  chips: readonly string[];
  /** Flat colour standing in for the venue photo. */
  tint: string;
  icon: IconName;
  meta: string;
}

// Sample venues. Invented names — these are placeholders, not listings.
export const VENUES = {
  ember: {
    name: 'Ember & Rye',
    chips: ['cocktails', 'rooftop'],
    tint: '#7A3320',
    icon: 'wine',
    meta: 'Cocktail bar · 1.2 km',
  },
  tide: {
    name: 'Low Tide Social',
    chips: ['live music', 'late night'],
    tint: '#1B3557',
    icon: 'musical-notes',
    meta: 'Live music · 2.4 km',
  },
  juniper: {
    name: 'Juniper Yard',
    chips: ['craft beer', 'garden'],
    tint: '#2E4A2A',
    icon: 'beer',
    meta: 'Beer garden · 3.1 km',
  },
} as const satisfies Record<string, MiniVenue>;

export const PEOPLE = [
  { name: 'Thandi', initials: 'TM', tint: '#A3361B' },
  { name: 'Sipho', initials: 'SK', tint: '#0A6F8C' },
  { name: 'Mia', initials: 'MR', tint: '#6D4BB0' },
] as const;

interface MiniVenueCardProps extends PropsWithChildren {
  venue: MiniVenue;
  style?: StyleProp<ViewStyle>;
  /** Photo progress segments along the top. Off when a demo animates its own. */
  segments?: boolean;
  /** Extra "photos" layered over the first one, beneath the caption. */
  photos?: React.ReactNode;
}

/**
 * The flat colour + icon that stands in for a venue photo. By default the icon
 * is oversized and cropped off the corner; pass `artSize` for a thumbnail,
 * where it sits centred instead.
 */
export function MiniPhoto({
  tint,
  icon,
  artSize,
}: {
  tint: string;
  icon: IconName;
  artSize?: number;
}) {
  if (artSize) {
    return (
      <View style={[StyleSheet.absoluteFill, cardStyles.thumbArt, { backgroundColor: tint }]}>
        <Ionicons name={icon} size={artSize} color="rgba(255, 255, 255, 0.55)" />
      </View>
    );
  }
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: tint }]}>
      <Ionicons
        name={icon}
        size={104}
        color="rgba(255, 255, 255, 0.14)"
        style={cardStyles.art}
      />
    </View>
  );
}

/** The swipe card: full-bleed "photo", name, category chips, open status. */
export function MiniVenueCard({
  venue,
  style,
  segments = true,
  photos,
  children,
}: MiniVenueCardProps) {
  return (
    <View style={[cardStyles.card, style]}>
      <MiniPhoto tint={venue.tint} icon={venue.icon} />
      {photos}
      {segments ? (
        <View style={cardStyles.segments}>
          <View style={[cardStyles.segment, cardStyles.segmentActive]} />
          <View style={cardStyles.segment} />
          <View style={cardStyles.segment} />
        </View>
      ) : null}
      <View style={cardStyles.caption}>
        <MiniText style={cardStyles.name} numberOfLines={1}>
          {venue.name}
        </MiniText>
        <View style={cardStyles.chipRow}>
          {venue.chips.map((chip) => (
            <View key={chip} style={[cardStyles.chip, { borderColor: darkColors.primary }]}>
              <MiniText style={cardStyles.chipText}>{chip}</MiniText>
            </View>
          ))}
        </View>
        <View style={cardStyles.statusRow}>
          <View style={cardStyles.status}>
            <View style={cardStyles.statusDot} />
            <MiniText style={cardStyles.statusText}>Open</MiniText>
          </View>
        </View>
      </View>
      {children}
    </View>
  );
}

// Sits on a "photo" in both themes — fixed dark chrome and white text, exactly
// as the real card does.
const cardStyles = StyleSheet.create({
  card: {
    borderRadius: 16,
    overflow: 'hidden',
    justifyContent: 'flex-end',
  },
  art: {
    position: 'absolute',
    top: '18%',
    right: -14,
    transform: [{ rotate: '-12deg' }],
  },
  thumbArt: { alignItems: 'center', justifyContent: 'center' },
  segments: {
    position: 'absolute',
    top: 8,
    left: 8,
    right: 8,
    flexDirection: 'row',
    gap: 3,
  },
  segment: {
    flex: 1,
    height: 2,
    borderRadius: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.35)',
  },
  segmentActive: { backgroundColor: '#FFFFFF' },
  caption: {
    backgroundColor: inkScrim(0.5),
    paddingHorizontal: 11,
    paddingTop: 9,
    paddingBottom: 11,
  },
  name: { color: '#FFFFFF', fontSize: 16, fontWeight: '800', letterSpacing: 0.2 },
  chipRow: { flexDirection: 'row', gap: 4, marginTop: 5 },
  chip: {
    backgroundColor: inkScrim(0.45),
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  chipText: {
    color: '#FFFFFF',
    fontSize: 7.5,
    fontWeight: '600',
    textTransform: 'capitalize',
  },
  statusRow: { flexDirection: 'row', marginTop: 6 },
  status: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: withAlpha(darkColors.like, 0.18),
    borderRadius: 999,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  statusDot: { width: 4, height: 4, borderRadius: 2, backgroundColor: darkColors.like },
  statusText: { color: '#FFFFFF', fontSize: 7.5, fontWeight: '700' },
});

interface MiniAvatarProps {
  initials: string;
  size: number;
  tint: string;
  style?: StyleProp<ViewStyle>;
}

export function MiniAvatar({ initials, size, tint, style }: MiniAvatarProps) {
  return (
    <View
      style={[
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: tint,
          alignItems: 'center',
          justifyContent: 'center',
        },
        style,
      ]}
    >
      <MiniText style={{ color: '#FFFFFF', fontSize: size * 0.36, fontWeight: '800' }}>
        {initials}
      </MiniText>
    </View>
  );
}

const ACTION_ICONS: Record<'nope' | 'like' | 'rewind', IconName> = {
  nope: 'close',
  like: 'heart',
  rewind: 'arrow-undo',
};

/** One of the round deck buttons under the swipe card. */
export function MiniActionButton({
  kind,
  size = 34,
}: {
  kind: 'nope' | 'like' | 'rewind';
  size?: number;
}) {
  const { colors } = useTheme();
  const ink = kind === 'nope' ? colors.nope : kind === 'like' ? colors.like : colors.accent;
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        borderWidth: 1.5,
        borderColor: ink,
        backgroundColor: colors.actionButtonBg,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Ionicons name={ACTION_ICONS[kind]} size={size * 0.5} color={ink} />
    </View>
  );
}

export type MiniTab = 'discover' | 'squad' | 'friends' | 'itinerary' | 'profile';

// Same icons and order as MainTabs, so each step shows which tab it lives on.
const TABS: readonly { id: MiniTab; label: string; on: IconName; off: IconName }[] = [
  { id: 'discover', label: 'Discover', on: 'flame', off: 'flame-outline' },
  { id: 'squad', label: 'Squad', on: 'people', off: 'people-outline' },
  { id: 'friends', label: 'Friends', on: 'heart', off: 'heart-outline' },
  { id: 'itinerary', label: 'Itinerary', on: 'map', off: 'map-outline' },
  { id: 'profile', label: 'Profile', on: 'person', off: 'person-outline' },
];

export function MiniTabBar({ active }: { active: MiniTab }) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createTabStyles);
  return (
    <View style={styles.bar}>
      {TABS.map((tab) => {
        const focused = tab.id === active;
        const tint = focused ? colors.primaryText : colors.textFaint;
        return (
          <View key={tab.id} style={styles.tab}>
            <Ionicons name={focused ? tab.on : tab.off} size={13} color={tint} />
            <MiniText style={[styles.label, { color: tint }]}>{tab.label}</MiniText>
          </View>
        );
      })}
    </View>
  );
}

const createTabStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    bar: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      height: MINI_TAB_BAR_H,
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: colors.tabBarBg,
      borderTopColor: colors.border,
      borderTopWidth: 1,
    },
    tab: { flex: 1, alignItems: 'center', gap: 1 },
    label: { fontSize: 6, fontWeight: '600' },
  });
