import { useEffect, useRef, useState } from "react";
import { Text, View, type StyleProp, type TextStyle } from "react-native";
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from "react-native-reanimated";

import { DURATION, EASE_OUT } from "../../theme/motion";
import { TABULAR } from "../../theme/typography";

/** One run of the text: words stay put, numbers roll. */
export interface Run {
  text: string;
  number: boolean;
}

/** "Add 12 saves" → ["Add ", 12, " saves"]: numbers (with their thousands commas) split from the words. */
export function splitRuns(text: string): Run[] {
  const runs: Run[] = [];
  const re = /\d[\d,]*\d|\d/g;
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last) runs.push({ text: text.slice(last, m.index), number: false });
    runs.push({ text: m[0], number: true });
    last = m.index + m[0].length;
  }
  if (last < text.length) runs.push({ text: text.slice(last), number: false });
  return runs;
}

/** The digits sit three times over, so a roll can pass 9 → 0 going up (or 0 → 9 going down). */
const STRIP = Array.from({ length: 30 }, (_, i) => String(i % 10));

type TextProps = { className?: string; style?: StyleProp<TextStyle>; maxFontSizeMultiplier?: number };

/**
 * One digit in a window one line tall. The strip behind it slides so the new digit rolls in:
 * from below when the number went up, from above when it went down.
 */
function Digit({ digit, up, rollIn, text }: { digit: number; up: boolean; rollIn: boolean; text: TextProps }) {
  const lineH = useSharedValue(0);
  // Position on the strip's middle copy (10-19); a roll may end on the copy above or below.
  const pos = useSharedValue(rollIn ? 10 : digit + 10);
  const first = useRef(!rollIn);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const from = pos.get();
    const fromDigit = ((Math.round(from) % 10) + 10) % 10;
    let target = digit + 10;
    if (up && digit < fromDigit) target += 10;
    if (!up && digit > fromDigit) target -= 10;
    pos.set(
      withTiming(target, { duration: DURATION.enter, easing: EASE_OUT }, (done) => {
        // Back to the middle copy: the same row, so nothing visibly moves.
        if (done) pos.set(digit + 10);
      }),
    );
  }, [digit, up, pos]);

  const stripStyle = useAnimatedStyle(() => ({
    opacity: lineH.get() > 0 ? 1 : 0,
    transform: [{ translateY: -pos.get() * lineH.get() }],
  }));
  const sizerStyle = useAnimatedStyle(() => ({ opacity: lineH.get() > 0 ? 0 : 1 }));

  return (
    <View style={{ overflow: "hidden" }}>
      {/* Sizes the window (and shows the digit until the strip is measured). */}
      <Animated.View style={sizerStyle} onLayout={(e) => lineH.set(e.nativeEvent.layout.height)}>
        <Text testID="rolling-digit" className={text.className} style={[text.style, TABULAR]} maxFontSizeMultiplier={text.maxFontSizeMultiplier}>
          {String(digit)}
        </Text>
      </Animated.View>
      <Animated.View style={[{ position: "absolute", top: 0, left: 0, right: 0 }, stripStyle]}>
        {STRIP.map((d, i) => (
          <Text key={i} className={text.className} style={[text.style, TABULAR]} maxFontSizeMultiplier={text.maxFontSizeMultiplier}>
            {d}
          </Text>
        ))}
      </Animated.View>
    </View>
  );
}

/** A number whose digits roll, aligned from the right so the ones stay the ones. */
function RollingNumber({ value, old, text }: { value: string; old: string | undefined; text: TextProps }) {
  const up = old === undefined || numeric(value) >= numeric(old);
  // A digit place the number didn't have before (9 → 10) rolls in from 0.
  const oldPlaces = old === undefined ? Infinity : old.replace(/\D/g, "").length;
  const chars = value.split("");
  let digitPlace = 0;
  const places = chars.map((c) => (/\d/.test(c) ? digitPlace++ : -1)).map((p) => (p < 0 ? -1 : digitPlace - 1 - p));
  return (
    <View style={{ flexDirection: "row" }}>
      {chars.map((c, i) => {
        // Keyed by place from the right: when 9 becomes 10 the ones digit keeps its slot.
        const place = chars.length - 1 - i;
        return /\d/.test(c) ? (
          <Digit key={`d${places[i]}`} digit={Number(c)} up={up} rollIn={places[i] >= oldPlaces} text={text} />
        ) : (
          <Text key={`c${place}`} className={text.className} style={[text.style, TABULAR]} maxFontSizeMultiplier={text.maxFontSizeMultiplier}>
            {c}
          </Text>
        );
      })}
    </View>
  );
}

const numeric = (s: string) => Number(s.replace(/,/g, ""));

/**
 * A line of text whose numbers roll like an odometer when they change (UX-01 / TR-02): only the
 * digits that changed move, upward when the count grew and downward when it shrank, so the
 * direction of the change is visible. Words swap as normal text. With Reduce Motion on it is a
 * plain Text. A screen reader hears the whole line once, not digit by digit.
 */
export function RollingText({
  text,
  className,
  style,
  maxFontSizeMultiplier,
  accessibilityLiveRegion,
}: TextProps & { text: string; accessibilityLiveRegion?: "none" | "polite" | "assertive" }) {
  const reduced = useReducedMotion();
  const runs = splitRuns(text);
  // The line as it was before its last change, to tell which way each number moved.
  const [shown, setShown] = useState(text);
  const [before, setBefore] = useState<Run[] | null>(null);
  if (shown !== text) {
    setShown(text);
    setBefore(splitRuns(shown));
  }
  const oldNumbers = before?.filter((b) => b.number) ?? [];

  if (reduced || !runs.some((r) => r.number)) {
    return (
      <Text
        className={className}
        style={[style, TABULAR]}
        maxFontSizeMultiplier={maxFontSizeMultiplier}
        accessibilityLiveRegion={accessibilityLiveRegion}
      >
        {text}
      </Text>
    );
  }

  const props = { className, style, maxFontSizeMultiplier };
  let n = 0;
  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={text}
      accessibilityLiveRegion={accessibilityLiveRegion}
      style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "flex-start" }}
    >
      {runs.map((r, i) => {
        if (!r.number) {
          return (
            <Text key={`w${i}`} className={className} style={style} maxFontSizeMultiplier={maxFontSizeMultiplier}>
              {r.text}
            </Text>
          );
        }
        // The same number (by order in the line) before the last change.
        const k = n++;
        return <RollingNumber key={`n${k}`} value={r.text} old={before ? (oldNumbers[k]?.text ?? "") : undefined} text={props} />;
      })}
    </View>
  );
}
