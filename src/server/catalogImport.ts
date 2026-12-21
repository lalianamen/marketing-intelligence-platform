import "server-only";
import type { FetchLike } from "./connectors/google";
import type { Queryable } from "./db";
import type { ServerConfig } from "./config";
import { decryptSecret } from "./crypto";
import { parseShopifyCreds, shopifyGraphql, shopifyToken, type ShopifyCreds } from "./connectors/shopify";
import { parseWooCreds, wooGet, type WooCreds } from "./connectors/woocommerce";
import { checkProduct, type ProductInput } from "../lib/catalog";

// Takes the products of a connected store into the catalog, with their extra fields (options such
// as Color / Size, product type, tags, categories). One catalog product per variant (its own SKU).
// Status: unit-tested against mocked HTTP; NOT verified live.

export const IMPORT_CHANNELS = ["shopify", "woocommerce"] as const;
export type ImportChannel = (typeof IMPORT_CHANNELS)[number];
const MAX = 2000;

const stripHtml = (h: string) =>
  h
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

const clean = (p: ProductInput): ProductInput | null => {
  const r = checkProduct(p);
  if (!r.problems.length) return r.product;
  // Keep the product when only the barcode or pictures are odd: drop those values.
  const again = checkProduct({ ...p, gtin: /^([0-9]{8}|[0-9]{12,14})$/.test(p.gtin) ? p.gtin : "", imageUrls: p.imageUrls.filter((u) => u.startsWith("https://")).slice(0, 24), description: p.description.slice(0, 20000), title: p.title.slice(0, 300) });
  return again.problems.length ? null : again.product;
};

const shopifyProductsQuery = (inventory: boolean) => `query P($after: String) {
  products(first: 25, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id handle title descriptionHtml vendor productType tags status
      media(first: 10) { nodes { ... on MediaImage { image { url } } } }
      variants(first: 100) { nodes { id sku price barcode selectedOptions { name value }${inventory ? " inventoryQuantity inventoryItem { measurement { weight { value unit } } }" : ""} } }
    }
  }
}`;

interface ShopifyNode {
  id?: string;
  handle?: string;
  title?: string;
  descriptionHtml?: string;
  vendor?: string;
  productType?: string;
  tags?: string[];
  status?: string;
  media?: { nodes?: { image?: { url?: string } }[] };
  variants?: { nodes?: { id?: string; sku?: string | null; price?: string; barcode?: string | null; inventoryQuantity?: number | null; selectedOptions?: { name?: string; value?: string }[]; inventoryItem?: { measurement?: { weight?: { value?: number; unit?: string } } } }[] };
}

const POUNDS: Record<string, number> = { POUNDS: 1, OUNCES: 1 / 16, KILOGRAMS: 2.20462, GRAMS: 0.00220462 };

export function shopifyProducts(nodes: ShopifyNode[], currency: string): { products: ProductInput[]; skipped: number } {
  const products: ProductInput[] = [];
  let skipped = 0;
  for (const n of nodes) {
    if (n.status === "ARCHIVED") continue;
    const variants = n.variants?.nodes ?? [];
    const images = (n.media?.nodes ?? []).map((m) => m.image?.url ?? "").filter(Boolean);
    for (const v of variants) {
      const opts = (v.selectedOptions ?? []).filter((o) => o.name && o.value && !(o.name === "Title" && o.value === "Default Title"));
      const sku = (v.sku ?? "").trim() || `${n.handle ?? "product"}-${(v.id ?? "").split("/").pop()}`;
      const w = v.inventoryItem?.measurement?.weight;
      const attributes: Record<string, string> = {};
      for (const o of opts) attributes[o.name!] = o.value!;
      if (n.productType) attributes["Product type"] = n.productType;
      if (n.tags?.length) attributes.Tags = n.tags.join(" | ");
      const p = clean({
        sku: sku.replace(/\s+/g, "-").slice(0, 100),
        title: opts.length && variants.length > 1 ? `${n.title ?? ""} - ${opts.map((o) => o.value).join(" / ")}` : n.title ?? "",
        description: stripHtml(n.descriptionHtml ?? ""),
        brand: (n.vendor ?? "").slice(0, 100),
        condition: "new",
        price: v.price ? Number(v.price) : null,
        currency,
        quantity: Math.max(0, v.inventoryQuantity ?? 0),
        gtin: (v.barcode ?? "").trim(),
        mpn: "",
        weightLb: w?.value && POUNDS[w.unit ?? ""] ? Math.round(w.value * POUNDS[w.unit!]! * 100) / 100 : null,
        dimensionsIn: {},
        imageUrls: images.slice(0, 24),
        attributes,
      });
      if (p) products.push(p);
      else skipped++;
    }
  }
  return { products, skipped };
}

export async function fetchShopifyCatalog(f: FetchLike, c: ShopifyCreds): Promise<{ products: ProductInput[]; skipped: number }> {
  const token = await shopifyToken(f, c);
  const shop = await shopifyGraphql<{ shop?: { currencyCode?: string } }>(f, c.shop, token, "{ shop { currencyCode } }");
  const nodes: ShopifyNode[] = [];
  let after: string | null = null;
  let inventory = true; // stock and weight need read_inventory; without it the products still come
  for (let page = 0; page < 100 && nodes.length < MAX; page++) {
    type Page = { products?: { pageInfo?: { hasNextPage?: boolean; endCursor?: string }; nodes?: ShopifyNode[] } };
    let d: Page;
    try {
      d = await shopifyGraphql<Page>(f, c.shop, token, shopifyProductsQuery(inventory), { after });
    } catch (e) {
      if (!inventory || (e as { code?: string }).code !== "permission_denied") throw e;
      inventory = false;
      d = await shopifyGraphql<Page>(f, c.shop, token, shopifyProductsQuery(false), { after });
    }
    nodes.push(...(d.products?.nodes ?? []));
    if (!d.products?.pageInfo?.hasNextPage) break;
    after = d.products.pageInfo.endCursor ?? null;
  }
  return shopifyProducts(nodes, shop.shop?.currencyCode ?? "USD");
}

interface WooProduct {
  id?: number;
  name?: string;
  type?: string;
  status?: string;
  sku?: string;
  price?: string;
  regular_price?: string;
  description?: string;
  short_description?: string;
  stock_quantity?: number | null;
  weight?: string;
  dimensions?: { length?: string; width?: string; height?: string };
  images?: { src?: string }[];
  attributes?: { name?: string; options?: string[]; option?: string }[];
  categories?: { name?: string }[];
  tags?: { name?: string }[];
}

export function wooProduct(p: WooProduct, currency: string, parent?: WooProduct): ProductInput | null {
  const base = parent ?? p;
  const attributes: Record<string, string> = {};
  for (const a of base.attributes ?? []) if (a.name && a.options?.length && !parent) attributes[a.name] = a.options.join(" | ");
  for (const a of p.attributes ?? []) if (a.name && a.option) attributes[a.name] = a.option;
  if (base.categories?.length) attributes.Category = base.categories.map((c) => c.name).filter(Boolean).join(" | ");
  if (base.tags?.length) attributes.Tags = base.tags.map((c) => c.name).filter(Boolean).join(" | ");
  const n = (v?: string) => (v && Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : undefined);
  const dims = p.dimensions ?? base.dimensions ?? {};
  const price = p.regular_price || p.price;
  return clean({
    sku: (p.sku || `woo-${p.id}`).replace(/\s+/g, "-").slice(0, 100),
    title: parent ? `${parent.name ?? ""} - ${(p.attributes ?? []).map((a) => a.option).filter(Boolean).join(" / ")}` : p.name ?? "",
    description: stripHtml(base.description || base.short_description || ""),
    brand: "",
    condition: "new",
    price: price ? Number(price) : null,
    currency,
    quantity: Math.max(0, p.stock_quantity ?? 0),
    gtin: "",
    mpn: "",
    weightLb: n(p.weight ?? base.weight) ?? null,
    dimensionsIn: Object.fromEntries(Object.entries({ length: n(dims.length), width: n(dims.width), height: n(dims.height) }).filter(([, v]) => v !== undefined)),
    imageUrls: [...(p.images ?? []), ...(parent ? base.images ?? [] : [])].map((i) => i.src ?? "").filter(Boolean).slice(0, 24),
    attributes,
  });
}

export async function fetchWooCatalog(f: FetchLike, c: WooCreds, check?: (u: string) => Promise<unknown>): Promise<{ products: ProductInput[]; skipped: number }> {
  const get = (path: string, params: Record<string, string>) => wooGet(f, c, path, params, check as never);
  let currency = "USD";
  try {
    const s = (await get("/settings/general/woocommerce_currency", {})).json as { value?: string };
    if (typeof s.value === "string" && /^[A-Z]{3}$/.test(s.value)) currency = s.value;
  } catch {
    /* settings need more rights on some shops: keep USD */
  }
  const products: ProductInput[] = [];
  let skipped = 0;
  for (let page = 1; page <= 20 && products.length < MAX; page++) {
    const r = await get("/products", { per_page: "100", page: String(page), status: "any" });
    const list = (Array.isArray(r.json) ? r.json : []) as WooProduct[];
    for (const p of list) {
      if (p.status === "trash") continue;
      if (p.type === "variable" && p.id) {
        const v = (await get(`/products/${p.id}/variations`, { per_page: "100" })).json;
        for (const x of (Array.isArray(v) ? v : []) as WooProduct[]) {
          const q = wooProduct(x, currency, p);
          if (q) products.push(q);
          else skipped++;
        }
      } else {
        const q = wooProduct(p, currency);
        if (q) products.push(q);
        else skipped++;
      }
    }
    if (list.length < 100 || (r.totalPages !== null && page >= r.totalPages)) break;
  }
  return { products, skipped };
}

export async function storeSources(db: Queryable, companyId: string): Promise<{ connectionId: string; channel: ImportChannel; name: string }[]> {
  const r = await db.query<{ id: string; provider_id: ImportChannel; external_account_name: string | null }>(
    `select id, provider_id, external_account_name from public.company_connections
      where company_id = $1 and mode = 'live' and status <> 'disconnected' and provider_id = any($2::text[]) order by provider_id, created_at`,
    [companyId, [...IMPORT_CHANNELS]],
  );
  return r.rows.map((x) => ({ connectionId: x.id, channel: x.provider_id, name: x.external_account_name ?? x.provider_id }));
}

export async function fetchStoreCatalog(db: Queryable, cfg: ServerConfig, src: { connectionId: string; channel: ImportChannel }): Promise<{ products: ProductInput[]; skipped: number }> {
  if (!cfg.tokenEncryptionKey) throw new Error("not_configured");
  const row = (await db.query<{ ciphertext: string }>(`select ciphertext from public.connection_secrets where connection_id = $1`, [src.connectionId])).rows[0];
  if (!row) throw new Error("no_secret");
  const plain = decryptSecret(row.ciphertext, cfg.tokenEncryptionKey, src.connectionId);
  return src.channel === "shopify" ? fetchShopifyCatalog(fetch, parseShopifyCreds(plain)) : fetchWooCatalog(fetch, parseWooCreds(plain));
}
