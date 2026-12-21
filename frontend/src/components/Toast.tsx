import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, Text, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";

import { EASE_OUT, SPRING } from "../theme/motion";

interface ToastApi {
  /** Shows one message. Problems and long messages stay longer; pass `duration` (ms) to choose. */
  show(message: string, options?: { duration?: number }): void;
  /** A modal (sheet, dialog) calls this while it is open so the toast draws above it, once. */
  claimOverlay(): () => void;
}

const ToastContext = createContext<ToastApi>({ show: () => {}, claimOverlay: () => () => {} });
const ToastStateContext = createContext<{ id: number; message: string } | null>(null);

export function useToast() {
  return useContext(ToastContext);
}

// The toast rides one spring (UX-17): it rises into place and sinks away on it, so a new toast
// that comes while the last one is leaving catches it mid-way and turns it around instead of
// waiting for it to finish. With Reduce Motion on it simply appears and goes.

/**
 * Distance from the bottom edge (plus the inset): above the tab bar (64) and above the offline
 * banner that sits on it (about 48 with two lines), so the two never overlap.
 */
const TOAST_BOTTOM = 112;

/** A plain confirmation is gone in 2.5 s; a problem or a long line gets 4.5 s to be read. */
export const TOAST_MS = 2500;
export const TOAST_LONG_MS = 4500;
const PROBLEM = /n't\b|try again/i;
const LONG_LINE = 36;

export function toastDuration(message: string): number {
  return PROBLEM.test(message) || message.length > LONG_LINE ? TOAST_LONG_MS : TOAST_MS;
}

/**
 * One message at a time, above the tab bar, gone after 2.5 s (4.5 s for a problem). An ink slab
 * with canvas-coloured text (18.6:1 light, 15.9:1 espresso), so it inverts with the theme. It is
 * also spoken: role "alert" is not announced on Android, so `show` announces it itself.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ id: number; message: string } | null>(null);
  const [overlays, setOverlays] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seq = useRef(0);
  const show = useCallback((m: string, options?: { duration?: number }) => {
    if (timer.current) clearTimeout(timer.current);
    seq.current += 1;
    setToast({ id: seq.current, message: m });
    AccessibilityInfo.announceForAccessibility(m);
    timer.current = setTimeout(() => setToast(null), options?.duration ?? toastDuration(m));
  }, []);
  const claimOverlay = useCallback(() => {
    setOverlays((n) => n + 1);
    return () => setOverlays((n) => Math.max(0, n - 1));
  }, []);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const value = useMemo(() => ({ show, claimOverlay }), [show, claimOverlay]);

  return (
    <ToastContext.Provider value={value}>
      <ToastStateContext.Provider value={toast}>
        <View className="flex-1">
          {children}
          {/* While a sheet or dialog is open its own layer shows the toast; two would repeat it. */}
          {overlays === 0 ? <ToastBubble placement="bottom" /> : null}
        </View>
      </ToastStateContext.Provider>
    </ToastContext.Provider>
  );
}

/**
 * The toast, drawn inside a modal. A React Native Modal is its own window, above the provider's
 * toast, so a failure while a sheet or dialog is open would otherwise be invisible. It sits at
 * the top: the bottom of a sheet is where its buttons are.
 */
export function ToastLayer() {
  const { claimOverlay } = useToast();
  useEffect(() => claimOverlay(), [claimOverlay]);
  return <ToastBubble placement="top" />;
}

function ToastBubble({ placement }: { placement: "top" | "bottom" }) {
  const toast = useContext(ToastStateContext);
  const reduced = useReducedMotion();
  const p = useSharedValue(0);
  // The last message stays on the bubble while it leaves; the bubble unmounts once it is down.
  const [last, setLast] = useState(toast);
  const [up, setUp] = useState(!!toast);
  if (toast && toast !== last) setLast(toast);
  if (toast && !up) setUp(true);
  if (!toast && up && reduced) setUp(false);

  useEffect(() => {
    if (reduced) {
      p.set(toast ? 1 : 0);
      return;
    }
    if (toast) {
      // Already up with another message: a small dip says it changed. Otherwise rise.
      if (p.get() > 0.9) p.set(withSequence(withTiming(0.75, { duration: 90, easing: EASE_OUT }), withSpring(1, SPRING.release)));
      else p.set(withSpring(1, SPRING.release));
      return;
    }
    p.set(
      withSpring(0, SPRING.settle, (finished) => {
        // Interrupted by a new toast: it is rising again, so it stays.
        if (finished) scheduleOnRN(setUp, false);
      }),
    );
  }, [toast, reduced, p]);

  return up && last ? <ToastView toast={last} placement={placement} p={p} reduced={reduced} /> : null;
}

// Split from ToastBubble so the safe-area hook only runs while a toast is up.
function ToastView({
  toast,
  placement,
  p,
  reduced,
}: {
  toast: { id: number; message: string };
  placement: "top" | "bottom";
  p: SharedValue<number>;
  reduced: boolean;
}) {
  const insets = useSafeAreaInsets();
  const from = placement === "top" ? -16 : 16;
  const ride = useAnimatedStyle(() => ({
    opacity: Math.min(Math.max(p.get(), 0), 1),
    transform: reduced ? [] : [{ translateY: from * (1 - p.get()) }, { scale: 0.96 + 0.04 * p.get() }],
  }));
  return (
    <Animated.View
      style={[
        {
          pointerEvents: "none",
          position: "absolute",
          left: 16,
          right: 16,
          alignItems: "center",
          ...(placement === "top" ? { top: insets.top + 12 } : { bottom: insets.bottom + TOAST_BOTTOM }),
        },
        ride,
      ]}
    >
      <View accessibilityRole="alert" className="max-w-[420px] rounded-ctl bg-ink px-4 py-3">
        <Text className="text-center font-sans-medium text-meta text-canvas">{toast.message}</Text>
      </View>
    </Animated.View>
  );
}
