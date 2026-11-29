import { fireEvent, screen, waitFor } from "@testing-library/react-native";

import { NOW } from "../../test/fixtures";
import { demoApi, renderWithProviders } from "../../test/render";
import { HomeScreen } from "../HomeScreen";
import { WaitingScreen } from "../WaitingScreen";

const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true };
jest.mock("expo-router", () => ({
  useRouter: () => mockRouter,
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  Link: require("../../test/expoRouterMock").mockLink(() => mockRouter),
}));

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers({ now: NOW, advanceTimers: true });
});
afterEach(() => jest.useRealTimers());

/** The demo API with a reel kept past the month's free saves (#56): its QUOTA sample link. */
async function withWaiting() {
  const api = demoApi();
  const a = await api.createSave("https://www.instagram.com/reel/QUOTA/");
  expect(a.status).toBe("waiting");
  return { api, a };
}

test("lists the waiting reels with a lock, says when they become cards, and offers Pro", async () => {
  const { api, a } = await withWaiting();
  await renderWithProviders(<WaitingScreen />, { api });
  expect(await screen.findByText("Waiting reels")).toBeTruthy();
  expect(
    await screen.findByText(
      "Past this month's free saves, so they're not cards yet. They become cards on Nov 1, starred ones first.",
    ),
  ).toBeTruthy();
  const row = await screen.findByLabelText(/, waiting, saved/);
  expect(row).toBeTruthy();
  expect(screen.getByText("1 of 100 can wait")).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Make them all cards now with Pro" }));
  expect(mockRouter.push).toHaveBeenCalledWith("/pro");
  await fireEvent.press(row);
  expect(mockRouter.push).toHaveBeenCalledWith(`/reel/${a.reel_id}`);
});

test("a star moves a reel to the front of the queue", async () => {
  const { api, a } = await withWaiting();
  const setStarred = jest.spyOn(api, "setStarred");
  await renderWithProviders(<WaitingScreen />, { api });
  await fireEvent.press(await screen.findByLabelText(/^Star .*: make it a card first$/));
  expect(setStarred).toHaveBeenCalledWith(a.reel_id, true);
  expect(await screen.findByLabelText(/^Unstar /)).toBeTruthy();
  expect((await api.listWaiting())[0].starred).toBe(true);
});

test("a waiting reel can be deleted after confirming", async () => {
  const { api, a } = await withWaiting();
  const deleteSave = jest.spyOn(api, "deleteSave");
  await renderWithProviders(<WaitingScreen />, { api });
  await fireEvent.press(await screen.findByLabelText(/^Delete /));
  expect(screen.getByText("Delete this waiting reel?")).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Delete" }));
  expect(deleteSave).toHaveBeenCalledWith(a.reel_id);
  expect(await screen.findByText(/Nothing is waiting\./)).toBeTruthy();
});

test("with nothing waiting it says what the list is for", async () => {
  await renderWithProviders(<WaitingScreen />);
  expect(await screen.findByText(/Nothing is waiting\./)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Make them all cards now with Pro" })).toBeNull();
});

test("Home shows how many reels wait and when, and opens the list", async () => {
  const { api } = await withWaiting();
  await renderWithProviders(<HomeScreen />, { api });
  expect(await screen.findByText("1 reel waiting")).toBeTruthy();
  expect(screen.getByText("They'll become cards on Nov 1, or now with Pro.")).toBeTruthy();
  await fireEvent.press(screen.getByLabelText(/1 reel waiting/));
  expect(mockRouter.push).toHaveBeenCalledWith("/waiting");
});

test("Home shows no waiting banner when nothing waits", async () => {
  await renderWithProviders(<HomeScreen />);
  await waitFor(() => expect(screen.queryByText(/waiting$/)).toBeNull());
});
