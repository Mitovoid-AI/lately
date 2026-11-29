import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { AppState, Linking } from "react-native";

import type { LatelyApi, Save } from "../../api/contract";
import { CANT_PLAY } from "../../components/watch/WatchItem";
import { embedUrl, shuffled, writeResume, NEWEST } from "../../lib/watch";
import { NOW } from "../../test/fixtures";
import { createMemoryStore } from "../../test/memoryStore";
import { demoApi, renderWithProviders } from "../../test/render";
import { WatchScreen } from "../WatchScreen";

const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn() };
let mockFocused = true;
jest.mock("expo-router", () => ({
  useRouter: () => mockRouter,
  useIsFocused: () => mockFocused,
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  Link: require("../../test/expoRouterMock").mockLink(() => mockRouter),
}));

const H = 800;
// Every AppState listener (the save queue listens too): a change reaches all of them.
let appStateHandlers: ((s: string) => void)[] = [];
const appStateTo = (s: string) => appStateHandlers.forEach((h) => h(s));

beforeEach(() => {
  jest.clearAllMocks();
  mockFocused = true;
  appStateHandlers = [];
  jest.spyOn(AppState, "addEventListener").mockImplementation((_type, handler) => {
    const h = handler as (s: string) => void;
    appStateHandlers.push(h);
    return { remove: () => (appStateHandlers = appStateHandlers.filter((x) => x !== h)) } as ReturnType<
      typeof AppState.addEventListener
    >;
  });
  jest.useFakeTimers({ now: NOW, advanceTimers: true });
});
afterEach(() => jest.useRealTimers());

/** The demo API, recording every call the screen makes. */
function recordingApi(base: LatelyApi = demoApi()) {
  const calls: string[] = [];
  const api = new Proxy(base, {
    get(target, name: string) {
      const fn = target[name as keyof LatelyApi] as unknown;
      if (typeof fn !== "function") return fn;
      return (...args: unknown[]) => {
        calls.push(name);
        return (fn as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
  return { api, calls };
}

async function open(api: LatelyApi = demoApi(), store = createMemoryStore()) {
  const view = await renderWithProviders(<WatchScreen store={store} />, { api });
  // The screen sizes each page to itself.
  await fireEvent(screen.getByTestId("watch-screen"), "layout", { nativeEvent: { layout: { width: 400, height: H } } });
  return view;
}

const players = () => screen.queryAllByTestId("watch-player");
const playing = () => players().map((p) => (p.props.source as { uri: string }).uri);

async function firstSaves(api: LatelyApi) {
  return (await api.listSaves({ limit: 25 })).filter((s) => s.status !== "waiting");
}

test("only the page on screen has a player, and it is Instagram's own embed", async () => {
  const api = demoApi();
  const saves = await firstSaves(api);
  await open(api);
  await waitFor(() => expect(playing()).toEqual([embedUrl(saves[0])]));
  expect(playing()[0]).toMatch(/^https:\/\/www\.instagram\.com\/p\/[^/]+\/embed\/$/);
});

test("swiping to the next page moves the one player there", async () => {
  const api = demoApi();
  const saves = await firstSaves(api);
  await open(api);
  await waitFor(() => expect(players()).toHaveLength(1));
  await fireEvent(screen.getByTestId("watch-pager"), "momentumScrollEnd", { nativeEvent: { contentOffset: { x: 0, y: H } } });
  await waitFor(() => expect(playing()).toEqual([embedUrl(saves[1])]));
});

test("the player stops when the app goes to the background or the tab loses focus", async () => {
  await open();
  await waitFor(() => expect(players()).toHaveLength(1));
  await act(async () => appStateTo("background"));
  expect(players()).toHaveLength(0);
  await act(async () => appStateTo("active"));
  expect(players()).toHaveLength(1);
  // The tab loses focus: the next render has no player (opening the order sheet re-renders).
  mockFocused = false;
  await fireEvent.press(screen.getByLabelText("Order: Newest. Change it"));
  expect(players()).toHaveLength(0);
});

test("a reel that can't embed shows its card with Watch on Instagram", async () => {
  const base = demoApi();
  const [first] = await firstSaves(base);
  const gone: Save = { ...first, status: "partial", fail_reason: "unavailable" };
  const api = { ...base, listSaves: async () => [gone] };
  const openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
  await open(api);
  expect(await screen.findByText(CANT_PLAY)).toBeTruthy();
  expect(players()).toHaveLength(0);
  await fireEvent.press(screen.getByRole("button", { name: "Watch on Instagram" }));
  expect(openURL).toHaveBeenCalledWith(gone.source_url);
});

test("a player that fails to load falls back to the card", async () => {
  await open();
  await waitFor(() => expect(players()).toHaveLength(1));
  await fireEvent(players()[0], "error", { nativeEvent: {} });
  expect(await screen.findByText(CANT_PLAY)).toBeTruthy();
  expect(players()).toHaveLength(0);
});

test("the card's title, summary and the person's note sit over the reel, with its actions", async () => {
  const base = demoApi();
  const first = (await firstSaves(base)).find((s) => s.status === "enriched" && s.note)!;
  const detail = await base.getSave(first.id);
  const api = { ...base, listSaves: async () => [first] };
  await open(api);
  expect((await screen.findAllByText(detail.title!)).length).toBeGreaterThan(0);
  if (detail.summary) expect(await screen.findByText(detail.summary)).toBeTruthy();
  if (detail.note) expect(screen.getAllByText(`“${detail.note}”`).length).toBeGreaterThan(0);
  await fireEvent.press(screen.getAllByLabelText(`Open the card for ${detail.title}`)[0]);
  expect(mockRouter.push).toHaveBeenCalledWith(`/reel/${first.id}`);
});

test("orders: shuffle, a category, a stack", async () => {
  const { api, calls } = recordingApi();
  await open(api);
  await waitFor(() => expect(players()).toHaveLength(1));
  await fireEvent.press(screen.getByLabelText("Order: Newest. Change it"));
  await fireEvent.press(await screen.findByText("Shuffle"));
  expect(screen.getByLabelText("Order: Shuffle. Change it")).toBeTruthy();
  await fireEvent.press(screen.getByLabelText("Order: Shuffle. Change it"));
  await fireEvent.press(await screen.findByText("Food & Places"));
  await waitFor(() => expect(screen.getByLabelText("Order: Food & Places. Change it")).toBeTruthy());
  await fireEvent.press(screen.getByLabelText("Order: Food & Places. Change it"));
  await fireEvent.press(await screen.findByText("Food and coffee"));
  await waitFor(() => expect(calls).toContain("getStack"));
  expect(screen.getByLabelText("Order: Food and coffee. Change it")).toBeTruthy();
});

test("it opens where the person stopped, kept on this phone only", async () => {
  const { api, calls } = recordingApi();
  const saves = await firstSaves(api);
  const store = createMemoryStore();
  await writeResume(store, NEWEST, saves[2].id);
  await open(api, store);
  await waitFor(() => expect(playing()).toEqual([embedUrl(saves[2])]));
  // Watching sends nothing: only reads.
  // (currentPlan is the demo store asking the demo API, on the phone.)
  const reads = new Set(["listSaves", "getSave", "listCategories", "listStacks", "getStack", "getMe", "currentPlan"]);
  expect(calls.filter((c) => !reads.has(c))).toEqual([]);
});

test("a shuffle keeps its order for one seed and changes with another", () => {
  const items = Array.from({ length: 12 }, (_, i) => ({ id: `s${i}` }));
  expect(shuffled(items, 7)).toEqual(shuffled(items, 7));
  expect(shuffled(items, 7).map((s) => s.id)).not.toEqual(shuffled(items, 8).map((s) => s.id));
  expect(new Set(shuffled(items, 7).map((s) => s.id))).toEqual(new Set(items.map((s) => s.id)));
});

test("embed rules: no shortcode, waiting, or a private/deleted reel can't embed", () => {
  const base = { shortcode: "Abc123", status: "enriched" as const, fail_reason: null };
  expect(embedUrl(base)).toBe("https://www.instagram.com/p/Abc123/embed/");
  expect(embedUrl({ ...base, shortcode: null })).toBeNull();
  expect(embedUrl({ ...base, status: "waiting" })).toBeNull();
  expect(embedUrl({ ...base, status: "partial", fail_reason: "unavailable" })).toBeNull();
  expect(embedUrl({ ...base, status: "partial", fail_reason: "fetch_blocked" })).not.toBeNull();
});
