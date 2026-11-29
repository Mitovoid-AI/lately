// Waiting saves (#56): past the free plan's monthly limit a reel is kept but not made into a
// card until the month's free saves allow it (starred first, then oldest), or at once with Pro.
// One wording for the save sheet, the Home banner and the Waiting list.
import { countOf } from "./counts";
import { shortDate } from "./dates";

/** "on Dec 1", or a general phrase while the date isn't known yet. */
export function readyWhen(resetsOn: string | null | undefined): string {
  return resetsOn ? `on ${shortDate(resetsOn)}` : "at the start of next month";
}

/** The save sheet after a reel was kept as waiting. */
export function waitingBody(limit: number, resetsOn: string | null | undefined): string {
  return (
    `You've used this month's ${limit} free saves, so Lately kept the link but hasn't made a card yet. ` +
    `It becomes one ${readyWhen(resetsOn)}, or right away with Pro.`
  );
}

/** Home's banner: "7 reels waiting". */
export const waitingTitle = (count: number) => `${countOf(count, "reel")} waiting`;

/** Under it: when they become cards. On a paid plan they are being made right now. */
export function waitingSubtitle(resetsOn: string | null | undefined, paid: boolean): string {
  return paid ? "They're becoming cards now." : `They'll become cards ${readyWhen(resetsOn)}, or now with Pro.`;
}
