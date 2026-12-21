import { render, screen } from "@testing-library/react-native";

import { DrawnCheck } from "../motion/DrawnCheck";

let mockReduced = false;
jest.mock("react-native-reanimated", () => ({
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  ...require("react-native-reanimated/mock"),
  useReducedMotion: () => mockReduced,
}));

const tree = () => JSON.stringify(screen.toJSON());
const count = (type: string) => tree().split(`"type":"${type}"`).length - 1;

test("a disc, a circle and a tick when filled, hidden from screen readers", async () => {
  await render(<DrawnCheck size={48} color="#E39A1E" fill="#FCEFD9" tickColor="#1A1208" />);
  expect(count("RNSVGCircle")).toBe(2);
  expect(count("RNSVGPath")).toBe(1);
  expect(tree()).toContain("M7.4 12.4 L10.6 15.5 L16.7 9.1");
  expect(tree()).toContain('"importantForAccessibility":"no-hide-descendants"');
  expect(tree()).toContain('"accessibilityElementsHidden":true');
});

test("just the circle and the tick without a fill, drawn already under reduced motion", async () => {
  mockReduced = true;
  await render(<DrawnCheck size={24} color="#26744A" />);
  expect(count("RNSVGCircle")).toBe(1);
  expect(count("RNSVGPath")).toBe(1);
});
