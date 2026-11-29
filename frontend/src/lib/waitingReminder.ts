// "Your waiting reels are ready" on the 1st (#56). Lately has no push service yet (#49), so this
// is a notification the phone schedules for itself: whenever the app sees the person's waiting
// saves (Home loads /me), it (re)schedules one for 9:00 on the day they become cards. It needs
// no server or Firebase setup, but it only knows what the app last saw: a reel that went to
// waiting by Instagram DM since the app was last opened isn't counted, and a phone that never
// opens the app before the 1st gets nothing.
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";

import type { Me } from "../api/contract";
import { readJson, writeJson, type KeyValueStore } from "./storage";

export const REMINDER_ID = "lately.waiting-ready";
const CHANNEL = "reminders";
/** Asked once: a "no" is not asked again. */
const ASKED_KEY = "lately.notifications-asked";
/** The local hour the reminder shows on the 1st (the server makes the cards from 00:00 UTC). */
export const REMINDER_HOUR = 9;

/** "Your 7 waiting reels are ready." / "20 of your 25 waiting reels are ready." */
export function reminderBody(waiting: number, limit: number): string {
  const ready = Math.min(waiting, limit);
  if (ready === waiting) return waiting === 1 ? "Your waiting reel is ready." : `Your ${waiting} waiting reels are ready.`;
  return `${ready} of your ${waiting} waiting reels are ready.`;
}

/** 9:00 local time on the day the free saves reset (Me.resets_on, "YYYY-MM-DD"). */
export function reminderDate(resetsOn: string): Date {
  const [y, m, d] = resetsOn.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d, REMINDER_HOUR, 0, 0, 0);
}

type Plan = Pick<Me, "plan" | "saves_limit" | "resets_on" | "waiting_count">;

/**
 * Brings the scheduled reminder in line with `me`: one reminder while a free account has waiting
 * saves, none otherwise (Pro makes them cards at once). Asks for notification permission the
 * first time there is something to remind about, and never again after a no. Never throws.
 */
export async function syncWaitingReminder(me: Plan, store: KeyValueStore, now = Date.now()): Promise<"scheduled" | "cleared" | "skipped"> {
  if (Platform.OS === "web") return "skipped";
  try {
    await Notifications.cancelScheduledNotificationAsync(REMINDER_ID);
    const waiting = me.waiting_count ?? 0;
    const when = reminderDate(me.resets_on);
    if (me.plan !== "free" || waiting === 0 || when.getTime() <= now) return "cleared";
    let { granted, canAskAgain } = await Notifications.getPermissionsAsync();
    if (!granted && canAskAgain && !(await readJson<boolean>(store, ASKED_KEY, false))) {
      await writeJson(store, ASKED_KEY, true);
      ({ granted } = await Notifications.requestPermissionsAsync());
    }
    if (!granted) return "skipped";
    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync(CHANNEL, {
        name: "Reminders",
        importance: Notifications.AndroidImportance.DEFAULT,
      });
    }
    await Notifications.scheduleNotificationAsync({
      identifier: REMINDER_ID,
      content: { title: "Lately", body: reminderBody(waiting, me.saves_limit), data: { url: "/waiting" } },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: when, channelId: CHANNEL },
    });
    return "scheduled";
  } catch {
    // A reminder is a nicety: no permission API, a store error or a scheduling failure is not
    // worth bothering the person about.
    return "skipped";
  }
}
