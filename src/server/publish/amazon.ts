import type { FetchLike } from "../connectors/google";
import { AMAZON_REGIONS, amazonToken, type AmazonCreds } from "../connectors/amazon";
import type { CatalogProduct } from "../../lib/catalog";
import { effectivePriceQty, splitValues, type CategoryChoice, type ListingField, type ListingSettings } from "../../lib/publish";
import { RULES } from "../../lib/marketplaceRules";
import { PublishError, type PublishAdapter, type PublishResult } from "./types";

// Amazon publishing: SP-API Product Type Definitions (category = product type, its required
// attributes from the JSON schema) and Listings Items 2021-08-01 (PUT the listing; PATCH stock
// and price). Needs the "Product Listing" role on the seller's own app (Seller Central → Develop
// Apps) and the seller's Merchant Token (Settings → Account Info → Business Information).
// Status: unit-tested against mocked HTTP; NOT verified live.

/** Attributes the platform fills from the product itself (never asked for). */
const AUTO = new Set([
  "item_name", "brand", "product_description", "bullet_point", "externally_assigned_product_identifier", "supplier_declared_has_product_identifier_exemption",
  "condition_type", "purchasable_offer", "fulfillment_availability", "list_price", "merchant_suggested_asin", "main_product_image_locator",
  ...Array.from({ length: 8 }, (_, i) => `other_product_image_locator_${i + 1}`), "item_package_weight", "manufacturer", "part_number", "skip_offer",
]);

interface SchemaProp {
  title?: string;
  description?: string;
  items?: { required?: string[]; properties?: Record<string, { enum?: string[]; enumNames?: string[]; type?: string; properties?: unknown }> };
}
interface TypeSchema {
  required?: string[];
  properties?: Record<string, SchemaProp>;
}

const CONDITION = { new: "new_new", used: "used_good", refurbished: "refurbished_refurbished" } as const;
const schemaCache = new Map<string, { at: number; schema: TypeSchema }>();

export class AmazonPublisher implements PublishAdapter {
  readonly channel = "amazon_seller" as const;
  private token: string | null = null;

  constructor(private readonly cfg: { creds: AmazonCreds; marketplaceId: string; fetch?: FetchLike }) {}

  needsReconnect(): boolean {
    return false;
  }

  private get f(): FetchLike {
    return this.cfg.fetch ?? fetch;
  }

  private async call(method: string, path: string, body?: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
    this.token ??= await amazonToken(this.f, this.cfg.creds).catch(() => {
      throw new PublishError("Amazon did not accept the stored keys. Connect Amazon again.", true);
    });
    const res = await this.f(`${AMAZON_REGIONS[this.cfg.creds.region].host}${path}`, {
      method,
      headers: { "x-amz-access-token": this.token, accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(60_000),
    });
    const text = await res.text();
    let json: Record<string, unknown> = {};
    try {
      json = JSON.parse(text || "{}") as Record<string, unknown>;
    } catch {
      /* keep {} */
    }
    if (res.status === 403) throw new PublishError("Amazon refused: give your app the Product Listing role (Seller Central → Develop Apps → Edit App), then authorize it again and connect Amazon again.", true);
    if (res.status >= 400 && res.status !== 400) {
      const msg = ((json.errors as { message?: string }[] | undefined) ?? []).map((e) => e.message).join("; ");
      throw new PublishError(`Amazon: ${msg.slice(0, 300) || `HTTP ${res.status}`}`);
    }
    return { status: res.status, json };
  }

  private q(extra: Record<string, string> = {}) {
    return new URLSearchParams({ marketplaceIds: this.cfg.marketplaceId, ...extra }).toString();
  }

  async categories(q: string): Promise<CategoryChoice[]> {
    if (!q.trim()) return [];
    const { json } = await this.call("GET", `/definitions/2020-09-01/productTypes?${this.q({ keywords: q.trim().slice(0, 100) })}`);
    return ((json.productTypes as { name?: string; displayName?: string }[] | undefined) ?? [])
      .filter((x) => x.name)
      .slice(0, 30)
      .map((x) => ({ id: x.name!, name: x.displayName || x.name!, path: `${x.displayName || x.name} (${x.name})` }));
  }

  private async schema(type: string): Promise<TypeSchema> {
    const hit = schemaCache.get(`${this.cfg.marketplaceId}:${type}`);
    if (hit && Date.now() - hit.at < 24 * 3600_000) return hit.schema;
    const { json } = await this.call("GET", `/definitions/2020-09-01/productTypes/${encodeURIComponent(type)}?${this.q({ requirements: "LISTING", locale: "en_US" })}`);
    const link = (json.schema as { link?: { resource?: string } } | undefined)?.link?.resource;
    if (!link || !/^https:\/\//.test(link)) throw new PublishError("Amazon did not give the fields of this product type.");
    const res = await this.f(link, { signal: AbortSignal.timeout(60_000) });
    if (!res.ok) throw new PublishError("Amazon did not give the fields of this product type.");
    const schema = (await res.json()) as TypeSchema;
    schemaCache.set(`${this.cfg.marketplaceId}:${type}`, { at: Date.now(), schema });
    return schema;
  }

  async fields(type: string): Promise<ListingField[]> {
    if (!/^[A-Z0-9_]{2,80}$/.test(type)) return [];
    const s = await this.schema(type);
    return (s.required ?? [])
      .filter((k) => !AUTO.has(k) && s.properties?.[k])
      .slice(0, 40)
      .map((k) => {
        const p = s.properties![k]!;
        const v = p.items?.properties?.value;
        const options = v?.enum?.slice(0, 300).map((e, i) => ({ value: e, label: v.enumNames?.[i] ?? e }));
        return { key: k, label: p.title || k, required: true, kind: options?.length ? "select" : "text", options, help: p.description?.slice(0, 200) } as ListingField;
      });
  }

  async options(): Promise<ListingField[]> {
    return [
      { key: "sellerId", label: "Merchant Token (seller ID)", required: true, kind: "text", help: "Seller Central → Settings → Account Info → Business Information → Merchant Token." },
      { key: "fulfillment", label: "Who ships", required: true, kind: "select", options: [{ value: "DEFAULT", label: "I ship (FBM)" }], help: "FBA stock is sent to Amazon warehouses in Seller Central." },
    ];
  }

  private attrs(p: CatalogProduct, s: ListingSettings, images: string[], schema: TypeSchema): Record<string, unknown> {
    const m = this.cfg.marketplaceId;
    const lang = (k: string) => Boolean(schema.properties?.[k]?.items?.properties?.language_tag);
    const text = (k: string, v: string) => (v ? [{ value: v, ...(lang(k) ? { language_tag: "en_US" } : {}), marketplace_id: m }] : undefined);
    const { price, quantity } = effectivePriceQty(p, s);
    const description = s.description?.trim() || p.description || p.title;
    const bullets = description.split(/\r?\n/).map((l) => l.replace(/^\s*[-•*]\s*/, "").trim()).filter((l, i, a) => l && (a.length > 1 || i === 0)).slice(0, 5);
    const out: Record<string, unknown> = {
      item_name: text("item_name", (s.title?.trim() || p.title).slice(0, RULES.amazon_seller.titleMax)),
      brand: text("brand", p.brand || "Generic"),
      product_description: text("product_description", description.slice(0, 2000)),
      bullet_point: bullets.map((b) => ({ value: b.slice(0, 500), ...(lang("bullet_point") ? { language_tag: "en_US" } : {}), marketplace_id: m })),
      condition_type: [{ value: CONDITION[p.condition], marketplace_id: m }],
      fulfillment_availability: [{ fulfillment_channel_code: "DEFAULT", quantity }],
      ...(price !== null ? { purchasable_offer: [{ currency: p.currency || "USD", our_price: [{ schedule: [{ value_with_tax: price }] }], marketplace_id: m }] } : {}),
      ...(images[0] ? { main_product_image_locator: [{ media_location: images[0], marketplace_id: m }] } : {}),
      ...Object.fromEntries(images.slice(1, 9).map((u, i) => [`other_product_image_locator_${i + 1}`, [{ media_location: u, marketplace_id: m }]])),
    };
    if (/^\d{12,13}$/.test(p.gtin)) out.externally_assigned_product_identifier = [{ type: p.gtin.length === 12 ? "upc" : "ean", value: p.gtin, marketplace_id: m }];
    else out.supplier_declared_has_product_identifier_exemption = [{ value: true, marketplace_id: m }];
    if (p.mpn) out.part_number = text("part_number", p.mpn);
    if (p.brand) out.manufacturer = text("manufacturer", p.brand);
    if (p.weightLb) out.item_package_weight = [{ value: p.weightLb, unit: "pounds", marketplace_id: m }];
    for (const [k, v] of Object.entries(s.fields ?? {})) {
      if (AUTO.has(k) || !v.trim() || !schema.properties?.[k]) continue;
      out[k] = splitValues(v, true).map((x) => ({ value: x, ...(lang(k) ? { language_tag: "en_US" } : {}), marketplace_id: m }));
    }
    return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined && !(Array.isArray(v) && !v.length)));
  }

  private path(seller: string, sku: string) {
    return `/listings/2021-08-01/items/${encodeURIComponent(seller)}/${encodeURIComponent(sku)}`;
  }

  async publish(p: CatalogProduct, s: ListingSettings, images: string[], state: Record<string, unknown>): Promise<PublishResult> {
    const seller = (s.options?.sellerId ?? "").trim();
    if (!/^[A-Z0-9]{8,20}$/.test(seller)) throw new PublishError("Type your Merchant Token (Settings on Amazon) in step 3.");
    if (!s.categoryId) throw new PublishError("Choose the Amazon product type first.");
    const schema = await this.schema(s.categoryId);
    const { status, json } = await this.call("PUT", `${this.path(seller, p.sku)}?${this.q({ issueLocale: "en_US" })}`, {
      productType: s.categoryId,
      requirements: "LISTING",
      attributes: this.attrs(p, s, images, schema),
    });
    const issues = ((json.issues as { message?: string; severity?: string; attributeNames?: string[] }[] | undefined) ?? []).filter((i) => i.severity === "ERROR");
    if (status === 400 || json.status === "INVALID" || issues.length) {
      const msg = issues.map((i) => `${i.attributeNames?.length ? `${i.attributeNames.join(", ")}: ` : ""}${i.message}`).join(" ").slice(0, 600);
      throw new PublishError(`Amazon: ${msg || "the listing was not accepted."}`);
    }
    let asin = typeof state.asin === "string" ? state.asin : "";
    if (!asin) {
      const got = await this.call("GET", `${this.path(seller, p.sku)}?${this.q({ includedData: "summaries" })}`).catch(() => null);
      asin = String(((got?.json.summaries as { asin?: string }[] | undefined) ?? [])[0]?.asin ?? "");
    }
    return {
      externalId: p.sku,
      url: asin ? `https://www.amazon.com/dp/${encodeURIComponent(asin)}` : null,
      state: { ...state, sku: p.sku, sellerId: seller, productType: s.categoryId, submissionId: json.submissionId ?? null, ...(asin ? { asin } : {}) },
    };
  }

  async updateStock(p: CatalogProduct, s: ListingSettings, state: Record<string, unknown>, quantity: number, price: number): Promise<Record<string, unknown>> {
    const seller = String(state.sellerId ?? s.options?.sellerId ?? "");
    const type = String(state.productType ?? s.categoryId ?? "");
    if (!seller || !type) throw new PublishError("Publish on Amazon once more: the Amazon listing is not known.");
    const m = this.cfg.marketplaceId;
    const { status, json } = await this.call("PATCH", `${this.path(seller, String(state.sku ?? p.sku))}?${this.q()}`, {
      productType: type,
      patches: [
        { op: "replace", path: "/attributes/fulfillment_availability", value: [{ fulfillment_channel_code: "DEFAULT", quantity }] },
        { op: "replace", path: "/attributes/purchasable_offer", value: [{ currency: p.currency || "USD", our_price: [{ schedule: [{ value_with_tax: price }] }], marketplace_id: m }] },
      ],
    });
    if (status === 400 || json.status === "INVALID") throw new PublishError("Amazon did not take the new stock and price.");
    return state;
  }
}
