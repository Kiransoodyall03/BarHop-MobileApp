import React, { useEffect, useMemo } from 'react';
import { StyleSheet, Text } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import { useTheme } from '../../theme/ThemeContext';
import { STAGE_H, STAGE_W, type Point } from '../layout';
import { PARK_DELAY_MS } from '../motion';

const AnimatedPath = Animated.createAnimatedComponent(Path);

const STROKE = 3;
const HEAD_LENGTH = 11;
const HEAD_SPREAD = 0.52; // radians either side of the shaft
const NUDGE_PX = 4;

export interface Callout {
  /** Caps label; use \n for a second line. */
  label: string;
  /** Top-left of the label tag in stage coordinates (top-right when anchored right). */
  at: Point;
  anchor?: 'left' | 'right';
  /** Arrow start, control point and tip, in stage coordinates. */
  from: Point;
  via: Point;
  to: Point;
  tone: 'primary' | 'accent';
}

interface Geometry {
  shaft: string;
  head: string;
  length: number;
  /** Unit vector the arrow is travelling in when it reaches its tip. */
  ux: number;
  uy: number;
}

function buildGeometry(from: Point, via: Point, to: Point): Geometry {
  const [x0, y0] = from;
  const [cx, cy] = via;
  const [x2, y2] = to;

  // Arc length by sampling — the dash trick needs it to hide the whole stroke.
  let length = 0;
  let px = x0;
  let py = y0;
  for (let i = 1; i <= 28; i += 1) {
    const t = i / 28;
    const mt = 1 - t;
    const x = mt * mt * x0 + 2 * mt * t * cx + t * t * x2;
    const y = mt * mt * y0 + 2 * mt * t * cy + t * t * y2;
    length += Math.hypot(x - px, y - py);
    px = x;
    py = y;
  }

  const tx = x2 - cx;
  const ty = y2 - cy;
  const tangent = Math.hypot(tx, ty) || 1;
  const ux = tx / tangent;
  const uy = ty / tangent;
  const wing = (angle: number): string => {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const wx = x2 - HEAD_LENGTH * (ux * cos - uy * sin);
    const wy = y2 - HEAD_LENGTH * (ux * sin + uy * cos);
    return `${wx.toFixed(1)} ${wy.toFixed(1)}`;
  };

  return {
    shaft: `M${x0} ${y0} Q${cx} ${cy} ${x2} ${y2}`,
    head: `M${wing(HEAD_SPREAD)} L${x2} ${y2} L${wing(-HEAD_SPREAD)}`,
    length,
    ux,
    uy,
  };
}

interface CalloutArrowProps {
  callout: Callout;
  index: number;
  active: boolean;
}

/**
 * One label and the arrow it throws at its target. The arrow draws itself in
 * when the step becomes active, then the pair keeps nudging toward the target.
 */
function CalloutArrow({ callout, index, active }: CalloutArrowProps) {
  const { colors } = useTheme();
  const { from, via, to, tone, label, at, anchor = 'left' } = callout;
  const geometry = useMemo(() => buildGeometry(from, via, to), [from, via, to]);

  const progress = useSharedValue(0);
  const nudge = useSharedValue(0);

  useEffect(() => {
    cancelAnimation(progress);
    cancelAnimation(nudge);
    if (!active) {
      // Stay drawn while the page slides away; clear once it is off screen so
      // the arrows draw in fresh next time.
      const timer = setTimeout(() => {
        progress.value = 0;
        nudge.value = 0;
      }, PARK_DELAY_MS);
      return () => clearTimeout(timer);
    }
    progress.value = 0;
    nudge.value = 0;

    const delay = 350 + index * 380;
    progress.value = withDelay(
      delay,
      withTiming(1, { duration: 640, easing: Easing.out(Easing.cubic) })
    );
    nudge.value = withDelay(
      delay + 900,
      withRepeat(withTiming(1, { duration: 720, easing: Easing.inOut(Easing.quad) }), -1, true)
    );
    return () => {
      cancelAnimation(progress);
      cancelAnimation(nudge);
    };
  }, [active, index, nudge, progress]);

  const shaftProps = useAnimatedProps(() => {
    const drawn = Math.min(1, progress.value / 0.78);
    return {
      strokeDashoffset: geometry.length * (1 - drawn),
      // A fully-offset dash still leaves a round cap dot at the start.
      strokeOpacity: progress.value > 0.01 ? 1 : 0,
    };
  });

  const headProps = useAnimatedProps(() => ({
    strokeOpacity: Math.max(0, Math.min(1, (progress.value - 0.7) / 0.3)),
  }));

  const groupStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: geometry.ux * NUDGE_PX * nudge.value },
      { translateY: geometry.uy * NUDGE_PX * nudge.value },
    ],
  }));

  // Tags lean a couple of degrees, alternating, so they look placed by hand.
  const lean = index % 2 === 0 ? -2.5 : 2;
  const labelStyle = useAnimatedStyle(() => {
    const shown = Math.min(1, progress.value / 0.35);
    return {
      opacity: shown,
      transform: [{ rotate: `${lean}deg` }, { scale: 0.8 + 0.2 * shown }],
    };
  });

  const ink = tone === 'primary' ? colors.primaryText : colors.accent;
  const onInk = tone === 'primary' ? colors.onPrimary : colors.onAccent;
  const dash = [geometry.length, geometry.length];

  return (
    <Animated.View style={[StyleSheet.absoluteFill, groupStyle]} pointerEvents="none">
      <Svg width={STAGE_W} height={STAGE_H}>
        {/* Knockout stroke in the page colour keeps the arrow legible where it
            crosses the mini screen's content. */}
        <AnimatedPath
          d={geometry.shaft}
          animatedProps={shaftProps}
          stroke={colors.background}
          strokeWidth={STROKE + 4}
          strokeLinecap="round"
          strokeDasharray={dash}
          fill="none"
        />
        <AnimatedPath
          d={geometry.head}
          animatedProps={headProps}
          stroke={colors.background}
          strokeWidth={STROKE + 4}
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
        <AnimatedPath
          d={geometry.shaft}
          animatedProps={shaftProps}
          stroke={ink}
          strokeWidth={STROKE}
          strokeLinecap="round"
          strokeDasharray={dash}
          fill="none"
        />
        <AnimatedPath
          d={geometry.head}
          animatedProps={headProps}
          stroke={ink}
          strokeWidth={STROKE}
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
      </Svg>
      <Animated.View
        style={[
          styles.tag,
          { backgroundColor: ink, top: at[1] },
          anchor === 'right' ? { right: STAGE_W - at[0] } : { left: at[0] },
          labelStyle,
        ]}
      >
        <Text allowFontScaling={false} style={[styles.tagText, { color: onInk }]}>
          {label}
        </Text>
      </Animated.View>
    </Animated.View>
  );
}

interface CalloutsProps {
  callouts: readonly Callout[];
  active: boolean;
}

/** All of a step's labels and arrows, drawn over the stage. */
export default function Callouts({ callouts, active }: CalloutsProps) {
  return (
    <>
      {callouts.map((callout, index) => (
        <CalloutArrow key={callout.label} callout={callout} index={index} active={active} />
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  tag: {
    position: 'absolute',
    borderRadius: 5,
    paddingHorizontal: 7,
    paddingVertical: 5,
  },
  tagText: {
    fontSize: 11,
    lineHeight: 13,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
});
