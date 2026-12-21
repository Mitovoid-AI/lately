import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Pressable, Text } from "react-native";
import { captureRef } from "react-native-view-shot";

import { getThemePreference, setThemePreference } from "../../theme/preference";
import { ThemeProvider, useTheme } from "../../theme/ThemeProvider";
import { ThemeWipeProvider, useThemeWipe, WIPE_WAIT_MS } from "../motion/ThemeWipe";

let mockReduced = false;
jest.mock("react-native-reanimated", () => ({
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  ...require("react-native-reanimated/mock"),
  useReducedMotion: () => mockReduced,
}));
jest.mock("react-native-view-shot", () => ({ captureRef: jest.fn(), releaseCapture: jest.fn() }));
const capture = captureRef as jest.Mock;

const HIDDEN = { includeHiddenElements: true };

type Node = { type: unknown; props: Record<string, unknown>; children: (Node | string)[] };
function findType(node: Node, type: string): Node | null {
  if (node.type === type) return node;
  for (const child of node.children) {
    if (typeof child === "string") continue;
    const hit = findType(child, type);
    if (hit) return hit;
  }
  return null;
}
/** The snapshot image reports it loaded (the native image would). */
const snapshotLoads = () =>
  act(async () => (findType(screen.getByTestId("theme-wipe", HIDDEN) as unknown as Node, "RNSVGImage")?.props.onLoad as () => void)());

function Picker({ change, to }: { change: () => void; to?: "light" | "dark" }) {
  const wipe = useThemeWipe();
  const { scheme } = useTheme();
  return (
    <Pressable accessibilityRole="button" onPress={() => wipe({ x: 100, y: 200 }, change, to)}>
      <Text>{`Now ${scheme}`}</Text>
    </Pressable>
  );
}

async function open(change: () => void, to?: "light" | "dark") {
  await render(
    <ThemeProvider>
      <ThemeWipeProvider>
        <Picker change={change} to={to} />
      </ThemeWipeProvider>
    </ThemeProvider>,
  );
  await fireEvent(screen.getByTestId("theme-wipe-root"), "layout", { nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 800 } } });
}

beforeEach(() => {
  jest.useFakeTimers();
  mockReduced = false;
  capture.mockReset();
  setThemePreference("light");
});
afterEach(() => {
  jest.useRealTimers();
  setThemePreference("light");
});

test("under reduced motion the theme just changes, with no snapshot", async () => {
  mockReduced = true;
  const change = jest.fn();
  await open(change, "dark");
  await fireEvent.press(screen.getByRole("button"));
  expect(change).toHaveBeenCalledTimes(1);
  expect(capture).not.toHaveBeenCalled();
});

test("picking the theme already showing changes nothing on screen", async () => {
  const change = jest.fn();
  await open(change, "light");
  await fireEvent.press(screen.getByRole("button"));
  expect(change).toHaveBeenCalledTimes(1);
  expect(capture).not.toHaveBeenCalled();
});

test("a snapshot that fails falls back to an instant change", async () => {
  capture.mockRejectedValue(new Error("no view-shot"));
  const change = jest.fn();
  await open(change, "dark");
  await act(async () => fireEvent.press(screen.getByRole("button")));
  expect(change).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId("theme-wipe", HIDDEN)).toBeNull();
});

test("the snapshot covers the screen, the theme switches under it, and the cover goes once the circle opens", async () => {
  capture.mockResolvedValue("file:///cache/snap.jpg");
  const change = jest.fn(() => setThemePreference("dark"));
  await open(change, "dark");
  await act(async () => fireEvent.press(screen.getByRole("button")));
  expect(screen.getByTestId("theme-wipe", HIDDEN)).toBeTruthy();
  // Nothing switches until the snapshot is on screen.
  expect(change).not.toHaveBeenCalled();
  await snapshotLoads();
  expect(change).toHaveBeenCalledTimes(1);
  expect(getThemePreference()).toBe("dark");
  expect(screen.getByText("Now dark")).toBeTruthy();
  // The hole opens (instantly under the test mock) and the cover is removed.
  await act(async () => {
    jest.advanceTimersByTime(50);
    jest.runAllTicks();
  });
  expect(screen.queryByTestId("theme-wipe", HIDDEN)).toBeNull();
});

test("System that matches the phone takes the cover away without a wipe", async () => {
  capture.mockResolvedValue("file:///cache/snap.jpg");
  const change = jest.fn();
  await open(change);
  await act(async () => fireEvent.press(screen.getByRole("button")));
  await snapshotLoads();
  expect(change).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId("theme-wipe", HIDDEN)).toBeTruthy();
  await act(async () => jest.advanceTimersByTime(WIPE_WAIT_MS));
  expect(screen.queryByTestId("theme-wipe", HIDDEN)).toBeNull();
});

test("a newer pick made while a wipe gets ready wins: the older one never switches", async () => {
  capture.mockResolvedValue("file:///cache/snap.jpg");
  const toDark = jest.fn();
  const toLight = jest.fn();
  function TwoPicks() {
    const wipe = useThemeWipe();
    return (
      <>
        <Pressable accessibilityRole="button" accessibilityLabel="Dark" onPress={() => wipe({ x: 1, y: 1 }, toDark, "dark")} />
        <Pressable accessibilityRole="button" accessibilityLabel="Light" onPress={() => wipe({ x: 1, y: 1 }, toLight, "light")} />
      </>
    );
  }
  await render(
    <ThemeProvider>
      <ThemeWipeProvider>
        <TwoPicks />
      </ThemeWipeProvider>
    </ThemeProvider>,
  );
  await fireEvent(screen.getByTestId("theme-wipe-root"), "layout", { nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 800 } } });
  await act(async () => fireEvent.press(screen.getByRole("button", { name: "Dark" })));
  // Light (already on screen) is picked before Dark's snapshot shows: it applies at once.
  await fireEvent.press(screen.getByRole("button", { name: "Light" }));
  expect(toLight).toHaveBeenCalledTimes(1);
  await snapshotLoads();
  expect(toDark).not.toHaveBeenCalled();
  expect(screen.queryByTestId("theme-wipe", HIDDEN)).toBeNull();
});

test("a snapshot that never shows still changes the theme", async () => {
  capture.mockResolvedValue("file:///cache/snap.jpg");
  const change = jest.fn();
  await open(change, "dark");
  await act(async () => fireEvent.press(screen.getByRole("button")));
  await act(async () => jest.advanceTimersByTime(WIPE_WAIT_MS));
  expect(change).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId("theme-wipe", HIDDEN)).toBeNull();
});
