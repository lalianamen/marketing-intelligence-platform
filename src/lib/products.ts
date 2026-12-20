// Products page: one row per product and sales channel, added up over a period, plus the totals
// per channel. Client-safe (types and pure helpers only).

export const STORE_PROVIDERS = ["amazon_seller", "shopify", "walmart_seller", "ebay", "etsy", "mirakl", "woocommerce"] as const;
export type StoreProviderId = (typeof STORE_PROVIDERS)[number];

export interface ProductRow {
  channel: string;
  sku: string;
  product: string;
  units: number;
  orders: number;
  sales: number;
  refunds: number;
}

export interface ChannelTotal {
  channel: string;
  units: number;
  sales: number;
  refunds: number;
  products: number;
}

/** One product on Google (Merchant Center): free listings and Shopping ads. */
export interface GoogleProductRow {
  sku: string;
  product: string;
  freeImpressions: number;
  freeClicks: number;
  adImpressions: number;
  adClicks: number;
}

export interface ProductsData {
  status: "ok" | "no_dataset" | "preparing" | "no_stores";
  range: { from: string; to: string };
  rows: ProductRow[];
  /** Merchant Center numbers per product (empty without a Merchant Center connection). */
  google: GoogleProductRow[];
  channels: ChannelTotal[];
  currency: string | null;
  truncated: boolean;
}

/** Same product on one channel stays one row even when its name changed during the period. */
export function mergeProductRows(raw: { keys: string[]; values: number[] }[]): ProductRow[] {
  const out = new Map<string, ProductRow>();
  for (const r of raw) {
    const [channel = "", sku = "", product = ""] = r.keys;
    if (!sku && !product) continue;
    const [units = 0, orders = 0, sales = 0, refunds = 0] = r.values;
    const key = `${channel.toLowerCase()}|${(sku || product).toLowerCase()}`;
    const row = out.get(key) ?? { channel, sku, product: product || sku, units: 0, orders: 0, sales: 0, refunds: 0 };
    row.units += units;
    row.orders += orders;
    row.sales += sales;
    row.refunds += refunds;
    out.set(key, row);
  }
  return [...out.values()].map((r) => ({ ...r, sales: Math.round(r.sales * 100) / 100, refunds: Math.round(r.refunds * 100) / 100 }));
}

export function channelTotals(rows: ProductRow[]): ChannelTotal[] {
  const out = new Map<string, ChannelTotal>();
  for (const r of rows) {
    const c = out.get(r.channel) ?? { channel: r.channel, units: 0, sales: 0, refunds: 0, products: 0 };
    c.units += r.units;
    c.sales += r.sales;
    c.refunds += r.refunds;
    c.products++;
    out.set(r.channel, c);
  }
  return [...out.values()].sort((a, b) => b.sales - a.sales);
}

export type ProductSort = "net" | "units" | "refunds" | "refund_rate";

export function sortProducts(rows: ProductRow[], sort: ProductSort): ProductRow[] {
  const net = (r: ProductRow) => r.sales - r.refunds;
  const rate = (r: ProductRow) => (r.sales > 0 ? r.refunds / r.sales : 0);
  const key = sort === "units" ? (r: ProductRow) => r.units : sort === "refunds" ? (r: ProductRow) => r.refunds : sort === "refund_rate" ? rate : net;
  return [...rows].sort((a, b) => key(b) - key(a) || net(b) - net(a));
}

/** The same product (by SKU) sold on several channels: where it sells best. */
export function crossChannel(rows: ProductRow[]): { sku: string; product: string; channels: { channel: string; net: number; units: number }[] }[] {
  const by = new Map<string, { sku: string; product: string; channels: { channel: string; net: number; units: number }[] }>();
  for (const r of rows) {
    if (!r.sku) continue;
    const k = r.sku.toLowerCase();
    const e = by.get(k) ?? { sku: r.sku, product: r.product, channels: [] };
    e.channels.push({ channel: r.channel, net: r.sales - r.refunds, units: r.units });
    by.set(k, e);
  }
  return [...by.values()].filter((e) => e.channels.length > 1).map((e) => ({ ...e, channels: e.channels.sort((a, b) => b.net - a.net) }));
}

/** Merchant Center rows (channel, sku, product → impressions, clicks) → one row per product. */
export function mergeGoogleRows(raw: { keys: string[]; values: number[] }[]): GoogleProductRow[] {
  const out = new Map<string, GoogleProductRow>();
  for (const r of raw) {
    const [channel = "", sku = "", product = ""] = r.keys;
    if (!sku && !product) continue;
    const [impressions = 0, clicks = 0] = r.values;
    const key = (sku || product).toLowerCase();
    const row = out.get(key) ?? { sku, product: product || sku, freeImpressions: 0, freeClicks: 0, adImpressions: 0, adClicks: 0 };
    if (/ads/i.test(channel)) {
      row.adImpressions += impressions;
      row.adClicks += clicks;
    } else {
      row.freeImpressions += impressions;
      row.freeClicks += clicks;
    }
    out.set(key, row);
  }
  return [...out.values()].sort((a, b) => b.freeClicks + b.adClicks - (a.freeClicks + a.adClicks) || b.freeImpressions - a.freeImpressions);
}

/** Units sold of each SKU over all stores (to put next to Google clicks). */
export function unitsBySku(rows: ProductRow[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) if (r.sku) out.set(r.sku.toLowerCase(), (out.get(r.sku.toLowerCase()) ?? 0) + r.units);
  return out;
}
