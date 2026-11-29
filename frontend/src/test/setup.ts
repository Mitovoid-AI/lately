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
/* eslint-disable @typescript-eslint/no-require-imports */
jest.mock("react-native-worklets", () => require("react-native-worklets/src/mock"));
jest.mock("react-native-reanimated", () => ({
  ...require("react-native-reanimated/mock"),
  useReducedMotion: () => true,
}));
/* eslint-enable @typescript-eslint/no-require-imports */
