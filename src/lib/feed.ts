import type { CatalogProduct } from "./catalog";
import { tk } from "./i18n";

// Product feed for catalog ads. One file in the columns both Meta catalogs and Google Merchant
// Center read (id, title, description, availability, condition, price, link, image_link, brand…),
// so the same link feeds Facebook/Instagram shop ads, Google Shopping, TikTok and Pinterest.

export const FEED_COLUMNS = [
  "id", "title", "description", "availability", "condition", "price", "link", "image_link", "additional_image_link", "brand", "gtin", "mpn", "item_group_id", "shipping_weight",
] as const;

export interface FeedItem {
  product: CatalogProduct;
  /** Page on the seller's own site (or a marketplace listing) where the product can be bought. */
  link: string | null;
  images: string[];
}

export type FeedProblem = { sku: string; text: string };

const LINK_KEYS = ["link", "url", "producturl", "productlink", "pageurl", "website"];
const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");

/** The product's own page: an extra field "Link"/"URL", else a listing (own store first). */
export function productLink(p: CatalogProduct, listingUrls: { channel: string; url: string }[]): string | null {
  const own = Object.entries(p.attributes).find(([k, v]) => LINK_KEYS.includes(norm(k)) && /^https:\/\//i.test(v.trim()))?.[1]?.trim();
  if (own) return own;
  const order = ["shopify", "woocommerce", "etsy", "ebay"];
  const best = [...listingUrls].filter((l) => /^https:\/\//i.test(l.url)).sort((a, b) => order.indexOf(a.channel) - order.indexOf(b.channel))[0];
  return best?.url ?? null;
}

/** What a catalog would refuse, in plain words. Products with problems are left out of the file. */
export function feedProblems(i: FeedItem): string[] {
  const out: string[] = [];
  if (!i.link) out.push(tk("No product page link: add an extra field \"Link\" with the page address, or publish it on your store."));
  if (!i.images.length) out.push(tk("No photo."));
  if (i.product.price === null || !(i.product.price > 0)) out.push(tk("No price."));
  if (!i.product.title.trim()) out.push(tk("No title."));
  return out;
}

const cell = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const clean = (v: string, max: number) => v.replace(/\s+/g, " ").trim().slice(0, max);

export function feedRow(i: FeedItem): string[] {
  const p = i.product;
  const condition = p.condition === "used" ? "used" : p.condition === "refurbished" ? "refurbished" : "new";
  return [
    clean(p.sku, 100),
    clean(p.title, 150),
    clean(p.description || p.title, 5000),
    p.quantity > 0 ? "in stock" : "out of stock",
    condition,
    `${(p.price ?? 0).toFixed(2)} ${p.currency || "USD"}`,
    i.link ?? "",
    i.images[0] ?? "",
    i.images.slice(1, 11).join(","),
    clean(p.brand, 100),
    /^\d{8,14}$/.test(p.gtin) ? p.gtin : "",
    clean(p.mpn, 70),
    clean(p.attributes["item_group_id"] ?? p.attributes["Item group"] ?? "", 100),
    p.weightLb ? `${p.weightLb} lb` : "",
  ];
}

/** The whole file (CSV, UTF-8). */
export function feedCsv(items: FeedItem[]): string {
  const lines = [FEED_COLUMNS.join(",")];
  for (const i of items) if (!feedProblems(i).length) lines.push(feedRow(i).map(cell).join(","));
  return `${lines.join("\n")}\n`;
}
