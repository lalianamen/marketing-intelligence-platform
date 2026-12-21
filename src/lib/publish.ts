import type { CatalogProduct } from "./catalog";

// Publishing a catalog product to one marketplace. Each marketplace says itself which fields it
// needs (eBay: item specifics of the category; Etsy: properties of the category), and the
// platform fills them from the product. Client-safe (types and pure helpers only).

export const PUBLISH_CHANNELS = ["ebay", "etsy", "shopify", "woocommerce", "amazon_seller", "walmart_seller"] as const;
export type PublishChannel = (typeof PUBLISH_CHANNELS)[number];

export const CHANNEL_LABEL: Record<PublishChannel, string> = { ebay: "eBay", etsy: "Etsy", shopify: "Shopify", woocommerce: "WooCommerce", amazon_seller: "Amazon", walmart_seller: "Walmart" };

/** One field the marketplace asks for. */
export interface ListingField {
  key: string;
  label: string;
  required: boolean;
  kind: "text" | "number" | "select";
  /** Several values allowed (eBay "MULTI" item specifics). */
  multi?: boolean;
  /** Choices; with `freeText` the person may also type their own. */
  options?: { value: string; label: string }[];
  freeText?: boolean;
  max?: number;
  help?: string;
}

export interface CategoryChoice {
  id: string;
  name: string;
  /** "Home & Garden › Kitchen › Mugs". */
  path: string;
}

/** What is saved for one product on one marketplace. */
export interface ListingSettings {
  categoryId?: string;
  categoryName?: string;
  /** The marketplace's own fields (item specifics / properties), by field key. */
  fields?: Record<string, string>;
  /** Marketplace settings (policies, shipping profile, who made it…), by setting key. */
  options?: Record<string, string>;
  /** Own price / quantity / title on this marketplace (empty = the product's). */
  price?: string;
  quantity?: string;
  title?: string;
  /** Own description on this marketplace (empty = the product's). */
  description?: string;
  /** Photos for this marketplace (keys, in order); missing = all of the product's photos. */
  images?: string[];
  /** The marketplace's fields for the chosen category, remembered for the product table. */
  schema?: { key: string; label: string; required: boolean }[];
}

export const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

const SPECIAL: Record<string, (p: CatalogProduct) => string> = {
  brand: (p) => p.brand,
  mpn: (p) => p.mpn,
  manufacturerpartnumber: (p) => p.mpn,
  upc: (p) => (p.gtin.length === 12 ? p.gtin : ""),
  ean: (p) => (p.gtin.length === 13 ? p.gtin : ""),
  gtin: (p) => p.gtin,
  isbn: (p) => (/^97[89]/.test(p.gtin) ? p.gtin : ""),
};

/**
 * The value a marketplace field gets from the product when nothing was set for it: an extra field
 * with the same name ("Color" → Color), or brand / MPN / UPC. A choice field only takes a value
 * that is one of its choices (case does not matter).
 */
export function defaultFieldValue(field: ListingField, p: CatalogProduct): string {
  const k = norm(field.label || field.key);
  let v = Object.entries(p.attributes).find(([name]) => norm(name) === k)?.[1] ?? SPECIAL[k]?.(p) ?? "";
  if (!v && k === "brand") v = "Unbranded";
  if (v && field.options?.length && !field.freeText) {
    const hit = field.options.find((o) => norm(o.label) === norm(v) || norm(o.value) === norm(v));
    return hit ? hit.value : "";
  }
  return v;
}

/** Values for every field: the saved one, else the product's. */
export function fieldValues(fields: ListingField[], p: CatalogProduct, saved: Record<string, string> = {}): Record<string, string> {
  return Object.fromEntries(fields.map((f) => [f.key, saved[f.key] ?? defaultFieldValue(f, p)]));
}

/** Required fields that are still empty (labels). */
export function missingFields(fields: ListingField[], values: Record<string, string>): string[] {
  return fields.filter((f) => f.required && !(values[f.key] ?? "").trim()).map((f) => f.label);
}

/** "Red | Blue" → ["Red", "Blue"] for multi-value fields. */
export function splitValues(v: string, multi?: boolean): string[] {
  const parts = multi ? v.split("|") : [v];
  return parts.map((x) => x.trim()).filter(Boolean).slice(0, 30);
}

/** Price and quantity on the marketplace: its own when set, else the product's. */
export function effectivePriceQty(p: CatalogProduct, s: ListingSettings): { price: number | null; quantity: number } {
  const price = s.price && s.price.trim() ? Number(s.price.replace(/[$,]/g, "")) : p.price;
  const quantity = s.quantity && s.quantity.trim() ? Math.floor(Number(s.quantity)) : p.quantity;
  return { price: price !== null && Number.isFinite(price) ? price : null, quantity: Number.isFinite(quantity) && quantity >= 0 ? quantity : 0 };
}

/** Tags set for this marketplace (Etsy keeps them in settings, Shopify and WooCommerce in fields). */
export function listingTags(s: ListingSettings): string[] {
  return splitValues(s.options?.tags ?? s.fields?.tags ?? "", true);
}
