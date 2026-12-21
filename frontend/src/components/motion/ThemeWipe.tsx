import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Platform, StyleSheet, View } from "react-native";
import Animated, { useAnimatedProps, useReducedMotion, useSharedValue, withTiming } from "react-native-reanimated";
import Svg, { Circle, Defs, Image as SvgImage, Mask, Rect } from "react-native-svg";
import { captureRef, releaseCapture } from "react-native-view-shot";
import { scheduleOnRN } from "react-native-worklets";

import { EASE_IN_OUT } from "../../theme/motion";
import { useTheme, type Scheme } from "../../theme/ThemeProvider";

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

/** How long the hole takes to open over the whole screen. */
export const WIPE_MS = 520;
/** Longest wait for the snapshot to show, and for the new theme to arrive under it. */
export const WIPE_WAIT_MS = 600;

type Point = { x: number; y: number };
/**
 * Runs `change` (which switches the theme) behind a growing circle from `from` (TR-01). `to` is
 * the scheme it switches to, when known: the same as now means no wipe. Without one (System),
 * the wipe waits to see whether the scheme changes at all.
 */
type Wipe = (from: Point, change: () => void, to?: Scheme) => void;

/** Outside the provider (tests, the error screen), the change is just made. */
const WipeContext = createContext<Wipe>((_from, change) => change());
export const useThemeWipe = () => useContext(WipeContext);

/** `pick` numbers each theme pick: a wipe only switches if no newer pick came while it got ready. */
type Run = Point & { uri: string; w: number; h: number; from: Scheme; change: () => void; pick: number; phase: "showing" | "switched" };

const release = (uri: string) => {
  try {
    releaseCapture(uri);
  } catch {
    // The temp file goes with the app's cache anyway.
  }
};

/**
 * The theme change as a circle that opens from the tapped card (TR-01): a snapshot of the screen
 * in the old theme covers it, the theme switches underneath, and a hole grows in the snapshot
 * (an SVG mask with an animated circle) until the new theme shows everywhere. On the web, with
 * Reduce Motion on, or if the snapshot fails, the theme just changes.
 */
export function ThemeWipeProvider({ children }: { children: ReactNode }) {
  const { scheme } = useTheme();
  const reduced = useReducedMotion();
  const root = useRef<View>(null);
  const size = useRef({ w: 0, h: 0 });
  const busy = useRef(false);
  const latest = useRef(0);
  const [run, setRun] = useState<Run | null>(null);
  const radius = useSharedValue(0);

  const finish = useCallback((uri: string) => {
    setRun((cur) => (cur?.uri === uri ? null : cur));
    busy.current = false;
    release(uri);
  }, []);

  const wipe = useCallback<Wipe>(
    (from, change, to) => {
      // Picks apply in the order they were made: a newer one cancels a wipe that hasn't switched yet.
      const pick = ++latest.current;
      if (Platform.OS === "web" || reduced || busy.current || to === scheme || !size.current.w) {
        change();
        return;
      }
      busy.current = true;
      captureRef(root, { format: "jpg", quality: 0.9, result: "tmpfile" })
        .then((uri) => {
          if (pick !== latest.current) {
            busy.current = false;
            release(uri);
            return;
          }
          radius.set(0);
          setRun({ ...from, ...size.current, uri, from: scheme, change, pick, phase: "showing" });
        })
        .catch(() => {
          busy.current = false;
          if (pick === latest.current) change();
        });
    },
    [reduced, scheme, radius],
  );

  useEffect(() => {
    if (!run) return;
    if (run.phase === "showing") {
      // The snapshot never said it loaded: change without the wipe.
      const t = setTimeout(() => {
        if (run.pick === latest.current) run.change();
        finish(run.uri);
      }, WIPE_WAIT_MS);
      return () => clearTimeout(t);
    }
    if (scheme === run.from) {
      // No new theme yet. "System" that matched the phone never brings one: take the cover away.
      const t = setTimeout(() => finish(run.uri), WIPE_WAIT_MS);
      return () => clearTimeout(t);
    }
    // The new theme is in: give it a frame to paint under the snapshot, then open the hole to the farthest corner.
    const far = Math.hypot(Math.max(run.x, run.w - run.x), Math.max(run.y, run.h - run.y));
    const uri = run.uri;
    const start = setTimeout(() => {
      radius.set(
        withTiming(far, { duration: WIPE_MS, easing: EASE_IN_OUT }, (done) => {
          if (done) scheduleOnRN(finish, uri);
        }),
      );
    }, 34);
    // If the animation is cut short, the cover still goes.
    const safety = setTimeout(() => finish(uri), WIPE_MS + WIPE_WAIT_MS);
    return () => {
      clearTimeout(start);
      clearTimeout(safety);
    };
  }, [run, scheme, finish, radius]);

  const holeProps = useAnimatedProps(() => ({ r: radius.get() }));

  return (
    <WipeContext.Provider value={wipe}>
      <View
        ref={root}
        testID="theme-wipe-root"
        collapsable={false}
        style={styles.fill}
        onLayout={(e) => {
          size.current = { w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height };
        }}
      >
        {children}
      </View>
      {run ? (
        <View testID="theme-wipe" pointerEvents="none" style={StyleSheet.absoluteFill}>
          <Svg width={run.w} height={run.h}>
            <Defs>
              <Mask id="theme-wipe" maskUnits="userSpaceOnUse" x={0} y={0} width={run.w} height={run.h}>
                <Rect x={0} y={0} width={run.w} height={run.h} fill="white" />
                <AnimatedCircle cx={run.x} cy={run.y} r={0} fill="black" animatedProps={holeProps} />
              </Mask>
            </Defs>
            <SvgImage
              x={0}
              y={0}
              width={run.w}
              height={run.h}
              href={run.uri}
              preserveAspectRatio="none"
              mask="url(#theme-wipe)"
              onLoad={() => {
                // The snapshot is on screen: switch the theme under it.
                if (run.phase !== "showing") return;
                if (run.pick !== latest.current) {
                  finish(run.uri);
                  return;
                }
                run.change();
                setRun({ ...run, phase: "switched" });
              }}
            />
          </Svg>
        </View>
      ) : null}
    </WipeContext.Provider>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
