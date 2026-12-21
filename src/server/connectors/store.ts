import { localDate } from "../../lib/dates";
import type { FetchContext, ProviderDailyRecord } from "./types";

// Shared by the store and marketplace connectors (Shopify, WooCommerce, Amazon, Walmart, Mirakl):
// each turns its orders into the same order lines, and this file adds them up per day.
//   - Dashboard (one row per day): orders = conversions, net sales (sales − refunds) = billed revenue.
//   - The connector's table and the Products page (one row per day and product): units, orders,
//     sales, refunds, net sales. Never the buyer's name, address, email or phone.
// Refunds count on the order's day (as in "sales by order date"). Cancelled lines are left out.

export interface StoreLine {
  orderId: string;
  /** When the order was placed: ISO time or epoch milliseconds. */
  at: string | number;
  sku: string;
  title: string;
  units: number;
  /** Money for this line after discounts, without tax and shipping. */
  sales: number;
  /** Money given back for this line (positive number). */
  refunds: number;
  currency: string | null;
  cancelled?: boolean;
  /** The order's status at the store (shown in the all-orders list). */
  status?: string;
  /** Parcel tracking number (and carrier) when the store gives it. */
  tracking?: string;
}

export interface ProductDay {
  date: string;
  sku: string;
  title: string;
  units: number;
  orders: number;
  sales: number;
  refunds: number;
}

export interface StoreDay {
  date: string;
  orders: number;
  units: number;
  sales: number;
  refunds: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Day of an order in the company's time zone (null when the time is not readable). */
export function orderDay(at: string | number, tz: string): string | null {
  if (typeof at === "string" && /^\d{4}-\d{2}-\d{2}$/.test(at)) return at;
  const t = typeof at === "number" ? at : Date.parse(/[zZ]$|[+-]\d\d:?\d\d$/.test(at) ? at : `${at.replace(" ", "T")}Z`);
  if (!Number.isFinite(t)) return null;
  return localDate(new Date(t), tz);
}

/** Spreads an order-level refund over its lines by their share of the order's sales. */
export function spreadRefund(lines: StoreLine[], refund: number): void {
  if (!(refund > 0) || !lines.length) return;
  const total = lines.reduce((s, l) => s + Math.max(l.sales, 0), 0);
  lines.forEach((l) => {
    l.refunds += total > 0 ? (refund * Math.max(l.sales, 0)) / total : refund / lines.length;
  });
}

export function aggregateStore(lines: StoreLine[], window: { from: string; to: string }, tz: string): { days: StoreDay[]; products: ProductDay[]; currency: string | null; mixedCurrency: boolean } {
  const days = new Map<string, StoreDay & { ids: Set<string> }>();
  const products = new Map<string, ProductDay & { ids: Set<string> }>();
  const currencies = new Set<string>();
  for (const l of lines) {
    if (l.cancelled) continue;
    const date = orderDay(l.at, tz);
    if (!date || date < window.from || date > window.to) continue;
    if (l.currency) currencies.add(l.currency.toUpperCase());
    const d = days.get(date) ?? { date, orders: 0, units: 0, sales: 0, refunds: 0, ids: new Set<string>() };
    d.ids.add(l.orderId);
    d.units += l.units;
    d.sales += l.sales;
    d.refunds += l.refunds;
    days.set(date, d);
    const sku = (l.sku || l.title || "(no SKU)").trim().slice(0, 200);
    const key = `${date}|${sku.toLowerCase()}`;
    const p = products.get(key) ?? { date, sku, title: (l.title || sku).trim().slice(0, 300), units: 0, orders: 0, sales: 0, refunds: 0, ids: new Set<string>() };
    p.ids.add(l.orderId);
    p.units += l.units;
    p.sales += l.sales;
    p.refunds += l.refunds;
    products.set(key, p);
  }
  const currency = currencies.size ? [...currencies][0]! : null;
  return {
    days: [...days.values()].map(({ ids, ...d }) => ({ ...d, orders: ids.size, sales: round2(d.sales), refunds: round2(d.refunds) })),
    products: [...products.values()].map(({ ids, ...p }) => ({ ...p, orders: ids.size, sales: round2(p.sales), refunds: round2(p.refunds) })),
    currency,
    mixedCurrency: currencies.size > 1,
  };
}

const NO_METRICS = { impressions: null, clicks: null, spend: null, sessions: null, conversions: null, conversion_type: null, leads: null, attributed_revenue: null, billed_revenue: null };

/** Dashboard rows (one per day) and product rows (connector table + Products page). */
export function storeRecords(lines: StoreLine[], ctx: Pick<FetchContext, "window" | "companyTimezone" | "externalAccountId">, opts: { channel: string; accountName?: string | null }): { records: ProviderDailyRecord[]; notes: string[] } {
  const agg = aggregateStore(lines, ctx.window, ctx.companyTimezone);
  const records: ProviderDailyRecord[] = [];
  const base = { account_id: ctx.externalAccountId, account_name: opts.accountName ?? null, currency: agg.currency, timezone: ctx.companyTimezone };
  for (const d of agg.days) {
    records.push({
      ...base,
      date: d.date,
      campaign_id: "(store)",
      campaign_name: opts.channel,
      metrics: { ...NO_METRICS, conversions: d.orders, conversion_type: "csv_conversion", billed_revenue: round2(d.sales - d.refunds) },
      raw: {},
      role: "dashboard",
    });
  }
  for (const p of agg.products) {
    records.push({
      ...base,
      date: p.date,
      campaign_id: p.sku.toLowerCase(),
      campaign_name: p.title,
      metrics: NO_METRICS,
      raw: { date: p.date, channel: opts.channel, sku: p.sku, product: p.title, units: p.units, orders: p.orders, sales: p.sales, refunds: p.refunds, net_sales: round2(p.sales - p.refunds), currency: agg.currency },
      role: "table",
    });
  }
  const notes = agg.mixedCurrency ? ["Orders came in more than one currency; amounts are added up as they are, without converting."] : [];
  return { records, notes };
}

/** Number from a money string or number ("12.50", 12.5, "-3.00"); 0 when unreadable. */
export function money(v: unknown): number {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v.replace(/,/g, "")) : NaN;
  return Number.isFinite(n) ? n : 0;
}
