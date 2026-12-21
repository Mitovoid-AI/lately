import { render, screen } from "@testing-library/react-native";

import { RollingText, splitRuns } from "../motion/RollingText";

// The rolling path only runs with motion on; the global setup turns Reduce Motion on.
jest.mock("react-native-reanimated", () => ({
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  ...require("react-native-reanimated/mock"),
  useReducedMotion: () => false,
}));

const digits = () => screen.getAllByTestId("rolling-digit").map((n) => String(n.props.children)).join("");

test("numbers (with their commas) split from the words around them", () => {
  expect(splitRuns("3 of 2,000 saves this month")).toEqual([
    { text: "3", number: true },
    { text: " of ", number: false },
    { text: "2,000", number: true },
    { text: " saves this month", number: false },
  ]);
  expect(splitRuns("Add saves")).toEqual([{ text: "Add saves", number: false }]);
});

test("the line lands on its final value and is read as one line", async () => {
  const { rerender } = await render(<RollingText text="9 saves" />);
  expect(digits()).toBe("9");
  await rerender(<RollingText text="10 saves" />);
  expect(digits()).toBe("10");
  expect(screen.getByLabelText("10 saves")).toBeTruthy();
  await rerender(<RollingText text="8 saves" />);
  expect(digits()).toBe("8");
  expect(screen.getByLabelText("8 saves")).toBeTruthy();
});

test("each number in a line rolls on its own", async () => {
  const { rerender } = await render(<RollingText text="3 of 500 saves this month" />);
  await rerender(<RollingText text="4 of 500 saves this month" />);
  expect(digits()).toBe("4500");
  expect(screen.getByLabelText("4 of 500 saves this month")).toBeTruthy();
});

test("a line without numbers is plain text", async () => {
  await render(<RollingText text="Add saves" />);
  expect(screen.getByText("Add saves")).toBeTruthy();
});
