import { useCallback } from "react";
import {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import { haptic } from "../../lib/haptics";
import { EASE_OUT, SPRING } from "../../theme/motion";

/**
 * A one-shot "landed" bump: dip, then spring past 1 and settle. For success moments only. With
 * Reduce Motion on it does not move at all: the toast and the haptic say it landed.
 */
export function usePop() {
  const reduced = useReducedMotion();
  const scale = useSharedValue(1);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }));
  const pop = useCallback(
    (delay = 0) => {
      if (reduced) return;
      scale.set(
        withDelay(delay, withSequence(withTiming(0.72, { duration: 90, easing: EASE_OUT }), withSpring(1, SPRING.pop))),
      );
    },
    [scale, reduced],
  );
  return { style, pop };
}

/**
 * A short horizontal shake with an error haptic: "that didn't work". With Reduce Motion on, only
 * the haptic. Pass `withHaptic: false` where the failure already buzzed.
 */
export function useShake() {
  const reduced = useReducedMotion();
  const x = useSharedValue(0);
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }));
  const shake = useCallback((withHaptic = true) => {
    if (withHaptic) haptic.error();
    if (reduced) return;
    x.set(
      withSequence(
        withTiming(-8, { duration: 45, easing: EASE_OUT }),
        withTiming(8, { duration: 70, easing: EASE_OUT }),
        withTiming(-5, { duration: 60, easing: EASE_OUT }),
        withTiming(4, { duration: 55, easing: EASE_OUT }),
        withSpring(0, SPRING.settle),
      ),
    );
  }, [x, reduced]);
  return { style, shake };
}

/**
 * Squash and stretch for something sliding to a new spot (UX-08): it stretches along its path,
 * more the farther it goes (up to `max`, as extra scale), and the spring back lands with a hint
 * of squash. Read `amount` in the style as scaleX = 1 + amount. Still under Reduce Motion.
 */
export function useStretch(max: number) {
  const reduced = useReducedMotion();
  const amount = useSharedValue(0);
  const stretch = useCallback(
    (distance: number, size: number, duration: number) => {
      if (reduced || distance === 0) return;
      const peak = Math.min((Math.abs(distance) / size) * 0.35, max);
      amount.set(
        withSequence(withTiming(peak, { duration: duration * 0.45, easing: EASE_OUT }), withSpring(0, SPRING.release)),
      );
    },
    [reduced, max, amount],
  );
  return { amount, stretch };
}
