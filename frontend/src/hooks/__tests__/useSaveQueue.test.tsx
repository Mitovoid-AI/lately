import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { AppState, Pressable, Text } from "react-native";

import { ApiError } from "../../api/contract";
import { enqueueSave, queueKey, readQueue } from "../../lib/saveQueue";
import { createMemoryStore } from "../../test/memoryStore";
import { demoApi, renderWithProviders } from "../../test/render";
import { droppedMessage, savedMessage, useSaveQueue } from "../useSaveQueue";

// The device-side read never settles here: the flush must not wait for it.
jest.mock("../../lib/deviceFetch", () => ({
  sendDeviceHint: jest.fn(() => new Promise(() => {})),
}));
const { sendDeviceHint: mockSendDeviceHint } = jest.requireMock("../../lib/deviceFetch") as { sendDeviceHint: jest.Mock };

beforeEach(() => jest.clearAllMocks());

const KEY = queueKey("demo-user");
const LINK = "https://www.instagram.com/reel/QUEUED1/";

function Probe() {
  const { queued, enqueue } = useSaveQueue();
  return (
    <>
      <Text>{`queued: ${queued.length}`}</Text>
      <Pressable onPress={() => enqueue(LINK)}>
        <Text>enqueue</Text>
      </Pressable>
    </>
  );
}

test("a queue left from last time is sent on sign-in and refreshes the library", async () => {
  const queueStore = createMemoryStore();
  await enqueueSave(queueStore, KEY, LINK);
  const api = demoApi();
  const createSave = jest.spyOn(api, "createSave");
  const { client } = await renderWithProviders(<Probe />, { api, queueStore });
  client.setQueryData(["saves", "all"], { cached: true });
  await waitFor(() => expect(createSave).toHaveBeenCalledWith(LINK));
  expect(await screen.findByText("queued: 0")).toBeTruthy();
  expect(await screen.findByText("Saved 1 reel you shared offline")).toBeTruthy();
  expect(await readQueue(queueStore, KEY)).toEqual([]);
});

test("each save the queue delivers gets the phone's own read of the reel, one at a time, without holding up the flush", async () => {
  const queueStore = createMemoryStore();
  const second = "https://www.instagram.com/reel/QUEUED2/";
  await enqueueSave(queueStore, KEY, LINK);
  await enqueueSave(queueStore, KEY, second);
  let finishFirst = () => {};
  mockSendDeviceHint.mockImplementationOnce(() => new Promise<void>((resolve) => (finishFirst = resolve)));
  const api = demoApi();
  await renderWithProviders(<Probe />, { api, queueStore });
  // The flush is done (toast, empty queue) while the first read is still going.
  expect(await screen.findByText("Saved 2 reels you shared offline")).toBeTruthy();
  expect(await screen.findByText("queued: 0")).toBeTruthy();
  expect(mockSendDeviceHint).toHaveBeenCalledTimes(1);
  expect(mockSendDeviceHint).toHaveBeenCalledWith(
    expect.objectContaining({ api, mode: "demo", text: LINK, result: expect.objectContaining({ deduped: false }) }),
  );
  await act(async () => finishFirst());
  await waitFor(() => expect(mockSendDeviceHint).toHaveBeenCalledTimes(2));
  expect(mockSendDeviceHint).toHaveBeenLastCalledWith(expect.objectContaining({ text: second }));
});

test("nothing delivered, nothing read", async () => {
  const queueStore = createMemoryStore();
  await enqueueSave(queueStore, KEY, LINK);
  const api = demoApi();
  const createSave = jest.spyOn(api, "createSave").mockRejectedValue(new ApiError("NETWORK", 0));
  await renderWithProviders(<Probe />, { api, queueStore });
  await waitFor(() => expect(createSave).toHaveBeenCalled());
  expect(await screen.findByText("queued: 1")).toBeTruthy();
  expect(mockSendDeviceHint).not.toHaveBeenCalled();
});

test("still offline: the save stays queued, and coming back to the app retries it", async () => {
  const queueStore = createMemoryStore();
  await enqueueSave(queueStore, KEY, LINK);
  const api = demoApi();
  const createSave = jest
    .spyOn(api, "createSave")
    .mockRejectedValueOnce(new ApiError("NETWORK", 0))
    .mockResolvedValueOnce({ reel_id: "r1", deduped: false, status: "pending" });
  // React Native's jest setup makes AppState.addEventListener a mock: replay its listeners.
  const addListener = AppState.addEventListener as unknown as jest.Mock;
  const before = addListener.mock.calls.length;
  await renderWithProviders(<Probe />, { api, queueStore });
  const listeners = addListener.mock.calls
    .slice(before)
    .filter(([type]) => type === "change")
    .map(([, fn]) => fn as (s: string) => void);
  await waitFor(() => expect(createSave).toHaveBeenCalledTimes(1));
  expect(await screen.findByText("queued: 1")).toBeTruthy();
  await act(async () => listeners.forEach((fn) => fn("active")));
  await waitFor(() => expect(createSave).toHaveBeenCalledTimes(2));
  expect(await screen.findByText("queued: 0")).toBeTruthy();
});

test("a waiting queue is retried on a timer", async () => {
  jest.useFakeTimers({ advanceTimers: true });
  try {
    const queueStore = createMemoryStore();
    const api = demoApi();
    const createSave = jest.spyOn(api, "createSave").mockRejectedValue(new ApiError("NETWORK", 0));
    await renderWithProviders(<Probe />, { api, queueStore });
    await fireEvent.press(screen.getByText("enqueue"));
    expect(await screen.findByText("queued: 1")).toBeTruthy();
    expect(createSave).not.toHaveBeenCalled();
    await act(async () => {
      jest.advanceTimersByTime(30_000);
    });
    await waitFor(() => expect(createSave).toHaveBeenCalledTimes(1));
  } finally {
    jest.useRealTimers();
  }
});

test("signed out, nothing is queued or sent", async () => {
  const queueStore = createMemoryStore();
  await renderWithProviders(<Probe />, { queueStore, auth: { status: "signed-out", user: null } });
  await fireEvent.press(screen.getByText("enqueue"));
  expect(screen.getByText("queued: 0")).toBeTruthy();
  expect(await readQueue(queueStore, KEY)).toEqual([]);
});

test("a queued share the server refuses for good says why", async () => {
  const queueStore = createMemoryStore();
  await enqueueSave(queueStore, KEY, LINK);
  const api = demoApi();
  jest.spyOn(api, "createSave").mockRejectedValueOnce(new ApiError("QUOTA_EXCEEDED", 429));
  await renderWithProviders(<Probe />, { api, queueStore });
  expect(await screen.findByText("1 reel you shared offline didn't save: your waiting list is full.")).toBeTruthy();
  expect(await screen.findByText("queued: 0")).toBeTruthy();
});

test("the refusal says the reason for each kind, and counts each", () => {
  expect(droppedMessage(["QUOTA_EXCEEDED"])).toBe(
    "1 reel you shared offline didn't save: your waiting list is full.",
  );
  expect(droppedMessage(["BAD_URL"])).toBe("1 share had no reel link, so nothing was saved.");
  expect(droppedMessage(["BAD_URL", "BAD_URL"])).toBe("2 shares had no reel link, so nothing was saved.");
  expect(droppedMessage(["QUOTA_EXCEEDED", "QUOTA_EXCEEDED", "BAD_URL"])).toBe(
    "2 reels you shared offline didn't save: your waiting list is full. 1 share had no reel link, so nothing was saved.",
  );
});

test("other refusals are not called a missing link", () => {
  expect(droppedMessage(["TOO_LARGE"])).toBe("1 share was too long to save.");
  expect(droppedMessage(["TOO_LARGE", "TOO_LARGE"])).toBe("2 shares were too long to save.");
  expect(droppedMessage(["BAD_REQUEST"])).toBe("Lately couldn't save 1 reel you shared offline.");
  expect(droppedMessage(["NOT_FOUND", "BAD_REQUEST"])).toBe("Lately couldn't save 2 reels you shared offline.");
  expect(droppedMessage(["BAD_URL", "TOO_LARGE", "NOT_FOUND"])).toBe(
    "1 share had no reel link, so nothing was saved. 1 share was too long to save. Lately couldn't save 1 reel you shared offline.",
  );
});

test("a queued share refused as too long says so in the toast", async () => {
  const queueStore = createMemoryStore();
  await enqueueSave(queueStore, KEY, LINK);
  const api = demoApi();
  jest.spyOn(api, "createSave").mockRejectedValueOnce(new ApiError("TOO_LARGE", 413));
  await renderWithProviders(<Probe />, { api, queueStore });
  expect(await screen.findByText("1 share was too long to save.")).toBeTruthy();
  expect(screen.queryByText(/no reel link/)).toBeNull();
});

test("a share past the month's free saves is kept as waiting, and the toast says so (#56)", async () => {
  const queueStore = createMemoryStore();
  await enqueueSave(queueStore, KEY, LINK);
  const api = demoApi();
  jest.spyOn(api, "createSave").mockResolvedValueOnce({ reel_id: "w1", deduped: false, status: "waiting" });
  await renderWithProviders(<Probe />, { api, queueStore });
  expect(await screen.findByText("Kept 1 reel you shared offline. It waits for next month's free saves.")).toBeTruthy();
  expect(await screen.findByText("queued: 0")).toBeTruthy();
});

test("the saved toast counts the ones that wait apart", () => {
  expect(savedMessage(2, 0)).toBe("Saved 2 reels you shared offline");
  expect(savedMessage(0, 2)).toBe("Kept 2 reels you shared offline. They wait for next month's free saves.");
  expect(savedMessage(1, 1)).toBe("Saved 2 reels you shared offline. 1 waits for next month's free saves.");
  expect(savedMessage(1, 3)).toBe("Saved 4 reels you shared offline. 3 wait for next month's free saves.");
});
