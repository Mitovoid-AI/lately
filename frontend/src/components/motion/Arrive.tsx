import { useEffect, useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import { SPRING } from "../../theme/motion";
import { useTheme } from "../../theme/ThemeProvider";

/** How long the marigold ring stays on a card that just arrived. */
const GLOW_MS = 1400;
/** How long a list keeps treating an arrival as new (a remount inside this window replays it). */
const FRESH_MS = 2000;

/**
 * The ids that were added to the top of a list since it first loaded (a save that came in from a
 * share, a DM or another device while the person was looking). The first load marks nothing, and
 * older pages loaded at the bottom don't count. Each batch stays "new" for two seconds.
 */
export function useArrivals(ids: readonly string[], ready: boolean): ReadonlySet<string> {
  const [known, setKnown] = useState<ReadonlySet<string> | null>(null);
  const [fresh, setFresh] = useState<ReadonlySet<string>>(() => new Set());
  const key = ids.join(",");
  const [seen, setSeen] = useState(key);
  if (ready && known === null) {
    setKnown(new Set(ids));
    setSeen(key);
  } else if (known && key !== seen) {
    setSeen(key);
    const firstKnown = ids.findIndex((id) => known.has(id));
    const added = firstKnown > 0 ? ids.slice(0, firstKnown) : [];
    setKnown(new Set([...known, ...ids]));
    if (added.length) setFresh(new Set(added));
  }
  useEffect(() => {
    if (fresh.size === 0) return;
    const t = setTimeout(() => setFresh(new Set()), FRESH_MS);
    return () => clearTimeout(t);
  }, [fresh]);
  return fresh;
}

/**
 * A card that just arrived (UX-16): it drops into its place from a little above, settling on a
 * spring, with a marigold ring that fades out, so a change at the top of a long grid isn't
 * missed. Only on mount; with Reduce Motion on it is simply there.
 */
export function Arrive({ active, radius = 12, children }: { active: boolean; radius?: number; children: ReactNode }) {
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  const [animate] = useState(active && !reduced);
  const t = useSharedValue(animate ? 0 : 1);
  const glow = useSharedValue(animate ? 1 : 0);

  useEffect(() => {
    if (!animate) return;
    t.set(withSpring(1, SPRING.release));
    glow.set(withDelay(GLOW_MS - 600, withTiming(0, { duration: 600 })));
  }, [animate, t, glow]);

  const slide = useAnimatedStyle(() => ({
    opacity: t.get(),
    transform: [{ translateY: -24 * (1 - t.get()) }, { scale: 0.94 + 0.06 * t.get() }],
  }));
  const ring = useAnimatedStyle(() => ({ opacity: glow.get() }));

  return (
    <Animated.View style={slide}>
      {children}
      {animate ? (
        <Animated.View style={[StyleSheet.absoluteFill, styles.ring, { borderRadius: radius, borderColor: colors.accent }, ring]}>
          <View />
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  ring: { borderWidth: 2, pointerEvents: "none" },
});
