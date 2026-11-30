import * as Notifications from "expo-notifications";

import { createMemoryStore } from "../../test/memoryStore";
import { REMINDER_HOUR, REMINDER_ID, reminderBody, reminderDate, syncWaitingReminder } from "../waitingReminder";

const N = Notifications as unknown as {
  getPermissionsAsync: jest.Mock;
  requestPermissionsAsync: jest.Mock;
  cancelScheduledNotificationAsync: jest.Mock;
  scheduleNotificationAsync: jest.Mock;
  setNotificationChannelAsync: jest.Mock;
};

const NOW = Date.UTC(2026, 10, 20, 12);
const FREE = { plan: "free" as const, saves_limit: 20, resets_on: "2026-12-01", waiting_count: 7 };

beforeEach(() => {
  jest.clearAllMocks();
  N.getPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true });
});

test("the reminder says how many waiting reels became cards", () => {
  expect(reminderBody(7, 20)).toBe("Your 7 waiting reels are ready.");
  expect(reminderBody(1, 20)).toBe("Your waiting reel is ready.");
  expect(reminderBody(25, 20)).toBe("20 of your 25 waiting reels are ready.");
});

test("it is set for 9:00 on the day the month's saves reset, local time", () => {
  const d = reminderDate("2026-12-01");
  expect([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()]).toEqual([2026, 11, 1, REMINDER_HOUR]);
});

test("a free account with waiting reels gets one reminder for the 1st", async () => {
  expect(await syncWaitingReminder(FREE, createMemoryStore(), NOW)).toBe("scheduled");
  expect(N.cancelScheduledNotificationAsync).toHaveBeenCalledWith(REMINDER_ID);
  expect(N.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
  const req = N.scheduleNotificationAsync.mock.calls[0][0];
  expect(req.identifier).toBe(REMINDER_ID);
  expect(req.content.body).toBe("Your 7 waiting reels are ready.");
  expect(req.trigger.date).toEqual(reminderDate("2026-12-01"));
});

test("nothing waiting: the reminder is cleared", async () => {
  expect(await syncWaitingReminder({ ...FREE, waiting_count: 0 }, createMemoryStore(), NOW)).toBe("cleared");
  expect(N.cancelScheduledNotificationAsync).toHaveBeenCalledWith(REMINDER_ID);
  expect(N.scheduleNotificationAsync).not.toHaveBeenCalled();
});

test("a paid plan past its own limit has waiting reels too, and gets the reminder (#60)", async () => {
  const pro = { ...FREE, plan: "pro" as const, saves_limit: 500 };
  expect(await syncWaitingReminder(pro, createMemoryStore(), NOW)).toBe("scheduled");
  expect(N.scheduleNotificationAsync.mock.calls[0][0].content.body).toBe("Your 7 waiting reels are ready.");
});

test("permission is asked once; after a no nothing is scheduled and it is not asked again", async () => {
  N.getPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: true });
  N.requestPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: true });
  const store = createMemoryStore();
  expect(await syncWaitingReminder(FREE, store, NOW)).toBe("skipped");
  expect(await syncWaitingReminder(FREE, store, NOW)).toBe("skipped");
  expect(N.requestPermissionsAsync).toHaveBeenCalledTimes(1);
  expect(N.scheduleNotificationAsync).not.toHaveBeenCalled();
});

test("a scheduling failure is swallowed", async () => {
  N.scheduleNotificationAsync.mockRejectedValueOnce(new Error("no alarms"));
  expect(await syncWaitingReminder(FREE, createMemoryStore(), NOW)).toBe("skipped");
});
