import { useMemo } from 'react';
import {
  cancelAnimation,
  Easing,
  useAnimatedReaction,
  useDerivedValue,
  useSharedValue,
  withRepeat,
  withTiming,
  type DerivedValue,
  type SharedValue,
} from 'react-native-reanimated';
import { DRAG_START, LEFTOVER_FADE_MS, NOPE_MS, YEAH_MS } from './looks';

/** Animations hidden, or an ad is the top card: the deck unmounts every effect layer. */
export const FX_OFF = 0;
/** A venue is on top with an ad behind it: that card shows the stamps, never the effects. */
export const FX_GUARD = 1;
/** Effects on. */
export const FX_ON = 2;
/** Cartoon "boil": the flames step through this many poses per second. */
export const BOIL_STEPS = 12;
const FLICKER_LOOP_MS = 1000;

/**
 * One burst's state. Each effect has two slots: the CURRENT one follows the
 * top card's drag and burst, and the LEFTOVER one keeps playing the burst
 * after the card has landed and the next card is on top.
 */
export interface BurstSlot {
  /** 0 → 1 over a burst; 1 = idle. */
  t: SharedValue<number>;
  /** Drag progress (0..1) when the burst started, so it eases out of the drag pose. */
  seed: SharedValue<number>;
  /** Multiplier used to fade a leftover quickly; 1 = untouched. */
  kill: SharedValue<number>;
}

export interface SwipeFx {
  /** FX_OFF / FX_GUARD / FX_ON, written by the deck after each React commit. */
  mode: SharedValue<number>;
  /** 1 only while a real drag or burst owns the visuals (the deck's stamps use it too). */
  armed: SharedValue<number>;
  /** NOPE, current slot (drawn under the top card). */
  nope: BurstSlot;
  /** NOPE, leftover slot (drawn over the promoted card). */
  nopeLeft: BurstSlot;
  /** YEAH, current slot. */
  yeah: BurstSlot;
  /** YEAH, leftover slot. */
  yeahLeft: BurstSlot;
  /** Left drag progress 0..1 (DRAG_START → threshold); 0 unless mode is FX_ON and armed. */
  leftDrag: DerivedValue<number>;
  /** Right drag progress 0..1; 0 unless mode is FX_ON and armed. */
  rightDrag: DerivedValue<number>;
  /** Flame pose 0..BOIL_STEPS-1, stepping 12×/s only while flames are visible. */
  boil: DerivedValue<number>;
  /** Worklet: finger down on the deck (call only while the deck is idle). */
  touchDown: () => void;
  /** Worklet: the pan activated on the top card. */
  dragStart: () => void;
  /** Worklet: a fly-off was cancelled before landing. */
  catchCard: () => void;
  /**
   * Worklet: a swipe was committed (gesture or button); `sign` is +1 for right,
   * -1 for left. Call BEFORE starting the fly-off animation: under the OS
   * reduce-motion setting the fly-off can land synchronously.
   */
  startBurst: (sign: number) => void;
  /** Worklet: the card is off screen and the next card promoted; bursts continue as leftovers. */
  handOff: () => void;
  /** Worklet: a rewind started (disarms, cuts current bursts, fades leftovers). */
  settle: () => void;
  /** Worklet: fresh deck (everything idle). */
  reset: () => void;
}

function useBurstSlot(): BurstSlot {
  const t = useSharedValue(1);
  const seed = useSharedValue(0);
  const kill = useSharedValue(1);
  return useMemo(() => ({ t, seed, kill }), [t, seed, kill]);
}

/**
 * Shared state and worklets for the deck's NOPE / YEAH effects. Owned by
 * SwipeDeck, which drives it from its gesture and fly-off worklets and passes
 * the returned object to NopeBetween / NopeAbove / YeahEffect.
 *
 * Everything the worklets read that can change between renders lives in a
 * shared value; `threshold` is the deck's commit distance in px.
 */
export function useSwipeEffects(translateX: SharedValue<number>, threshold: number): SwipeFx {
  const mode = useSharedValue(FX_OFF);
  const armed = useSharedValue(0);
  const nope = useBurstSlot();
  const nopeLeft = useBurstSlot();
  const yeah = useBurstSlot();
  const yeahLeft = useBurstSlot();
  const flicker = useSharedValue(0);

  // Px between the dead zone and the commit threshold (guarded against a tiny threshold).
  const span = Math.max(1, threshold - DRAG_START);
  const leftDrag = useDerivedValue(() =>
    mode.value === FX_ON && armed.value === 1
      ? Math.min(1, Math.max(0, (-translateX.value - DRAG_START) / span))
      : 0
  );
  const rightDrag = useDerivedValue(() =>
    mode.value === FX_ON && armed.value === 1
      ? Math.min(1, Math.max(0, (translateX.value - DRAG_START) / span))
      : 0
  );

  // The flicker clock runs only while flames can be visible, so an idle deck
  // costs nothing. Under OS reduce motion the repeat lands at once and the
  // flames hold one pose.
  const yeahT = yeah.t;
  const yeahLeftT = yeahLeft.t;
  useAnimatedReaction(
    () => yeahT.value < 1 || yeahLeftT.value < 1 || rightDrag.value > 0,
    (burning, was) => {
      if (burning === was) return;
      if (burning) {
        flicker.value = 0;
        flicker.value = withRepeat(
          withTiming(1, { duration: FLICKER_LOOP_MS, easing: Easing.linear }),
          -1,
          false
        );
      } else {
        cancelAnimation(flicker);
      }
    }
  );
  // Assigned only when the pose changes: a derived value would notify on every
  // frame of the flicker clock, restyling each flame tongue every frame
  // instead of BOIL_STEPS times a second.
  const boil = useSharedValue(0);
  useAnimatedReaction(
    () => Math.floor(flicker.value * BOIL_STEPS) % BOIL_STEPS,
    (pose, previous) => {
      if (pose !== previous) boil.value = pose;
    }
  );

  return useMemo(() => {
    /** Stops a slot at once (idle, untouched). */
    const cut = (s: BurstSlot) => {
      'worklet';
      cancelAnimation(s.t);
      cancelAnimation(s.kill);
      s.t.value = 1;
      s.kill.value = 1;
    };
    /** Fades a playing slot out quickly, then cuts it. */
    const fade = (s: BurstSlot) => {
      'worklet';
      if (s.t.value >= 1 || s.kill.value < 1) return; // idle, or already fading
      s.kill.value = withTiming(0, { duration: LEFTOVER_FADE_MS }, (done) => {
        if (done) cut(s);
      });
    };
    /** Hard cut when an ad could be revealed next; otherwise a quick fade. */
    const clearLeftovers = (hard: boolean) => {
      'worklet';
      if (hard) {
        cut(nopeLeft);
        cut(yeahLeft);
      } else {
        fade(nopeLeft);
        fade(yeahLeft);
      }
    };
    const play = (s: BurstSlot, seed: number, ms: number) => {
      'worklet';
      cut(s);
      s.seed.value = seed;
      s.t.value = 0;
      s.t.value = withTiming(1, { duration: ms, easing: Easing.linear });
    };
    const passOn = (from: BurstSlot, to: BurstSlot, ms: number) => {
      'worklet';
      const t = from.t.value;
      const seed = from.seed.value;
      cut(from);
      if (t >= 1) return;
      cut(to);
      to.seed.value = seed;
      to.t.value = t; // same t and seed, so the hand-off has no visible seam
      to.t.value = withTiming(1, { duration: (1 - t) * ms, easing: Easing.linear });
    };

    return {
      mode,
      armed,
      nope,
      nopeLeft,
      yeah,
      yeahLeft,
      leftDrag,
      rightDrag,
      boil,
      touchDown: () => {
        'worklet';
        clearLeftovers(mode.value !== FX_ON);
      },
      dragStart: () => {
        'worklet';
        armed.value = 1;
        clearLeftovers(mode.value !== FX_ON);
      },
      catchCard: () => {
        'worklet';
        cut(nope);
        cut(yeah);
      },
      startBurst: (sign: number) => {
        'worklet';
        armed.value = 1; // the stamps (GUARD / hidden) also follow translateX during the flight
        clearLeftovers(mode.value !== FX_ON); // hard cut when an ad is about to be revealed
        if (mode.value !== FX_ON) return;
        if (sign > 0) {
          cut(nope);
          play(yeah, rightDrag.value, YEAH_MS);
        } else {
          cut(yeah);
          play(nope, leftDrag.value, NOPE_MS);
        }
      },
      handOff: () => {
        'worklet';
        armed.value = 0;
        passOn(nope, nopeLeft, NOPE_MS);
        passOn(yeah, yeahLeft, YEAH_MS);
      },
      settle: () => {
        'worklet';
        armed.value = 0;
        cut(nope);
        cut(yeah);
        clearLeftovers(false);
      },
      reset: () => {
        'worklet';
        armed.value = 0;
        cut(nope);
        cut(yeah);
        cut(nopeLeft);
        cut(yeahLeft);
      },
    };
  }, [mode, armed, nope, nopeLeft, yeah, yeahLeft, leftDrag, rightDrag, boil]);
}
