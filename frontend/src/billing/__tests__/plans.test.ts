import {
  ctaLabel,
  disclosure,
  FALLBACK_PLANS,
  formatMoney,
  perDay,
  planName,
  priceLine,
  priceSummary,
  PRO_CONFIRMING,
  savingsPercent,
  trialLabel,
} from "../plans";
import type { PlanOffer } from "../types";

const [yearly, monthly] = FALLBACK_PLANS;
const plan = (o: Partial<PlanOffer>): PlanOffer => ({ ...yearly, ...o });

test("the stand-in plans are the launch prices: $39.99 a year with a 7-day trial, $4.99 a month (#60)", () => {
  expect(FALLBACK_PLANS.map((p) => [p.id, p.price, p.trialDays])).toEqual([
    ["yearly", "$39.99", 7],
    ["monthly", "$4.99", null],
  ]);
  expect(yearly.perMonth).toBe("$3.33");
});

test("the savings pill is the real saving, rounded down", () => {
  expect(savingsPercent(yearly, monthly)).toBe(33); // 39.99 vs 12 x 4.99 = 59.88 -> 33.22%
  expect(savingsPercent(plan({ amount: 24, currency: "EUR" }), plan({ id: "monthly", amount: 4, currency: "EUR" }))).toBe(50);
});

test("no pill when the saving can't be worked out honestly", () => {
  expect(savingsPercent(plan({ currency: "EUR" }), monthly)).toBeNull(); // two currencies
  expect(savingsPercent(plan({ amount: 0 }), monthly)).toBeNull();
  expect(savingsPercent(yearly, plan({ id: "monthly", amount: 0 }))).toBeNull();
  expect(savingsPercent(plan({ amount: 70 }), monthly)).toBeNull(); // the year costs more
  expect(savingsPercent(plan({ amount: 59.87 }), monthly)).toBeNull(); // under 1%: not worth a pill
});

test("button and disclosure copy follow the plan", () => {
  expect(ctaLabel(yearly)).toBe("Try 7 days free");
  expect(ctaLabel(monthly)).toBe("Subscribe for $4.99/month");
  expect(ctaLabel(plan({ trialDays: null }))).toBe("Subscribe for $39.99/year");
  expect(ctaLabel(plan({ trialDays: 1 }))).toBe("Try 1 day free");
  expect(disclosure(yearly)).toBe(
    "Free for 7 days, then $39.99 a year. Renews automatically until you cancel. Cancel anytime in Google Play > Subscriptions.",
  );
  expect(disclosure(monthly)).toBe(
    "$4.99 a month. Renews automatically until you cancel. Cancel anytime in Google Play > Subscriptions.",
  );
  expect(disclosure(plan({ trialDays: null }))).toMatch(/^\$39\.99 a year\. Renews automatically/);
});

test("the line above the button gives the trial and the price in one breath", () => {
  expect(priceSummary(yearly)).toBe("7 days free, then $39.99 a year");
  expect(priceSummary(monthly)).toBe("Billed $4.99 a month");
  expect(priceSummary(plan({ trialDays: null }))).toBe("Billed $39.99 a year");
  expect(priceSummary(plan({ trialDays: 1 }))).toBe("1 day free, then $39.99 a year");
});

test("the Pro-is-turning-on message is short enough for a toast", () => {
  expect(PRO_CONFIRMING).toBe("Purchase confirmed. Pro turns on in a minute.");
  expect(PRO_CONFIRMING.length).toBeLessThanOrEqual(50);
});

test("small helpers", () => {
  expect([planName(yearly), planName(monthly)]).toEqual(["Yearly", "Monthly"]);
  expect(priceLine(yearly)).toBe("$39.99/year");
  expect(trialLabel(7)).toBe("7 days free");
  expect(formatMoney(2.5, "USD")).toBe("$2.50");
  expect(formatMoney(2.5, "not-a-currency")).toBe("2.50 not-a-currency");
});

test("perDay spreads a yearly price over 365 days, rounded up, in the store's currency", () => {
  expect(perDay(yearly)).toBe("$0.11");
  // Exactly a cent a day stays a cent; a hair over rounds up, never down.
  expect(perDay({ ...yearly, amount: 3.65 })).toBe("$0.01");
  expect(perDay({ ...yearly, amount: 3.66 })).toBe("$0.02");
  // Yen has no minor unit: whole yen, rounded up.
  expect(perDay({ ...yearly, amount: 5000, currency: "JPY" })).toBe("¥14");
  expect(perDay({ ...yearly, amount: 1499, currency: "INR" })).toBe("₹4.11");
  expect(perDay(monthly)).toBeNull();
  expect(perDay({ ...yearly, amount: 0 })).toBeNull();
});
