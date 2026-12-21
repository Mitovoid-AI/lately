import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { DURATION, EASE_OUT } from "../../theme/motion";

/**
 * Something being deleted folds away before it leaves the list (TR-10), so the gap closes
 * smoothly instead of the rows below jumping. "height": a row shrinks to nothing and fades;
 * "shrink": a tile or page fades and scales down in place (a grid reflows after it). `onGone`
 * fires once it has finished, which is when the caller takes it out of the data. With Reduce
 * Motion on it is gone at once.
 */
export function Collapse({
  leaving,
  onGone,
  mode = "height",
  style,
  children,
}: {
  leaving: boolean;
  onGone: () => void;
  mode?: "height" | "shrink";
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const reduced = useReducedMotion();
  const p = useSharedValue(1);
  const started = useSharedValue(0);
  const height = useSharedValue(0);
  const gone = useRef(onGone);
  useEffect(() => {
    gone.current = onGone;
  });

  useEffect(() => {
    if (!leaving) return;
    const done = () => gone.current();
    if (reduced) {
      done();
      return;
    }
    started.set(1);
    p.set(withTiming(0, { duration: DURATION.exit, easing: EASE_OUT }, (finished) => {
      if (finished) scheduleOnRN(done);
    }));
  }, [leaving, reduced, p, started]);

  const animated = useAnimatedStyle(() => {
    const v = p.get();
    if (mode === "shrink") return { opacity: v, transform: [{ scale: 0.85 + 0.15 * v }] };
    if (started.get() === 0) return { opacity: 1 };
    return { height: height.get() * v, opacity: v, transform: [{ scale: 0.96 + 0.04 * v }], overflow: "hidden" };
  });

  return (
    <Animated.View
      style={[style, animated]}
      onLayout={(e) => {
        if (!leaving) height.set(e.nativeEvent.layout.height);
      }}
    >
      {children}
    </Animated.View>
  );
}

/**
 * Which items are folding away right now. `leave(id)` starts the fold and resolves once it is
 * done (Collapse calls `gone(id)`); then the caller takes the item out of its data.
 */
export function useLeaving() {
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(() => new Set());
  const waiters = useRef(new Map<string, () => void>());

  const leave = useCallback((id: string) => {
    setLeaving((s) => new Set(s).add(id));
    return new Promise<void>((resolve) => {
      waiters.current.set(id, resolve);
    });
  }, []);

  const gone = useCallback((id: string) => {
    waiters.current.get(id)?.();
    waiters.current.delete(id);
    setLeaving((s) => {
      if (!s.has(id)) return s;
      const next = new Set(s);
      next.delete(id);
      return next;
    });
  }, []);

  return { leaving, leave, gone };
}
