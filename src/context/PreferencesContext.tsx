import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react';
import { AccessibilityInfo } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useReducedMotion } from 'react-native-reanimated';

/**
 * Device-local display preferences (like ThemeContext). Deliberately outside
 * AuthProvider: they belong to the phone, survive sign-out, and apply to the
 * auth, onboarding and tutorial screens too.
 *
 * "Hide swipe animations" follows the OS Reduce Motion setting until the user
 * picks something different. Only a choice that differs from the OS is
 * stored; flipping back to match the OS removes the key, so the setting
 * follows the device again with no separate reset.
 */
const HIDE_SWIPE_ANIMATIONS_KEY = 'barhop.hideSwipeAnimations';

interface PreferencesContextValue {
  /** Effective value: the NOPE / YEAH swipe effects are off when true. */
  hideSwipeAnimations: boolean;
  /** The stored override, or null while following the OS setting. */
  hideSwipeAnimationsChoice: boolean | null;
  /** OS Reduce Motion ("Remove animations" on Android), kept live. */
  systemReduceMotion: boolean;
  setHideSwipeAnimations: (hide: boolean) => void;
}

const PreferencesContext = createContext<PreferencesContextValue>({
  hideSwipeAnimations: false,
  hideSwipeAnimationsChoice: null,
  systemReduceMotion: false,
  setHideSwipeAnimations: () => {},
});

export function PreferencesProvider({ children }: PropsWithChildren) {
  // Reanimated reads the OS setting synchronously at launch, so the first
  // render already has the right default; the listener below keeps it live.
  const launchReduceMotion = useReducedMotion();
  const [systemReduceMotion, setSystemReduceMotion] = useState(launchReduceMotion);
  const [choice, setChoice] = useState<boolean | null>(null);
  // A tap this session wins over a slow AsyncStorage read.
  const touched = useRef(false);

  useEffect(() => {
    AsyncStorage.getItem(HIDE_SWIPE_ANIMATIONS_KEY)
      .then((stored) => {
        if (touched.current) return;
        if (stored === 'true' || stored === 'false') setChoice(stored === 'true');
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (alive) setSystemReduceMotion(enabled);
      })
      .catch(() => {});
    const subscription = AccessibilityInfo.addEventListener(
      'reduceMotionChanged',
      setSystemReduceMotion
    );
    return () => {
      alive = false;
      subscription.remove();
    };
  }, []);

  const setHideSwipeAnimations = useCallback(
    (hide: boolean) => {
      touched.current = true;
      const next = hide === systemReduceMotion ? null : hide;
      setChoice(next);
      (next === null
        ? AsyncStorage.removeItem(HIDE_SWIPE_ANIMATIONS_KEY)
        : AsyncStorage.setItem(HIDE_SWIPE_ANIMATIONS_KEY, String(next))
      ).catch(() => {});
    },
    [systemReduceMotion]
  );

  const value = useMemo<PreferencesContextValue>(
    () => ({
      hideSwipeAnimations: choice ?? systemReduceMotion,
      hideSwipeAnimationsChoice: choice,
      systemReduceMotion,
      setHideSwipeAnimations,
    }),
    [choice, systemReduceMotion, setHideSwipeAnimations]
  );

  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

export function usePreferences(): PreferencesContextValue {
  return useContext(PreferencesContext);
}
