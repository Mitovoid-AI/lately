import { render, screen } from "@testing-library/react-native";

import { Button } from "../Button";

test("a morphing button goes label → spinner → check → label", async () => {
  const { rerender } = await render(<Button title="Save" morph />);
  expect(screen.getByText("Save")).toBeTruthy();
  expect(screen.queryByTestId("button-success")).toBeNull();

  await rerender(<Button title="Save" morph loading />);
  // The spinner replaces the label; the button keeps its name and says it is busy.
  expect(screen.queryByText("Save")).toBeNull();
  expect(screen.getByRole("button", { name: "Save" }).props.accessibilityState).toMatchObject({ busy: true, disabled: true });

  await rerender(<Button title="Save" morph loading success />);
  expect(screen.getByTestId("button-success")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Save" }).props.accessibilityState).toMatchObject({ busy: false });

  await rerender(<Button title="Save" morph />);
  expect(screen.getByText("Save")).toBeTruthy();
  expect(screen.queryByTestId("button-success")).toBeNull();
});

test("a morphing button can't be pressed again while it works or celebrates", async () => {
  const onPress = jest.fn();
  await render(<Button title="Subscribe" morph success onPress={onPress} />);
  expect(screen.getByRole("button", { name: "Subscribe" }).props.accessibilityState).toMatchObject({ disabled: true });
});
