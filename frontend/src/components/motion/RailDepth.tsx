import type { ReactNode } from "react";
import type { LayoutChangeEvent } from "react-native";
import Animated, {
  interpolate,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  type SharedValue,
} from "react-native-reanimated";

/** Smallest scale and opacity a tile reaches, one full step or more from the middle. */
const MIN_SCALE = 0.92;
const MIN_OPACITY = 0.7;

export interface RailScroll {
  scrollX: SharedValue<number>;
  viewW: SharedValue<number>;
  onScroll: ReturnType<typeof useAnimatedScrollHandler>;
  onLayout: (e: LayoutChangeEvent) => void;
}

/** The scroll position and width of a horizontal rail, for DepthItem (TR-09). */
export function useRailScroll(): RailScroll {
  const scrollX = useSharedValue(0);
  const viewW = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler({ onScroll: (e) => scrollX.set(e.contentOffset.x) });
  return { scrollX, viewW, onScroll, onLayout: (e) => viewW.set(e.nativeEvent.layout.width) };
}

/**
 * A rail tile that sits a touch smaller and dimmer the further it is from the middle of the
 * rail, so the one in the middle reads as "this one" and the cut-off ones as "more". Driven by
 * the scroll on the UI thread. Blur is left out: Android only blurs from 12 up. With Reduce
 * Motion on, every tile stays full size.
 */
export function DepthItem({
  index,
  width,
  gap,
  pad,
  rail,
  children,
}: {
  index: number;
  width: number;
  gap: number;
  /** The rail's side padding before the first tile. */
  pad: number;
  rail: RailScroll;
  children: ReactNode;
}) {
  const reduced = useReducedMotion();
  const { scrollX, viewW } = rail;
  const style = useAnimatedStyle(() => {
    if (reduced || viewW.get() === 0) return { opacity: 1, transform: [{ scale: 1 }] };
    const center = pad + index * (width + gap) + width / 2 - scrollX.get();
    const t = Math.min(Math.abs(center - viewW.get() / 2) / (width + gap), 1);
    return {
      opacity: interpolate(t, [0, 1], [1, MIN_OPACITY]),
      transform: [{ scale: interpolate(t, [0, 1], [1, MIN_SCALE]) }],
    };
  });
  return <Animated.View style={[{ width }, style]}>{children}</Animated.View>;
}
