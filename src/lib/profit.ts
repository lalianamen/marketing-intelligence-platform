import type { ProductRow } from "./products";
import { tk } from "./i18n";

// Profit per product = net sales − marketplace fees − cost of the units − shipping − its share of ads.
// Fees are estimates from each marketplace's usual rate; the seller can change them to their plan.

export interface FeeRate {
  /** Percent of the sale. */
  pct: number;
  /** Fixed money per order. */
  perOrder: number;
}

/** Usual US rates (2026), most categories. The seller changes them on the Profit page. */
export const DEFAULT_FEES: Record<string, FeeRate & { note: string }> = {
  ebay: { pct: 13.6, perOrder: 0.4, note: tk("Final value fee, most categories") },
  etsy: { pct: 9.5, perOrder: 0.45, note: tk("6.5% transaction + 3% payment + $0.25, plus $0.20 listing") },
  amazon_seller: { pct: 15, perOrder: 0, note: tk("Referral fee, most categories (FBA fees not included)") },
  walmart_seller: { pct: 15, perOrder: 0, note: tk("Referral fee, most categories") },
  mirakl: { pct: 15, perOrder: 0, note: tk("Commission set by each marketplace (Home Depot, Lowe's…)") },
  shopify: { pct: 2.9, perOrder: 0.3, note: tk("Shopify Payments, Basic plan (no marketplace fee)") },
  woocommerce: { pct: 2.9, perOrder: 0.3, note: tk("Card payments (Stripe / WooPayments)") },
};

export interface UnitCost {
  unitCost: number | null;
  shipCost: number | null;
}

export interface ProfitRow {
  sku: string;
  product: string;
  channels: string[];
  units: number;
  orders: number;
  net: number;
  fees: number;
  cost: number;
  shipping: number;
  ads: number;
  profit: number;
  /** Profit ÷ net sales, %; null without sales. */
  margin: number | null;
  /** The unit cost is not set: profit is shown without it. */
  noCost: boolean;
}

export const skuKey = (sku: string) => sku.trim().toLowerCase().slice(0, 200);
const r2 = (n: number) => Math.round(n * 100) / 100;

export function feeFor(channel: string, rates: Record<string, FeeRate>): FeeRate {
  return rates[channel] ?? DEFAULT_FEES[channel] ?? { pct: 0, perOrder: 0 };
}

/**
 * Store rows (one per channel and SKU) → one profit row per SKU. Ad spend for the period is split
 * over the products by their share of net sales.
 */
export function profitRows(rows: ProductRow[], costs: Map<string, UnitCost>, rates: Record<string, FeeRate>, adSpend: number): ProfitRow[] {
  const by = new Map<string, ProfitRow>();
  for (const r of rows) {
    const k = skuKey(r.sku || r.product);
    if (!k) continue;
    const fee = feeFor(r.channel, rates);
    const x = by.get(k) ?? { sku: r.sku || r.product, product: r.product, channels: [], units: 0, orders: 0, net: 0, fees: 0, cost: 0, shipping: 0, ads: 0, profit: 0, margin: null, noCost: false };
    if (!x.channels.includes(r.channel)) x.channels.push(r.channel);
    x.units += r.units;
    x.orders += r.orders;
    x.net += r.sales - r.refunds;
    x.fees += (r.sales * fee.pct) / 100 + r.orders * fee.perOrder;
    if (!x.product && r.product) x.product = r.product;
    by.set(k, x);
  }
  const out = [...by.entries()].map(([k, x]) => {
    const c = costs.get(k);
    x.cost = (c?.unitCost ?? 0) * x.units;
    x.shipping = (c?.shipCost ?? 0) * x.units;
    x.noCost = c?.unitCost === null || c?.unitCost === undefined;
    return x;
  });
  const totalNet = out.reduce((s, x) => s + Math.max(0, x.net), 0);
  for (const x of out) {
    x.ads = totalNet > 0 ? (adSpend * Math.max(0, x.net)) / totalNet : 0;
    x.profit = x.net - x.fees - x.cost - x.shipping - x.ads;
    x.margin = x.net > 0 ? Math.round((x.profit / x.net) * 1000) / 10 : null;
    for (const f of ["net", "fees", "cost", "shipping", "ads", "profit"] as const) x[f] = r2(x[f]);
  }
  return out.sort((a, b) => b.profit - a.profit);
}

/** "12.50" / "$12,50" / "" → number or null. */
export function parseMoney(v: string): number | null {
  const s = v.trim().replace(/[$\s]/g, "").replace(",", ".");
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 && n < 1e9 ? r2(n) : null;
}
