import { runDays } from "./adOutcome";

// A rough forecast for the Meta ad form: how many people will see the ad for this budget and these
// dates. Meta itself stopped giving one (the daily_outcomes_curve field of delivery_estimate was removed
// for every API version by 2026-10-27), so it is counted from the price of 1000 views.

/** What 1000 views cost, in the ad account's currency. */
export interface ViewPrice {
  from: number;
  to: number;
}

/**
 * Median price of 1000 views on Facebook in the US: the cheapest and the dearest month from
 * December 2025 to December 2026 (superads.ai, over $3B of ad spend). Checked 2026-12-28.
 */
export const US_VIEW_PRICE: ViewPrice = { from: 19, to: 30 };

/** Fewer views than this say nothing about the account's usual price. */
const ENOUGH_VIEWS = 5000;
/** How far the next ad's price may be from the account's usual one. */
const SPREAD = 0.3;
/** Without an end date the forecast is for a month. */
const OPEN_DAYS = 30;

/** The account's own price of 1000 views; null while it has shown too little. */
export function ownViewPrice(spend: number, views: number): ViewPrice | null {
  if (!(spend > 0) || !(views >= ENOUGH_VIEWS)) return null;
  const price = (spend / views) * 1000;
  return { from: price * (1 - SPREAD), to: price * (1 + SPREAD) };
}

export interface ReachInput {
  budget: number;
  budgetType: "daily" | "total";
  /** YYYY-MM-DD, or "" when not set. */
  start: string;
  end: string;
  currency: string | null;
  own: ViewPrice | null;
  /** Everyone who fits the settings, when already counted: no more people than that can see the ad. */
  audience: number | null;
}

export type ReachForecast =
  | { ok: false; need: "budget" | "end" | "price" }
  | { ok: true; spend: number; days: number; open: boolean; own: boolean; price: ViewPrice; views: ViewPrice; people: ViewPrice };

export function reachForecast(x: ReachInput): ReachForecast {
  if (!(x.budget > 0)) return { ok: false, need: "budget" };
  const run = runDays(x.start, x.end);
  if (x.budgetType === "total" && run <= 0) return { ok: false, need: "end" };
  const price = x.own ?? (x.currency === "USD" ? US_VIEW_PRICE : null);
  if (!price) return { ok: false, need: "price" };
  const days = run > 0 ? run : OPEN_DAYS;
  const spend = x.budgetType === "total" ? x.budget : x.budget * days;
  const views = { from: (spend / price.to) * 1000, to: (spend / price.from) * 1000 };
  // Our assumption, not Meta's figure: in a week one person sees the ad 1–2 times, and the longer it runs, the more often.
  const weeks = days / 7;
  const cap = (n: number) => (x.audience ? Math.min(n, x.audience) : n);
  const people = { from: cap(views.from / (1.5 + 0.35 * weeks)), to: cap(views.to / (1 + 0.1 * weeks)) };
  return { ok: true, spend, days, open: run <= 0, own: Boolean(x.own), price, views: rough(views), people: rough(people) };
}

/** Two leading digits: more would look exact. */
const round2 = (n: number) => (n < 10 ? Math.round(n) : Number(n.toPrecision(2)));
const rough = (r: ViewPrice): ViewPrice => ({ from: round2(r.from), to: round2(r.to) });
