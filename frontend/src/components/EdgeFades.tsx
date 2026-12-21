import { Platform, StyleSheet, View, type ViewStyle } from "react-native";

/** "#15120F" → "rgba(21,18,15,0)": the same colour, fully clear, so the fade has no grey band. */
export function clearOf(color: string): string {
  if (color.startsWith("#") && color.length === 7) {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
    return `rgba(${r},${g},${b},0)`;
  }
  const rgba = color.match(/^rgba?\(([^)]+)\)$/);
  if (rgba) {
    const [r, g, b] = rgba[1].split(",").map((v) => v.trim());
    return `rgba(${r},${g},${b},0)`;
  }
  return "transparent";
}

function gradient(css: string): ViewStyle {
  return (Platform.OS === "web" ? { backgroundImage: css } : { experimental_backgroundImage: css }) as ViewStyle;
}

/**
 * Soft edges for a horizontal scroller: both ends fade into the surface behind it, so a tile
 * cut by the edge reads as "more this way" instead of a broken row. Render it after the
 * ScrollView, inside the same wrapper; `width` matches the row's side padding, so at rest
 * nothing is covered. Touches pass through.
 */
export function EdgeFades({ color, width = 16 }: { color: string; width?: number }) {
  const clear = clearOf(color);
  return (
    <>
      <View style={[styles.edge, { left: 0, width }, gradient(`linear-gradient(90deg, ${color} 0%, ${clear} 100%)`)]} />
      <View style={[styles.edge, { right: 0, width }, gradient(`linear-gradient(270deg, ${color} 0%, ${clear} 100%)`)]} />
    </>
  );
}

const styles = StyleSheet.create({
  edge: { position: "absolute", top: 0, bottom: 0, pointerEvents: "none" },
});
