import { useEffect, useState } from "react";
import { Text, View, type TextProps } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

/** One character settles every step, left to right (TR-03). */
export const SCRAMBLE_STEP_MS = 30;

const LOWER = "abcdefghijklmnopqrstuvwxyz";
const UPPER = LOWER.toUpperCase();
const pick = (set: string) => set[Math.floor(Math.random() * set.length)];

/** The text with its first `settled` characters real and the rest swapped for random letters of the same case. */
function scramble(text: string, settled: number): string {
  let out = text.slice(0, settled);
  for (const ch of text.slice(settled)) {
    out += ch >= "a" && ch <= "z" ? pick(LOWER) : ch >= "A" && ch <= "Z" ? pick(UPPER) : ch;
  }
  return out;
}

type Props = TextProps & { text: string; className?: string; containerClassName?: string };

/**
 * A headline whose letters scramble, then settle into the real text one by one (TR-03). The real
 * text is always there (see-through while it runs), so it sets the size, keeps the line breaks
 * still and is what a screen reader reads; the scramble is drawn over it. Lands at once under
 * reduced motion.
 */
export function ScrambleText({ text, style, containerClassName, ...rest }: Props) {
  const reduced = useReducedMotion();
  const [run, setRun] = useState(() => ({ text, settled: 0, shown: scramble(text, 0) }));
  if (run.text !== text) setRun({ text, settled: 0, shown: "" });
  const done = reduced || run.text !== text || run.settled >= text.length;

  useEffect(() => {
    if (done) return;
    const id = setInterval(
      () => setRun((r) => (r.settled >= r.text.length ? r : { ...r, settled: r.settled + 1, shown: scramble(r.text, r.settled + 1) })),
      SCRAMBLE_STEP_MS,
    );
    return () => clearInterval(id);
  }, [done]);

  return (
    <View className={containerClassName}>
      <Text {...rest} style={[style, done ? null : { opacity: 0 }]}>
        {text}
      </Text>
      {done ? null : (
        <Text
          {...rest}
          accessibilityRole="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          testID="scramble-overlay"
          style={[style, { position: "absolute", top: 0, left: 0, right: 0 }]}
        >
          {run.shown}
        </Text>
      )}
    </View>
  );
}
