import { act, render, screen } from "@testing-library/react-native";

import { SCRAMBLE_STEP_MS, ScrambleText } from "../motion/ScrambleText";

// The scramble only runs with motion on; the global setup turns Reduce Motion on.
let mockReduced = false;
jest.mock("react-native-reanimated", () => ({
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  ...require("react-native-reanimated/mock"),
  useReducedMotion: () => mockReduced,
}));

const HIDDEN = { includeHiddenElements: true };
const TEXT = "Keep every reel";

beforeEach(() => {
  jest.useFakeTimers();
  mockReduced = false;
});
afterEach(() => jest.useRealTimers());

test("letters scramble, keep spaces and length, then settle on the real text", async () => {
  await render(<ScrambleText text={TEXT} accessibilityRole="header" />);
  const overlay = () => screen.queryByTestId("scramble-overlay", HIDDEN);
  // The real text is there from the start (see-through), so it holds the size and is what a reader reads.
  expect(screen.getByRole("header", { name: TEXT })).toBeTruthy();
  const first = String(overlay()?.props.children);
  expect(first).toHaveLength(TEXT.length);
  expect(first.indexOf(" ")).toBe(TEXT.indexOf(" "));

  // Halfway: the left part is real, the rest still scrambled.
  await act(async () => jest.advanceTimersByTime(SCRAMBLE_STEP_MS * 5));
  expect(String(overlay()?.props.children).slice(0, 5)).toBe(TEXT.slice(0, 5));

  await act(async () => jest.advanceTimersByTime(SCRAMBLE_STEP_MS * TEXT.length));
  expect(overlay()).toBeNull();
  expect(screen.getByText(TEXT)).toBeTruthy();
});

test("under reduced motion the real text is there at once, with no scramble", async () => {
  mockReduced = true;
  await render(<ScrambleText text={TEXT} />);
  expect(screen.queryByTestId("scramble-overlay", HIDDEN)).toBeNull();
  expect(screen.getByText(TEXT)).toBeTruthy();
});
