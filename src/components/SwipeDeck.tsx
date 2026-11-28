import React, {
  forwardRef,
  memo,
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Dimensions, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import { Directions, Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import VenueCard from './VenueCard';
import NativeAdCard from '../ads/NativeAdCard';
import {
  DRAG_START,
  FX_GUARD,
  FX_OFF,
  FX_ON,
  NopeAbove,
  NopeBetween,
  YeahEffect,
  useSwipeEffects,
} from './swipeEffects';
import { usePreferences } from '../context/PreferencesContext';
import { darkColors, inkScrim } from '../theme/colors';
import type { DeckItem, SwipeDirection, VenueWithId } from '../types';
import type { GestureSignal } from '../deck/types';

const { width: SCREEN_WIDTH } = Dimensions.get('window');
const SWIPE_THRESHOLD = SCREEN_WIDTH * 0.32;
const FLING_VELOCITY = 800;
const OFFSCREEN_X = SCREEN_WIDTH * 1.4;
/** A spring-back whose peak drag reached this far reports a hesitation. */
const HESITATION_PX = 40;

/** Fly-off duration (ms). The NOPE / YEAH timelines (swipeEffects/looks.ts) hand off at 240 ms. */
const FLY_MS = 240;

// Deck phase, kept on the UI thread: IDLE → FLYING (the fly-off is running) →
// LANDED (the next card is already the top card; React has yet to commit the
// new index) → IDLE. Button presses are accepted only while IDLE. A drag that
// starts on the departing card catches it (back to IDLE); any other drag that
// starts while the deck is busy is held, then takes the new top card at IDLE.
const DECK_IDLE = 0;
const DECK_FLYING = 1;
const DECK_LANDED = 2;

// `mass: 1` is deliberate: Reanimated 4 defaults to mass 4, which swings the
// card past the threshold and would flash the opposite effect or stamp.
const SPRING_BACK = { damping: 16, stiffness: 160, mass: 1 };
// A cancelling flick can spring back from far beyond the threshold, where even
// that ~8% overshoot crosses the 16px dead zone and would flash the opposite
// effect or stamp, so this spring-back stops at centre instead.
const SPRING_BACK_CLAMPED = { ...SPRING_BACK, overshootClamping: true };
const REWIND_SPRING = { damping: 18, stiffness: 140, mass: 1, overshootClamping: true };

export interface SwipeDeckHandle {
  swipeLeft: () => void;
  swipeRight: () => void;
  /**
   * Pro Rewind: steps back to the previously swiped VENUE card (ad slots are
   * skipped — dismissed ads never return) and animates it back into place.
   * Returns the target index, or null when there is nothing to rewind to.
   */
  rewind: () => number | null;
}

/**
 * Remount with `<SwipeDeck key={deckKey}>` for a new deck: nothing resets when
 * `items` changes. Between swipes `items` may change only after `items[index + 1]`;
 * `items[0..index+1]` must keep their ids and object identity.
 */
interface SwipeDeckProps {
  items: readonly DeckItem[];
  onSwiped: (item: DeckItem, direction: SwipeDirection, index: number) => void;
  /** Upward fling on a VENUE card — opens the details sheet. Never fires for ads. */
  onSwipeUp?: (venue: VenueWithId) => void;
  /** A spring-back of the top card: hesitation (peak drag >= 40 px) or catch (it had passed the threshold). */
  onGestureSignal?: (signal: GestureSignal) => void;
  /** A tap that cycled the top venue card's photo or video. */
  onMediaTap?: (itemId: string) => void;
}

/** A deck move React has yet to commit; the layout effect applies it to the UI thread. */
interface PendingMove {
  kind: 'promote' | 'rewind';
  /** The index React commits for this move. */
  index: number;
}

/**
 * Tinder-style gesture deck (reanimated + gesture-handler). Renders venues
 * and native ad slots. The top card tracks the finger with rotation; past-
 * threshold or fling releases fly off and report the swipe, anything else
 * springs back (a hard flick against the drag cancels). The ✕/♥ buttons drive
 * the exact same animation via the imperative handle — they only ever animate
 * OUR card view.
 *
 * Structure: one GestureDetector over one deck view whose keyed children are,
 * bottom to top, [next card, NopeBetween, top card, NopeAbove, YeahEffect].
 * Each card's look comes from its index relative to `uiIndex` (the top card on
 * the UI thread), so when a fly-off lands the next card becomes the top card
 * in that same frame and keeps its native view: no remount, no image reload,
 * no second ad request. React catches up afterwards (see the deck phases
 * above); button presses are ignored and new drags held until it has, so one
 * press swipes exactly one card the user has actually seen.
 *
 * Swipe effects (./swipeEffects): a cartoon NOPE X under the departing card
 * on a left swipe, YEAH plus flames over the deck on a right swipe. They
 * replace the LIKE/NOPE stamps; the stamps come back when swipe animations are
 * hidden (Profile setting, defaulting to the OS reduce-motion setting).
 *
 * Ad-card compliance: swiping an ad card dismisses it through this pan
 * gesture without any interaction reaching the ad SDK. Nothing overlays or
 * reinterprets an ad: no stamps and no swipe-up gesture while an ad is on
 * top, and no NOPE/YEAH effects while an ad is the top card or the next card.
 * The venue in front of an ad shows the plain stamps instead, and an effect
 * still fading from the card before it is cut the moment that venue is
 * touched or swiped, before the ad can show (see NativeAdCard for the full
 * compliance notes).
 */
const SwipeDeck = forwardRef<SwipeDeckHandle, SwipeDeckProps>(function SwipeDeck(
  { items, onSwiped, onSwipeUp, onGestureSignal, onMediaTap },
  ref
) {
  const { hideSwipeAnimations } = usePreferences();
  const [index, setIndex] = useState(0);
  const indexRef = useRef(0);
  const pendingMoveRef = useRef<PendingMove | null>(null);

  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  // Which item is the top card on the UI thread. Runs one ahead of `index`
  // between a landing and React's commit.
  const uiIndex = useSharedValue(0);
  const phase = useSharedValue(DECK_IDLE);
  // 1 while a finger owns the top card; 2 while a drag that started during a
  // fly-off or a landing waits for IDLE to take the new top card.
  const dragging = useSharedValue(0);
  // Card offset from the finger's translation, so a caught or held drag moves
  // the card on from where it is instead of jumping to the finger.
  const grabX = useSharedValue(0);
  const grabY = useSharedValue(0);
  // Peak |translateX| of the drag that owns the top card, for gesture signals.
  const peakX = useSharedValue(0);
  // 1 when the current touch went down on the card while it was flying off.
  const touchOnFlyingCard = useSharedValue(0);
  // The deck's width (onLayout), for that test.
  const deckWidth = useSharedValue(SCREEN_WIDTH);
  const fx = useSwipeEffects(translateX, SWIPE_THRESHOLD);

  const topItem = items[index];
  const nextItem = items[index + 1];
  const topIsVenue = topItem?.kind === 'venue';
  // OFF: effects hidden, or an ad on top (effect layers unmounted). GUARD: a
  // venue with an ad behind it (that card gets the stamps). ON otherwise.
  const fxMode =
    hideSwipeAnimations || !topIsVenue ? FX_OFF : nextItem?.kind === 'ad' ? FX_GUARD : FX_ON;

  // A new deck is a remount (keyed by the caller), so nothing resets on `items`.
  // Dev check: the cards up to the visible next card must never swap.
  const prevItemsRef = useRef(items);
  useLayoutEffect(() => {
    if (!__DEV__) return;
    const prev = prevItemsRef.current;
    prevItemsRef.current = items;
    const locked = Math.min(indexRef.current + 2, prev.length);
    for (let i = 0; i < locked; i++) {
      if (items[i] !== prev[i]) {
        const same = items[i]?.id === prev[i].id ? ', same id, new object' : '';
        console.warn(
          `[SwipeDeck] locked item ${i} changed (${prev[i].id} -> ${items[i]?.id ?? 'none'}${same})`
        );
      }
    }
  }, [items]);

  // Called (on the JS thread) once a fly-off lands; by then the UI thread has
  // already promoted the next card, so this only reports the swipe and moves
  // React along — it never writes shared values. Kept fresh in a ref so the
  // worklet can hold one stable callback.
  const completeSwipeRef = useRef<(direction: SwipeDirection, swipedIndex: number) => void>(
    () => {}
  );
  completeSwipeRef.current = (direction, swipedIndex) => {
    const current = indexRef.current;
    // A rewind (or a fresh deck) got in first: this landing is stale. Dropping
    // it is safe, because that move puts the UI thread back in step itself.
    if (swipedIndex !== current) return;
    const item = items[current];
    if (item) onSwiped(item, direction, current);
    const next = current + 1;
    indexRef.current = next;
    pendingMoveRef.current = { kind: 'promote', index: next };
    setIndex(next);
  };
  const completeSwipe = useCallback((direction: SwipeDirection, swipedIndex: number) => {
    completeSwipeRef.current(direction, swipedIndex);
  }, []);

  // A committed swipe, from a gesture release or a button. Reads only shared
  // values, so nothing it decides on can be a stale React value.
  const flingOff = useCallback(
    (direction: SwipeDirection) => {
      'worklet';
      if (phase.value !== DECK_IDLE) return; // one press = one card the user has actually seen
      phase.value = DECK_FLYING;
      dragging.value = 0; // a finger still on the card no longer owns it
      const sign = direction === 'right' ? 1 : -1;
      // FIRST: under the OS reduce-motion setting the fly-off below lands
      // synchronously, inside the assignment.
      fx.startBurst(sign);
      translateX.value = withTiming(sign * OFFSCREEN_X, { duration: FLY_MS }, (finished) => {
        // Caught, or a fresh deck took over: both leave FLYING before this
        // runs, so there is nothing to undo here.
        if (!finished || phase.value !== DECK_FLYING) return;
        // The next card becomes the top card in THIS frame (same native view),
        // and the landed card hides as translateX resets, so it never snaps
        // back into view while React catches up.
        const swiped = uiIndex.value;
        phase.value = DECK_LANDED;
        uiIndex.value = swiped + 1;
        translateX.value = 0;
        translateY.value = 0;
        fx.handOff(); // bursts carry on as leftovers above the promoted card
        scheduleOnRN(completeSwipe, direction, swiped);
      });
    },
    [phase, dragging, fx, translateX, translateY, uiIndex, completeSwipe]
  );

  // After each commit: tell the effects what is on screen now, then apply the
  // move React has just committed (if any) on the UI thread.
  useLayoutEffect(() => {
    fx.mode.value = fxMode;
    const move = pendingMoveRef.current;
    if (!move || move.index !== index) return; // nothing pending, or not this commit
    pendingMoveRef.current = null;
    uiIndex.value = index;
    if (move.kind === 'rewind') {
      // The rewound card is mounted now: bring it back in from the left.
      translateY.value = 0;
      translateX.value = -OFFSCREEN_X;
      translateX.value = withSpring(0, REWIND_SPRING);
    }
    phase.value = DECK_IDLE;
  }, [index, fxMode, fx, uiIndex, phase, translateX, translateY]);

  useImperativeHandle(
    ref,
    () => ({
      swipeLeft: () => {
        if (indexRef.current < items.length) scheduleOnUI(flingOff, 'left');
      },
      swipeRight: () => {
        if (indexRef.current < items.length) scheduleOnUI(flingOff, 'right');
      },
      rewind: () => {
        // Never mid-flight, and never while another move waits for React.
        if (pendingMoveRef.current || phase.value !== DECK_IDLE) return null;
        // Walk back past any ad slots to the previous venue card.
        let target = indexRef.current - 1;
        while (target >= 0 && items[target]?.kind === 'ad') target -= 1;
        if (target < 0) return null;
        // Freeze input until the rewound card is mounted, and disarm the
        // effects and stamps so nothing flashes on its way in.
        phase.value = DECK_LANDED;
        dragging.value = 0;
        scheduleOnUI(fx.settle);
        indexRef.current = target;
        pendingMoveRef.current = { kind: 'rewind', index: target };
        setIndex(target);
        return target;
      },
    }),
    [items, flingOff, fx, phase, dragging]
  );

  // Fired on the JS thread from the fling gesture; ref-based so the worklet
  // keeps one stable callback.
  const emitSwipeUpRef = useRef<() => void>(() => {});
  emitSwipeUpRef.current = () => {
    const item = items[indexRef.current];
    if (item?.kind === 'venue' && onSwipeUp) onSwipeUp(item.venue);
  };
  const emitSwipeUp = useCallback(() => emitSwipeUpRef.current(), []);

  // Gesture signals and media taps, ref-based like the swipe-up above. A signal
  // for a card that is no longer on top (a rewind got in first) is dropped.
  const emitGestureRef = useRef<(kind: GestureSignal['kind'], at: number, value: number) => void>(
    () => {}
  );
  emitGestureRef.current = (kind, at, value) => {
    const item = items[at];
    if (item && at === indexRef.current) onGestureSignal?.({ kind, itemId: item.id, value });
  };
  const emitGesture = useCallback(
    (kind: GestureSignal['kind'], at: number, value: number) =>
      emitGestureRef.current(kind, at, value),
    []
  );
  const onMediaTapRef = useRef(onMediaTap);
  onMediaTapRef.current = onMediaTap;
  const mediaTap = useCallback((itemId: string) => onMediaTapRef.current?.(itemId), []);

  // Horizontal-intent only: activating on ±16px of X and failing after ±28px
  // of Y leaves vertical movement free for the swipe-up details fling and
  // plain taps free for the card's media cycling. While the deck is not IDLE,
  // a drag either catches the departing card (the touch went down on it) or
  // is held until the deck is IDLE and then takes the new top card.
  const gesture = useMemo(() => {
    const pan = Gesture.Pan()
      .activeOffsetX([-DRAG_START, DRAG_START])
      .failOffsetY([-28, 28])
      .onBegin((event) => {
        // Only a touch on the departing card itself may catch it (its span
        // across the deck, ignoring the tilt), so a fast swiper's next drag on
        // the card underneath is never taken for a catch.
        const left = translateX.value;
        touchOnFlyingCard.value =
          phase.value === DECK_FLYING && event.x >= left && event.x <= left + deckWidth.value
            ? 1
            : 0;
        if (phase.value === DECK_IDLE) fx.touchDown();
      })
      .onStart((event) => {
        if (phase.value === DECK_FLYING && touchOnFlyingCard.value === 1) {
          // Caught mid-flight: the card stops where it is and follows the
          // finger from there. The cancelled fly-off then finds IDLE and stops.
          cancelAnimation(translateX);
          cancelAnimation(translateY);
          phase.value = DECK_IDLE;
          fx.catchCard();
          grabX.value = translateX.value - event.translationX;
          grabY.value = translateY.value - event.translationY;
        } else if (phase.value !== DECK_IDLE) {
          dragging.value = 2; // held: onChange hands it the new top card at IDLE
          return;
        } else {
          grabX.value = 0;
          grabY.value = 0;
        }
        // A caught card starts past the threshold, so springing it back is a catch.
        peakX.value = Math.abs(translateX.value);
        dragging.value = 1;
        fx.dragStart();
      })
      .onChange((event) => {
        if (dragging.value === 2 && phase.value === DECK_IDLE) {
          // The deck is ready: the held drag takes the new top card from here.
          grabX.value = translateX.value - event.translationX;
          grabY.value = translateY.value - event.translationY;
          peakX.value = Math.abs(translateX.value);
          dragging.value = 1;
          fx.dragStart();
        }
        if (dragging.value !== 1) return;
        translateX.value = event.translationX + grabX.value;
        translateY.value = event.translationY + grabY.value;
        peakX.value = Math.max(peakX.value, Math.abs(translateX.value));
      })
      .onEnd((event) => {
        if (dragging.value !== 1) return;
        dragging.value = 0;
        // Where the card is: after a catch or a held start that is not the
        // finger's own translation.
        const x = translateX.value;
        const v = event.velocityX;
        // A hard flick against the drag direction cancels instead of committing.
        const opposing = Math.abs(v) > FLING_VELOCITY && Math.sign(v) !== Math.sign(x);
        const past =
          !opposing && (Math.abs(x) > SWIPE_THRESHOLD || Math.abs(v) > FLING_VELOCITY);
        if (past) {
          flingOff(x >= 0 ? 'right' : 'left');
        } else {
          const spring = opposing ? SPRING_BACK_CLAMPED : SPRING_BACK;
          translateX.value = withSpring(0, spring);
          translateY.value = withSpring(0, spring);
          const peak = peakX.value;
          if (peak > SWIPE_THRESHOLD) {
            scheduleOnRN(emitGesture, 'catch', uiIndex.value, Math.abs(v));
          } else if (peak >= HESITATION_PX) {
            scheduleOnRN(emitGesture, 'hesitation', uiIndex.value, peak);
          }
        }
      })
      .onFinalize(() => {
        dragging.value = 0;
      });

    const flingUp = Gesture.Fling()
      .direction(Directions.UP)
      .enabled(topIsVenue) // no swipe-up interaction over ad cards
      .onStart(() => {
        if (phase.value === DECK_IDLE) scheduleOnRN(emitSwipeUp);
      });

    return Gesture.Race(flingUp, pan);
  }, [
    topIsVenue,
    phase,
    dragging,
    grabX,
    grabY,
    peakX,
    uiIndex,
    touchOnFlyingCard,
    deckWidth,
    translateX,
    translateY,
    fx,
    flingOff,
    emitSwipeUp,
    emitGesture,
  ]);

  const onDeckLayout = useCallback(
    (event: LayoutChangeEvent) => {
      deckWidth.value = event.nativeEvent.layout.width;
    },
    [deckWidth]
  );

  if (!topItem) return null;

  return (
    <GestureDetector gesture={gesture}>
      <View style={StyleSheet.absoluteFill} collapsable={false} onLayout={onDeckLayout}>
        {nextItem && (
          <DeckCardSlot
            key={nextItem.id}
            item={nextItem}
            cardIndex={index + 1}
            isTop={false}
            showStamps={false}
            uiIndex={uiIndex}
            translateX={translateX}
            translateY={translateY}
            armed={fx.armed}
            onMediaTap={mediaTap}
          />
        )}
        {fxMode === FX_ON && (
          <NopeBetween
            key="fx-nope-between"
            fx={fx}
            translateX={translateX}
            travel={OFFSCREEN_X}
          />
        )}
        <DeckCardSlot
          key={topItem.id}
          item={topItem}
          cardIndex={index}
          isTop
          showStamps={topIsVenue && fxMode !== FX_ON}
          uiIndex={uiIndex}
          translateX={translateX}
          translateY={translateY}
          armed={fx.armed}
          onMediaTap={mediaTap}
        />
        {fxMode !== FX_OFF && <NopeAbove key="fx-nope-above" fx={fx} />}
        {fxMode !== FX_OFF && <YeahEffect key="fx-yeah" fx={fx} />}
      </View>
    </GestureDetector>
  );
});

interface DeckCardSlotProps {
  item: DeckItem;
  /** The item's index in `items`. It does not change when the card is promoted. */
  cardIndex: number;
  isTop: boolean;
  /** LIKE / NOPE stamps, used when the effects are hidden or held back for an ad. */
  showStamps: boolean;
  uiIndex: SharedValue<number>;
  translateX: SharedValue<number>;
  translateY: SharedValue<number>;
  armed: SharedValue<number>;
  onMediaTap: (itemId: string) => void;
}

/**
 * One card. Its look follows its place relative to the UI thread's top card
 * (`cardIndex - uiIndex`): 0 = top card (follows the finger), 1 = next card
 * (grows into place as the top card departs), anything else = hidden. That is
 * how a landed card disappears in the same frame the next card is promoted.
 */
const DeckCardSlot = memo(function DeckCardSlot({
  item,
  cardIndex,
  isTop,
  showStamps,
  uiIndex,
  translateX,
  translateY,
  armed,
  onMediaTap,
}: DeckCardSlotProps) {
  const cardStyle = useAnimatedStyle(() => {
    const role = cardIndex - uiIndex.value;
    let opacity = 1;
    let x = 0;
    let y = 0;
    let rotate = 0;
    let scale = 1;
    if (role === 0) {
      x = translateX.value;
      y = translateY.value;
      rotate = interpolate(x, [-SCREEN_WIDTH, 0, SCREEN_WIDTH], [-12, 0, 12]);
    } else if (role === 1) {
      const progress = interpolate(
        Math.abs(translateX.value),
        [0, SWIPE_THRESHOLD],
        [0, 1],
        Extrapolation.CLAMP
      );
      y = interpolate(progress, [0, 1], [14, 0]);
      scale = interpolate(progress, [0, 1], [0.94, 1]);
    } else {
      // Already swiped (only between a landing and React's commit). Also moved
      // off the deck: until that commit it still takes touches (Android hit
      // testing ignores opacity), and a tap must never reach a hidden card or ad.
      opacity = 0;
      x = 2 * OFFSCREEN_X;
    }
    return {
      opacity,
      transform: [{ translateX: x }, { translateY: y }, { rotate: `${rotate}deg` }, { scale }],
    };
  });

  return (
    <Animated.View style={[styles.cardWrap, cardStyle]} pointerEvents={isTop ? 'auto' : 'none'}>
      {/* Its own native view, so the glow border's Android elevation stays
          inside it and can never bury the stamps drawn after it. */}
      <View style={StyleSheet.absoluteFill} collapsable={false}>
        <DeckCard item={item} onMediaTap={onMediaTap} />
      </View>
      {/* Stamps are venue-only: nothing may overlay a native ad. */}
      {showStamps && item.kind === 'venue' && (
        <DeckStamps cardIndex={cardIndex} uiIndex={uiIndex} translateX={translateX} armed={armed} />
      )}
    </Animated.View>
  );
});

interface DeckStampsProps {
  cardIndex: number;
  uiIndex: SharedValue<number>;
  translateX: SharedValue<number>;
  armed: SharedValue<number>;
}

/**
 * LIKE / NOPE stamps on a venue card. Photo chrome: the dark-palette colours
 * in both themes, each stamp on its own dark backing. They show only while a
 * real drag or swipe owns the card (`armed`), so a rewound card sliding in
 * from the left never flashes NOPE. Decorative: no touches, hidden from
 * screen readers.
 */
const DeckStamps = memo(function DeckStamps({
  cardIndex,
  uiIndex,
  translateX,
  armed,
}: DeckStampsProps) {
  const likeStampStyle = useAnimatedStyle(() => ({
    opacity:
      cardIndex === uiIndex.value && armed.value === 1
        ? interpolate(translateX.value, [DRAG_START, SWIPE_THRESHOLD], [0, 1], Extrapolation.CLAMP)
        : 0,
  }));

  const nopeStampStyle = useAnimatedStyle(() => ({
    opacity:
      cardIndex === uiIndex.value && armed.value === 1
        ? interpolate(
            translateX.value,
            [-SWIPE_THRESHOLD, -DRAG_START],
            [1, 0],
            Extrapolation.CLAMP
          )
        : 0,
  }));

  return (
    <>
      <Animated.View
        style={[styles.stamp, styles.stampLike, likeStampStyle]}
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <Text style={[styles.stampText, styles.stampTextLike]}>LIKE</Text>
      </Animated.View>
      <Animated.View
        style={[styles.stamp, styles.stampNope, nopeStampStyle]}
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <Text style={[styles.stampText, styles.stampTextNope]}>NOPE</Text>
      </Animated.View>
    </>
  );
});

const DeckCard = memo(function DeckCard({
  item,
  onMediaTap,
}: {
  item: DeckItem;
  onMediaTap: (itemId: string) => void;
}) {
  // Reason chips are venue-only: an ad card never gets one.
  return item.kind === 'venue' ? (
    <VenueCard venue={item.venue} chip={item.chip} onMediaTap={() => onMediaTap(item.id)} />
  ) : (
    <NativeAdCard />
  );
});

export default SwipeDeck;

const styles = StyleSheet.create({
  cardWrap: {
    ...StyleSheet.absoluteFillObject,
  },
  stamp: {
    position: 'absolute',
    top: 28,
    borderWidth: 4,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 4,
    // An ink backing so the stamp reads on any photo, even pure white, and on
    // a venue card with no photo: 3.96:1 at worst (a 55% backing gave NOPE only
    // 1.57:1 over white). scripts/check-contrast.js checks these pairs.
    backgroundColor: inkScrim(0.8),
  },
  stampLike: {
    left: 24,
    borderColor: darkColors.like,
    transform: [{ rotate: '-12deg' }],
  },
  stampNope: {
    right: 24,
    borderColor: darkColors.nope,
    transform: [{ rotate: '12deg' }],
  },
  stampText: {
    fontSize: 34,
    fontWeight: '800',
    letterSpacing: 2,
  },
  stampTextLike: {
    color: darkColors.like,
  },
  stampTextNope: {
    color: darkColors.nope,
  },
});
