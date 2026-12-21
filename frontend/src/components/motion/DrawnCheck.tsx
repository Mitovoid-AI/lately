import { useEffect } from "react";
import { View } from "react-native";
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedProps,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated";
import Svg, { Circle, G, Path } from "react-native-svg";

import { EASE_IN_OUT, EASE_OUT } from "../../theme/motion";

const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const AnimatedPath = Animated.createAnimatedComponent(Path);

// Drawn on a 24-unit grid and scaled to `size`.
const R = 10.5;
const RING = 2 * Math.PI * R;
const TICK = "M7.4 12.4 L10.6 15.5 L16.7 9.1";
const TICK_LEN = Math.hypot(3.2, 3.1) + Math.hypot(6.1, 6.4);

/** The circle closes in this long, then the tick draws (TR-08). */
export const RING_MS = 380;
export const TICK_MS = 240;

/**
 * A check that draws itself: the circle closes from the top, clockwise, then the tick strokes in
 * (TR-08). With `fill`, the disc fills in as the circle closes, so it ends as a filled check.
 * With Reduce Motion on it is drawn already. Only for the eye: the words beside it say what
 * happened.
 */
export function DrawnCheck({
  size,
  color,
  tickColor = color,
  fill,
  stroke = 2,
}: {
  size: number;
  /** The circle's stroke. */
  color: string;
  tickColor?: string;
  /** The disc inside the circle, if it has one. */
  fill?: string;
  /** Stroke width on the 24-unit grid. */
  stroke?: number;
}) {
  const reduced = useReducedMotion();
  const ring = useSharedValue(reduced ? 1 : 0);
  const tick = useSharedValue(reduced ? 1 : 0);

  useEffect(() => {
    if (reduced) return;
    ring.set(withTiming(1, { duration: RING_MS, easing: EASE_IN_OUT }));
    tick.set(withDelay(RING_MS - 60, withTiming(1, { duration: TICK_MS, easing: EASE_OUT })));
  }, [reduced, ring, tick]);

  // A round cap would leave a dot where nothing is drawn yet: hidden until the line starts.
  const ringProps = useAnimatedProps(() => ({ strokeDashoffset: RING * (1 - ring.get()), strokeOpacity: ring.get() > 0.01 ? 1 : 0 }));
  const discProps = useAnimatedProps(() => ({ fillOpacity: interpolate(ring.get(), [0.6, 1], [0, 1], Extrapolation.CLAMP) }));
  const tickProps = useAnimatedProps(() => ({ strokeDashoffset: TICK_LEN * (1 - tick.get()), strokeOpacity: tick.get() > 0.01 ? 1 : 0 }));

  return (
    <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden style={{ width: size, height: size }}>
      <Svg width={size} height={size} viewBox="0 0 24 24">
        {fill ? <AnimatedCircle cx={12} cy={12} r={R + stroke / 2} fill={fill} animatedProps={discProps} /> : null}
        {/* Turned a quarter back, so the circle starts closing from the top. */}
        <G transform="rotate(-90 12 12)">
          <AnimatedCircle
            cx={12}
            cy={12}
            r={R}
            fill="none"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={`${RING} ${RING}`}
            animatedProps={ringProps}
          />
        </G>
        <AnimatedPath
          d={TICK}
          fill="none"
          stroke={tickColor}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray={`${TICK_LEN} ${TICK_LEN}`}
          animatedProps={tickProps}
        />
      </Svg>
    </View>
  );
}
