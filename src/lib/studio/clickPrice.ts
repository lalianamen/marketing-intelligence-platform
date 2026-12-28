import { tk } from "../i18n";
import type { SearchGoal } from "./searchAds";
import { AGE_GROUP_IDS, INCOME_GROUP_IDS, type SearchFine } from "./searchFine";

// A rough forecast of the price of one click in Google Search. Google gives no forecast at our access
// level, so it starts from a real number: the account's own clicks when there are enough of them,
// otherwise the published US median of the trade. What each setting adds is OUR assumption (there is no
// public data on it), kept small, shown line by line, and the result is a range, never one exact price.

/** WordStream by LocaliQ, "Google Ads Benchmarks 2026": medians of 13,474 US search campaigns, April 2025 – March 2026, USD. */
export const PRICE_SOURCE = "https://www.wordstream.com/blog/2026-google-ads-benchmarks";

export const TRADES = {
  all: { label: tk("Not sure: average of all trades"), price: 5.42 },
  home: { label: tk("Home services: repair, heating, plumbing"), price: 8.33 },
  education: { label: tk("Education and courses"), price: 4.81 },
  auto_repair: { label: tk("Car repair, body shop, parts"), price: 4.35 },
  auto_sale: { label: tk("Car sales"), price: 2.27 },
  legal: { label: tk("Lawyers"), price: 9.87 },
  dental: { label: tk("Dentists"), price: 8.0 },
  medical: { label: tk("Doctors and clinics"), price: 4.76 },
  health: { label: tk("Health and fitness"), price: 6.17 },
  beauty: { label: tk("Beauty and personal care"), price: 4.62 },
  personal: { label: tk("Personal services"), price: 7.17 },
  business: { label: tk("Services for businesses"), price: 5.87 },
  industrial: { label: tk("Industry and equipment"), price: 5.87 },
  jobs: { label: tk("Jobs and hiring"), price: 5.81 },
  finance: { label: tk("Finance and insurance"), price: 3.39 },
  real_estate: { label: tk("Real estate"), price: 3.22 },
  restaurants: { label: tk("Restaurants and food"), price: 2.05 },
  travel: { label: tk("Travel"), price: 2.14 },
  furniture: { label: tk("Furniture"), price: 3.97 },
  clothes: { label: tk("Clothes and jewelry"), price: 4.44 },
  shopping: { label: tk("Shops and gifts"), price: 4.14 },
  sport: { label: tk("Sport and recreation"), price: 2.77 },
  arts: { label: tk("Arts and entertainment"), price: 1.63 },
  pets: { label: tk("Pets"), price: 4.06 },
} as const;
export type TradeId = keyof typeof TRADES;
export const TRADE_IDS = Object.keys(TRADES) as TradeId[];
export const isTrade = (v: unknown): v is TradeId => typeof v === "string" && Object.hasOwn(TRADES, v);

/** What the account's own search ads paid lately. */
export interface OwnPrice {
  clicks: number;
  price: number;
}
/** Fewer clicks than this say little about the price. */
export const OWN_CLICKS_MIN = 30;

export interface PriceInput {
  trade: TradeId;
  own: OwnPrice | null;
  goal: SearchGoal;
  match: "PHRASE" | "EXACT";
  area: string;
  hours: boolean;
  fine: SearchFine;
  /** The person's limit for one click; 0 = none. */
  maxClick: number;
  budget: number;
}

export interface PriceForecast {
  low: number;
  high: number;
  from: "own" | "trade";
  /** Each setting that moves the price, in percent. */
  steps: { text: string; percent: number }[];
  /** The limit is below the usual price: the ad will be shown rarely. */
  limitTooLow: boolean;
  /** Clicks a day the budget buys; null without a budget. */
  clicks: { from: number; to: number } | null;
}

export function forecastClick(x: PriceInput): PriceForecast {
  const own = x.own && x.own.clicks >= OWN_CLICKS_MIN && x.own.price > 0 ? x.own.price : null;
  const steps: PriceForecast["steps"] = [];
  const add = (on: boolean, text: string, percent: number) => on && steps.push({ text, percent });
  const cut = (all: number, left: number, most: number) => Math.max(1, Math.round((most * (all - left)) / (all - 1)));
  add(x.goal === "calls", tk("Goal: calls"), 10);
  add(x.goal === "conversions", tk("Goal: sign-ups and purchases"), 25);
  add(x.area === "la_radius" || x.area === "los_angeles", tk("Big city"), 15);
  add(x.match === "EXACT", tk("Only these phrases"), 10);
  add(x.fine.ages.length < AGE_GROUP_IDS.length, tk("Not all ages"), cut(AGE_GROUP_IDS.length, x.fine.ages.length, 15));
  add(x.fine.gender !== "all", tk("One gender"), 10);
  add(x.fine.incomes.length < INCOME_GROUP_IDS.length, tk("Not all incomes"), cut(INCOME_GROUP_IDS.length, x.fine.incomes.length, 20));
  add(x.fine.devices === "desktop", tk("Computers only"), 5);
  add(x.fine.interests.length > 0, tk("Only people with chosen interests"), 15);
  add(x.hours, tk("Only chosen hours"), 5);
  add(x.fine.partners, tk("Partner sites too"), -5);
  const mid = steps.reduce((p, s) => p * (1 + s.percent / 100), own ?? TRADES[x.trade].price);
  let low = mid * (own ? 0.8 : 0.65);
  let high = mid * (own ? 1.25 : 1.5);
  const limit = x.goal === "conversions" ? 0 : x.maxClick;
  const limitTooLow = limit > 0 && limit < low;
  if (limit > 0) {
    high = Math.min(high, limit);
    low = Math.min(low, high);
  }
  const clicks = x.budget > 0 ? { from: Math.floor(x.budget / high), to: Math.floor(x.budget / low) } : null;
  return { low, high, from: own ? "own" : "trade", steps, limitTooLow, clicks };
}
