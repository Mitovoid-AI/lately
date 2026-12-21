import { renderHook } from "@testing-library/react-native";

import { useArrivals } from "../motion/Arrive";

test("only saves added at the top after the first load count as arrivals", async () => {
  const { result, rerender } = await renderHook<ReadonlySet<string>, { ids: string[]; ready: boolean }>(
    ({ ids, ready }) => useArrivals(ids, ready),
    {
      initialProps: { ids: [], ready: false },
    },
  );
  // The first load marks nothing.
  await rerender({ ids: ["b", "a"], ready: true });
  expect([...result.current]).toEqual([]);
  // A new save at the top arrives.
  await rerender({ ids: ["c", "b", "a"], ready: true });
  expect([...result.current]).toEqual(["c"]);
  // An older page at the bottom is not an arrival.
  await rerender({ ids: ["c", "b", "a", "z", "y"], ready: true });
  expect([...result.current]).toEqual(["c"]);
});
