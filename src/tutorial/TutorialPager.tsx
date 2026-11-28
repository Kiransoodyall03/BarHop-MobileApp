import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BackHandler,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme, useThemedStyles } from '../theme/ThemeContext';
import type { ThemeColors } from '../theme/colors';
import ProgressSegments from './components/ProgressSegments';
import Stage from './components/Stage';
import { STAGE_H, STAGE_W } from './layout';
import {
  SECTION_LABELS,
  STEPS,
  positionInSection,
  skipTarget,
  type TutorialStep,
} from './steps';

const LAST_INDEX = STEPS.length - 1;
// Past this the mini screen stops looking like a phone and starts looking like
// a poster — it only comes into play on tablets.
const MAX_STAGE_SCALE = 1.35;

interface StepPageProps {
  step: TutorialStep;
  index: number;
  active: boolean;
  /** Within one page of the current step. */
  nearby: boolean;
  width: number;
  height: number;
}

const StepPage = React.memo(function StepPage({
  step,
  index,
  active,
  nearby,
  width,
  height,
}: StepPageProps) {
  const styles = useThemedStyles(createStyles);
  const [scale, setScale] = useState<number | null>(null);
  // Demos mount the first time their step comes within one page, then stay
  // mounted (idle demos cost nothing) so nothing pops out mid-swipe.
  const [mounted, setMounted] = useState(nearby);
  const { position, total } = positionInSection(index);

  useEffect(() => {
    if (nearby) setMounted(true);
  }, [nearby]);

  const handleStageLayout = (event: LayoutChangeEvent) => {
    const { width: w, height: h } = event.nativeEvent.layout;
    if (w <= 0 || h <= 0) return;
    const next = Math.max(0.45, Math.min(MAX_STAGE_SCALE, w / STAGE_W, h / STAGE_H));
    setScale((previous) =>
      previous !== null && Math.abs(previous - next) < 0.005 ? previous : next
    );
  };

  return (
    <View style={{ width, height }}>
      <View style={styles.copy}>
        <View style={styles.tagRow}>
          <View style={styles.tag}>
            <Text style={styles.tagText} maxFontSizeMultiplier={1.2}>
              {SECTION_LABELS[step.section]}
            </Text>
          </View>
          {total > 1 ? (
            <Text style={styles.tagCount} maxFontSizeMultiplier={1.2}>
              {position} / {total}
            </Text>
          ) : null}
        </View>
        <Text
          style={styles.headline}
          accessibilityRole="header"
          numberOfLines={3}
          adjustsFontSizeToFit
          minimumFontScale={0.8}
          maxFontSizeMultiplier={1.15}
        >
          {step.headline}
        </Text>
        <Text style={styles.sub} maxFontSizeMultiplier={1.25}>
          {step.sub}
        </Text>
      </View>

      <View style={styles.stageArea} onLayout={handleStageLayout}>
        {scale !== null && mounted ? <Stage step={step} active={active} scale={scale} /> : null}
      </View>
    </View>
  );
});

interface TutorialPagerProps {
  /** Called once, when the user finishes the last step or skips the lot. */
  onFinish: () => void;
}

/**
 * The tutorial itself: one page per step, swiped or stepped through, with
 * Back / Next / Skip (to the next feature) / Skip all. Knows nothing about
 * navigation or accounts — the screen wrapping it decides what finishing means.
 */
export default function TutorialPager({ onFinish }: TutorialPagerProps) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const scrollRef = useRef<ScrollView>(null);
  // The step the UI is on, the page the scroll view is actually showing, and
  // (while a button-driven scroll is in flight) where it is headed.
  const indexRef = useRef(0);
  const scrolledRef = useRef(0);
  const targetRef = useRef<number | null>(null);
  const finishedRef = useRef(false);
  const [index, setIndex] = useState(0);
  const [pagerHeight, setPagerHeight] = useState(0);

  const isFirst = index === 0;
  const isLast = index === LAST_INDEX;
  const skipTo = skipTarget(index);

  // Buttons switch step immediately: the progress bar and the incoming demo
  // should not wait for the page to finish sliding over.
  const goTo = useCallback(
    (next: number) => {
      const clamped = Math.max(0, Math.min(LAST_INDEX, next));
      if (clamped !== scrolledRef.current) targetRef.current = clamped;
      indexRef.current = clamped;
      setIndex(clamped);
      scrollRef.current?.scrollTo({ x: clamped * width, animated: true });
    },
    [width]
  );

  // A double tap must not finish twice — on a replay that would pop two screens.
  const finish = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    onFinish();
  }, [onFinish]);

  // Swiping sets the step from the scroll position. While a button-driven
  // scroll is travelling, the pages it passes on the way are ignored.
  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (width <= 0) return;
      const next = Math.round(event.nativeEvent.contentOffset.x / width);
      if (next < 0 || next > LAST_INDEX) return;
      scrolledRef.current = next;
      if (targetRef.current !== null) {
        if (next === targetRef.current) targetRef.current = null;
        return;
      }
      if (next === indexRef.current) return;
      indexRef.current = next;
      setIndex(next);
    },
    [width]
  );

  // A finger on the pager always wins over a scroll a button started.
  const handleScrollBeginDrag = useCallback(() => {
    targetRef.current = null;
  }, []);

  // Keep the current step in view if the window is resized or rotated.
  useEffect(() => {
    scrollRef.current?.scrollTo({ x: indexRef.current * width, animated: false });
  }, [width]);

  // Android's back button walks back through the steps before leaving.
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (indexRef.current === 0) return false;
      goTo(indexRef.current - 1);
      return true;
    });
    return () => subscription.remove();
  }, [goTo]);

  const handlePagerLayout = (event: LayoutChangeEvent) => {
    setPagerHeight(event.nativeEvent.layout.height);
  };

  return (
    <View style={[styles.container, { paddingTop: insets.top + 10 }]}>
      <View style={styles.topBar}>
        <ProgressSegments index={index} />
        <Pressable
          onPress={finish}
          disabled={isLast}
          hitSlop={14}
          style={({ pressed }) => [isLast && styles.hidden, pressed && styles.dim]}
          accessibilityRole="button"
          accessibilityLabel="Skip the whole tutorial"
        >
          <Text style={styles.skipAllText} maxFontSizeMultiplier={1.2}>
            SKIP ALL
          </Text>
        </Pressable>
      </View>

      <ScrollView
        ref={scrollRef}
        style={styles.pager}
        horizontal
        pagingEnabled
        bounces={false}
        overScrollMode="never"
        showsHorizontalScrollIndicator={false}
        scrollEventThrottle={16}
        onScroll={handleScroll}
        onScrollBeginDrag={handleScrollBeginDrag}
        onLayout={handlePagerLayout}
      >
        {pagerHeight > 0
          ? STEPS.map((step, i) => (
              <StepPage
                key={step.id}
                step={step}
                index={i}
                active={i === index}
                nearby={Math.abs(i - index) <= 1}
                width={width}
                height={pagerHeight}
              />
            ))
          : null}
      </ScrollView>

      <View style={[styles.controls, { paddingBottom: insets.bottom + 10 }]}>
        <View style={styles.primaryRow}>
          {isFirst ? null : (
            <Pressable
              onPress={() => goTo(index - 1)}
              style={({ pressed }) => [styles.backButton, pressed && styles.dim]}
              accessibilityRole="button"
              accessibilityLabel="Back"
            >
              <Ionicons name="arrow-back" size={22} color={colors.text} />
            </Pressable>
          )}

          <Pressable
            onPress={isLast ? finish : () => goTo(index + 1)}
            style={({ pressed }) => [styles.nextButton, pressed && styles.dim]}
            accessibilityRole="button"
          >
            <LinearGradient
              colors={colors.buttonGradient}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.nextInner}
            >
              <Text style={styles.nextText} maxFontSizeMultiplier={1.2}>
                {isLast ? "LET'S GO" : 'NEXT'}
              </Text>
              <Ionicons name="arrow-forward" size={18} color={colors.onPrimary} />
            </LinearGradient>
          </Pressable>
        </View>

        <Pressable
          onPress={() => skipTo !== null && goTo(skipTo)}
          disabled={skipTo === null}
          hitSlop={6}
          style={({ pressed }) => [
            styles.skipSection,
            skipTo === null && styles.hidden,
            pressed && styles.dim,
          ]}
          accessibilityRole="button"
        >
          <Text style={styles.skipSectionText} maxFontSizeMultiplier={1.2}>
            {skipTo !== null ? `SKIP TO ${SECTION_LABELS[STEPS[skipTo].section]}` : 'SKIP'}
          </Text>
          <Ionicons name="play-skip-forward" size={12} color={colors.textMuted} />
        </Pressable>
      </View>
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    // Kept in the layout but invisible, so the rows never change height between steps.
    hidden: { opacity: 0 },
    dim: { opacity: 0.6 },

    topBar: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 18,
      paddingHorizontal: 24,
      height: 30,
    },
    skipAllText: {
      color: colors.textMuted,
      fontSize: 12,
      fontWeight: '800',
      letterSpacing: 1,
    },

    pager: { flex: 1 },
    copy: { paddingHorizontal: 24, paddingTop: 14 },
    tagRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    tag: {
      backgroundColor: colors.accent,
      borderRadius: 4,
      paddingHorizontal: 7,
      paddingVertical: 3,
    },
    tagText: {
      color: colors.onAccent,
      fontSize: 11,
      fontWeight: '800',
      letterSpacing: 1.5,
    },
    tagCount: {
      color: colors.textFaint,
      fontSize: 11,
      fontWeight: '700',
      letterSpacing: 1,
    },
    headline: {
      color: colors.text,
      fontSize: 26,
      lineHeight: 29,
      fontWeight: '900',
      letterSpacing: -0.4,
      marginTop: 10,
    },
    sub: {
      color: colors.textMuted,
      fontSize: 14,
      lineHeight: 20,
      marginTop: 8,
    },
    stageArea: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: 6,
    },

    controls: { paddingHorizontal: 24, paddingTop: 8 },
    primaryRow: { flexDirection: 'row', gap: 10 },
    backButton: {
      width: 54,
      height: 54,
      borderRadius: 14,
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
      alignItems: 'center',
      justifyContent: 'center',
    },
    nextButton: { flex: 1, height: 54, borderRadius: 14, overflow: 'hidden' },
    nextInner: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
    },
    nextText: {
      color: colors.onPrimary,
      fontSize: 16,
      fontWeight: '800',
      letterSpacing: 1.2,
    },
    skipSection: {
      alignSelf: 'center',
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingVertical: 12,
      paddingHorizontal: 12,
    },
    skipSectionText: {
      color: colors.textMuted,
      fontSize: 12,
      fontWeight: '800',
      letterSpacing: 1,
    },
  });
