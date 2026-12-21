import type { TextStyle } from "react-native";

/**
 * Fixed-width (tabular) digits: a count, price or code that changes doesn't shift sideways,
 * and figures stacked in a column line up. Inter and Bricolage both carry the tnum feature.
 */
export const TABULAR: TextStyle = { fontVariant: ["tabular-nums"] };
