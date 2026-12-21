import { useMemo, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { interpolate, useAnimatedStyle, useReducedMotion, useSharedValue, withSpring } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { haptic } from "../../lib/haptics";
import { SPRING } from "../../theme/motion";
import { Icon, type IconName } from "../Icon";
import { project, rubberband } from "./physics";

/** How wide each action is once the row is fully open. */
const ACTION_W = 76;

export interface SwipeAction {
  key: string;
  label: string;
  icon: IconName;
  /** Glyph and label colour. */
  color: string;
  background: string;
  onPress: () => void;
}

/**
 * A row that slides left to show actions behind it (TR-07). The actions stretch in with the
 * drag, so their width always matches the gap the row leaves; let go past halfway (or with a
 * flick) and it snaps open, otherwise it slides home. Tapping the open row closes it; tapping an
 * action closes it and runs the action. It is a shortcut: the row keeps its own buttons, so
 * screen readers (and anyone who never swipes) lose nothing, and the hidden copies are skipped.
 * With Reduce Motion on, the row still follows the finger but snaps without a spring.
 */
export function SwipeRow({
  actions,
  radius,
  testID,
  children,
}: {
  actions: SwipeAction[];
  /** The row's corner radius, so the actions behind it are clipped to the same shape. */
  radius: number;
  /** Also the gesture's test id. */
  testID?: string;
  children: ReactNode;
}) {
  const reduced = useReducedMotion();
  const x = useSharedValue(0);
  const start = useSharedValue(0);
  const [open, setOpen] = useState(false);
  const full = ACTION_W * actions.length;

  const pan = useMemo(() => {
    const g = Gesture.Pan()
      .activeOffsetX([-12, 12])
      .failOffsetY([-10, 10])
      .onStart(() => {
        start.set(x.get());
      })
      .onUpdate((e) => {
        const next = start.get() + e.translationX;
        // Past either end the row resists instead of stopping dead.
        x.set(next > 0 ? rubberband(next, full) : next < -full ? -full + rubberband(next + full, full) : next);
      })
      .onEnd((e) => {
        const to = x.get() + project(e.velocityX) < -full / 2 ? -full : 0;
        x.set(reduced ? to : withSpring(to, { ...SPRING.sheet, velocity: e.velocityX }));
        scheduleOnRN(setOpen, to !== 0);
        if (to !== 0) scheduleOnRN(haptic.selection);
      });
    return testID ? g.withTestId(testID) : g;
  }, [full, reduced, start, testID, x]);

  function close() {
    x.set(reduced ? 0 : withSpring(0, SPRING.sheet));
    setOpen(false);
  }

  const rowStyle = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }));
  const trayStyle = useAnimatedStyle(() => ({ width: Math.max(-x.get(), 0) }));
  const faceStyle = useAnimatedStyle(() => {
    const p = Math.min(Math.max(-x.get() / full, 0), 1);
    return { opacity: interpolate(p, [0.25, 0.8], [0, 1], "clamp"), transform: [{ scale: interpolate(p, [0.25, 1], [0.7, 1], "clamp") }] };
  });

  return (
    <View style={{ borderRadius: radius, overflow: "hidden" }}>
      <Animated.View
        style={[styles.tray, { pointerEvents: open ? "auto" : "none" }, trayStyle]}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {actions.map((a) => (
          <Pressable
            key={a.key}
            testID={testID ? `${testID}-${a.key}` : undefined}
            onPress={() => {
              close();
              a.onPress();
            }}
            style={[styles.action, { backgroundColor: a.background }]}
          >
            <Animated.View style={[styles.face, faceStyle]}>
              <Icon name={a.icon} size={22} color={a.color} />
              <Text numberOfLines={1} className="mt-1 font-sans-semibold text-caption" style={{ color: a.color }}>
                {a.label}
              </Text>
            </Animated.View>
          </Pressable>
        ))}
      </Animated.View>
      <GestureDetector gesture={pan}>
        <Animated.View style={rowStyle}>
          {children}
          {/* While open, a tap on the row closes it instead of opening the reel. */}
          {open ? <Pressable accessible={false} onPress={close} style={StyleSheet.absoluteFill} /> : null}
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  tray: { position: "absolute", top: 0, right: 0, bottom: 0, flexDirection: "row" },
  action: { flex: 1, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  face: { alignItems: "center", minWidth: ACTION_W - 12 },
});
