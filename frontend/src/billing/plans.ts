// The plans as people read them: stand-in prices, the savings pill, and the button and
// disclosure copy. Pure functions over PlanOffer, so the paywall and its tests share them.
import type { Me } from "../api/contract";
import { countOf } from "../lib/counts";
import type { PlanOffer } from "./types";

/**
 * Saves a month on each plan (#60), as the server's monthly_save_limit() has them (0023). The
 * free number is only the default: /me's saves_limit is the real one for the person.
 */
export const MONTHLY_SAVES = { free: 20, pro: 500, max: 2000 } as const satisfies Record<Me["plan"], number>;

/**
 * The launch prices (US) with the 7-day yearly trial. Demo mode and builds without a store
 * show these: they can't ask Google Play, and nothing here ever charges anyone.
 */
export const FALLBACK_PLANS: PlanOffer[] = [
  { id: "yearly", price: "$39.99", amount: 39.99, currency: "USD", period: "year", perMonth: "$3.33", trialDays: 7 },
  { id: "monthly", price: "$4.99", amount: 4.99, currency: "USD", period: "month", perMonth: null, trialDays: null },
];

/** "Save 33%": what a year costs against twelve months, rounded down; null when it can't be worked out honestly. */
export function savingsPercent(yearly: PlanOffer, monthly: PlanOffer): number | null {
  if (yearly.currency !== monthly.currency || yearly.amount <= 0 || monthly.amount <= 0) return null;
  const pct = Math.floor((1 - yearly.amount / (monthly.amount * 12)) * 100 + 1e-9);
  return pct > 0 ? pct : null;
}

/** "$39.99" for an amount the store gave only as a number. */
export function formatMoney(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
}

/**
 * "$0.11": a yearly price spread over its days (PAY-4), in the store's currency, rounded up to
 * the currency's smallest unit so it never reads cheaper than it is. Null for other periods.
 */
export function perDay(plan: PlanOffer): string | null {
  if (plan.period !== "year" || plan.amount <= 0) return null;
  let digits = 2;
  try {
    digits = new Intl.NumberFormat("en-US", { style: "currency", currency: plan.currency }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    // An unknown currency code: formatMoney prints it as "0.11 XYZ", two decimals.
  }
  const unit = 10 ** digits;
  return formatMoney(Math.ceil((plan.amount / 365) * unit - 1e-9) / unit, plan.currency);
}

export const planName = (plan: PlanOffer) => (plan.id === "yearly" ? "Yearly" : "Monthly");

/** "$39.99/year" */
export const priceLine = (plan: PlanOffer) => `${plan.price}/${plan.period}`;

/** "7 days free" */
export const trialLabel = (days: number) => `${countOf(days, "day")} free`;

/** The one line above the button: what happens at the end of any trial, and what it costs. "7 days free, then $39.99 a year" */
export function priceSummary(plan: PlanOffer): string {
  const cost = `${plan.price} a ${plan.period}`;
  return plan.trialDays ? `${trialLabel(plan.trialDays)}, then ${cost}` : `Billed ${cost}`;
}

/** The button under the picker. */
export function ctaLabel(plan: PlanOffer): string {
  return plan.trialDays ? `Try ${trialLabel(plan.trialDays)}` : `Subscribe for ${priceLine(plan)}`;
}

/** Google Play has the payment but the server (which enforces the limit) still reads the account as free. Short enough for a toast. */
export const PRO_CONFIRMING = "Purchase confirmed. Pro turns on in a minute.";

/** The auto-renewal disclosure Google Play's subscription policy wants beside the button. */
export function disclosure(plan: PlanOffer): string {
  const cost = `${plan.price} a ${plan.period}`;
  const terms = "Renews automatically until you cancel. Cancel anytime in Google Play > Subscriptions.";
  return plan.trialDays ? `Free for ${countOf(plan.trialDays, "day")}, then ${cost}. ${terms}` : `${cost}. ${terms}`;
}
