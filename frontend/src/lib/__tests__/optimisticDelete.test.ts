import { QueryClient } from "@tanstack/react-query";

import { removeSaveFromCaches, withoutSave } from "../optimisticDelete";

test("withoutSave drops a save (or a search hit holding it) wherever a list has it, and keeps the rest as is", () => {
  const home = { pages: [[{ id: "a" }, { id: "b" }], [{ id: "c" }]], pageParams: [undefined, "x"] };
  expect(withoutSave(home, "b")).toEqual({ pages: [[{ id: "a" }], [{ id: "c" }]], pageParams: [undefined, "x"] });
  expect(withoutSave([{ save: { id: "b" }, why: [] }, { save: { id: "c" }, why: [] }], "b")).toEqual([{ save: { id: "c" }, why: [] }]);
  // Nothing to take out: the very same object, so nothing re-renders.
  expect(withoutSave(home, "zzz")).toBe(home);
  expect(withoutSave({ hero: { save_ids: ["b"] } }, "b")).toEqual({ hero: { save_ids: ["b"] } });
});

test("removeSaveFromCaches empties every list view at once and restore puts them back", () => {
  // No garbage-collection timers: nothing keeps Jest waiting after the test.
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  const home = { pages: [[{ id: "a" }, { id: "b" }]], pageParams: [undefined] };
  const stack = { id: "st", save_count: 2, saves: [{ id: "a" }, { id: "b" }] };
  const me = { total_saves: 2 };
  client.setQueryData(["saves", "all"], home);
  client.setQueryData(["stack", "st"], stack);
  client.setQueryData(["me"], me);
  const restore = removeSaveFromCaches(client, "b");
  expect(client.getQueryData(["saves", "all"])).toEqual({ pages: [[{ id: "a" }]], pageParams: [undefined] });
  expect(client.getQueryData<typeof stack>(["stack", "st"])?.saves).toEqual([{ id: "a" }]);
  expect(client.getQueryData(["me"])).toBe(me);
  restore();
  expect(client.getQueryData(["saves", "all"])).toEqual(home);
  expect(client.getQueryData(["stack", "st"])).toEqual(stack);
  client.clear();
});
