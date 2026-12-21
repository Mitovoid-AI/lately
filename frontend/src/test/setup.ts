import { AccessibilityInfo } from "react-native";

jest.mock("@react-native-async-storage/async-storage", () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require("@react-native-async-storage/async-storage/jest/async-storage-mock"),
);

// Local notifications (the waiting-saves reminder): no native module in Jest. Permission is
// undecided and never granted unless a test says so; nothing is ever really scheduled.
jest.mock("expo-notifications", () => ({
  AndroidImportance: { DEFAULT: 3 },
  SchedulableTriggerInputTypes: { DATE: "date" },
  getPermissionsAsync: jest.fn(async () => ({ granted: false, canAskAgain: false })),
  requestPermissionsAsync: jest.fn(async () => ({ granted: false, canAskAgain: false })),
  cancelScheduledNotificationAsync: jest.fn(async () => {}),
  setNotificationChannelAsync: jest.fn(async () => null),
  scheduleNotificationAsync: jest.fn(async () => "id"),
}));

// The Watch tab's player: no native WebView in Jest. A plain view stands in, carrying its props
// (source, handlers) so tests can see which page has a player and make it fail.
jest.mock("react-native-webview", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { createElement } = require("react") as typeof import("react");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { View } = require("react-native") as typeof import("react-native");
  return { WebView: (props: Record<string, unknown>) => createElement(View, props) };
});

// Tests run with reduced motion: looping animations (skeleton pulse) stay still.
jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(true);

// Reanimated's Jest mock: every animation lands on its final value at once (and fires its
// callback), layout animations are no-ops, Animated.View is a plain View.
//
// The worklets mock hops back to JS (scheduleOnRN, runOnJS) with the global queueMicrotask,
// which Jest's modern fake timers replace too. Under jest.useFakeTimers() the hop then waited
// for the next fake-clock tick (with `advanceTimers`, 20 ms of real time later), so a Sheet or
// ConfirmDialog closed by one press could still be mounted when the next query ran, depending on
// how fast the runner was. The hop keeps the real queueMicrotask, so it lands in the same act()
// as the press that caused it, with or without fake timers.
const mockQueueMicrotask = globalThis.queueMicrotask.bind(globalThis);
/* eslint-disable @typescript-eslint/no-require-imports */
jest.mock("react-native-worklets", () => {
  const runOnJS =
    <A extends unknown[]>(fn: (...args: A) => unknown) =>
    (...args: A) =>
      mockQueueMicrotask(() => fn(...args));
  return {
    ...require("react-native-worklets/src/mock"),
    runOnJS,
    scheduleOnRN: <A extends unknown[]>(fn: (...args: A) => unknown, ...args: A) => runOnJS(fn)(...args),
  };
});
jest.mock("react-native-reanimated", () => ({
  ...require("react-native-reanimated/mock"),
  useReducedMotion: () => true,
}));
/* eslint-enable @typescript-eslint/no-require-imports */
