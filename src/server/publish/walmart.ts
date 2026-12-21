import { randomUUID } from "node:crypto";
import type { FetchLike } from "../connectors/google";
import { walmartToken, type WalmartCreds } from "../connectors/walmart";
import type { CatalogProduct } from "../../lib/catalog";
import { effectivePriceQty, splitValues, type CategoryChoice, type ListingField, type ListingSettings } from "../../lib/publish";
import { RULES } from "../../lib/marketplaceRules";
import { PublishError, type PublishAdapter, type PublishResult } from "./types";

// Walmart publishing: item spec 5.0 (MP_ITEM). Category = Walmart product type (taxonomy), its
// required "Visible" attributes from Get Spec; the item goes in an MP_ITEM feed, which Walmart
// processes in the background (minutes to hours). Stock: PUT /v3/inventory; price: PUT /v3/price.
// Status: unit-tested against mocked HTTP; NOT verified live.

const API = "https://marketplace.walmartapis.com";
/** Current US item spec (Walmart, July 2026). */
export const WALMART_SPEC = "5.0.20260608-18_15_07-api";

/** Filled from the product itself (never asked for). */
const AUTO = new Set(["productName", "brand", "shortDescription", "mainImageUrl", "productSecondaryImageURL", "keyFeatures", "condition", "manufacturer", "manufacturerPartNumber"]);

interface Prop {
  title?: string;
  type?: string | string[];
  enum?: string[];
  items?: { type?: string; enum?: string[] };
}

let taxonomyCache: { at: number; list: CategoryChoice[] } | null = null;
const specCache = new Map<string, { at: number; required: string[]; props: Record<string, Prop> }>();

export class WalmartPublisher implements PublishAdapter {
  readonly channel = "walmart_seller" as const;
  private token: string | null = null;

  constructor(private readonly cfg: { creds: WalmartCreds; fetch?: FetchLike }) {}

  needsReconnect(): boolean {
    return false;
  }

  private get f(): FetchLike {
    return this.cfg.fetch ?? fetch;
  }

  private async call(method: string, path: string, body?: unknown, form?: FormData): Promise<Record<string, unknown>> {
    this.token ??= await walmartToken(this.f, this.cfg.creds).catch(() => {
      throw new PublishError("Walmart did not accept the stored keys. Connect Walmart again.", true);
    });
    const res = await this.f(`${API}${path}`, {
      method,
      headers: {
        "wm_sec.access_token": this.token,
        "wm_svc.name": "Walmart Marketplace",
        "wm_qos.correlation_id": randomUUID(),
        accept: "application/json",
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: form ?? (body ? JSON.stringify(body) : undefined),
      signal: AbortSignal.timeout(60_000),
    });
    const text = await res.text();
    let json: Record<string, unknown> = {};
    try {
      json = JSON.parse(text || "{}") as Record<string, unknown>;
    } catch {
      /* keep {} */
    }
    if (res.status === 401 || res.status === 403) throw new PublishError("Walmart refused: the API key may not manage items. In Seller Center → API Key Management give the key Items, Inventory and Prices (full access), then connect Walmart again.", true);
    if (!res.ok && res.status !== 207) {
      const errs = (json.errors as { description?: string; info?: string }[] | undefined) ?? (json.error as { description?: string }[] | undefined) ?? [];
      throw new PublishError(`Walmart: ${errs.map((e) => e.description || (e as { info?: string }).info).filter(Boolean).join("; ").slice(0, 300) || `HTTP ${res.status}`}`);
    }
    return json;
  }

  async categories(q: string): Promise<CategoryChoice[]> {
    const words = q.toLowerCase().split(/\s+/).filter((w) => w.length > 1);
    if (!words.length) return [];
    if (!taxonomyCache || Date.now() - taxonomyCache.at > 24 * 3600_000) {
      const j = await this.call("GET", `/v3/utilities/taxonomy?${new URLSearchParams({ feedType: "MP_ITEM", version: WALMART_SPEC })}`);
      const list: CategoryChoice[] = [];
      for (const c of (j.payload as { category?: string; productTypeGroup?: { productTypeGroupName?: string; productType?: { productTypeName?: string }[] }[] }[] | undefined) ?? []) {
        for (const g of c.productTypeGroup ?? []) {
          for (const t of g.productType ?? []) if (t.productTypeName) list.push({ id: t.productTypeName, name: t.productTypeName, path: [c.category, g.productTypeGroupName, t.productTypeName].filter(Boolean).join(" › ") });
        }
      }
      taxonomyCache = { at: Date.now(), list };
    }
    return taxonomyCache.list
      .map((c) => ({ c, score: words.filter((w) => c.path.toLowerCase().includes(w)).length }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || a.c.path.length - b.c.path.length)
      .slice(0, 30)
      .map((x) => x.c);
  }

  private async spec(type: string) {
    const hit = specCache.get(type);
    if (hit && Date.now() - hit.at < 24 * 3600_000) return hit;
    const j = await this.call("POST", "/v3/items/spec", { feedType: "MP_ITEM", version: WALMART_SPEC, productTypes: [type] });
    const schema = j.schema as { properties?: { MPItem?: { items?: { properties?: { Visible?: { properties?: Record<string, { required?: string[]; properties?: Record<string, Prop> }> } } } } } } | undefined;
    const v = schema?.properties?.MPItem?.items?.properties?.Visible?.properties?.[type];
    if (!v) throw new PublishError("Walmart did not give the fields of this product type.");
    const out = { at: Date.now(), required: v.required ?? [], props: v.properties ?? {} };
    specCache.set(type, out);
    return out;
  }

  async fields(type: string): Promise<ListingField[]> {
    if (!type || type.length > 120) return [];
    const s = await this.spec(type);
    return s.required
      .filter((k) => !AUTO.has(k) && s.props[k])
      .slice(0, 40)
      .map((k) => {
        const p = s.props[k]!;
        const choices = p.enum ?? p.items?.enum;
        const multi = p.type === "array";
        return { key: k, label: p.title || k, required: true, kind: choices?.length ? "select" : "text", multi, options: choices?.slice(0, 300).map((e) => ({ value: e, label: e })), freeText: multi && Boolean(choices?.length) } as ListingField;
      });
  }

  async options(): Promise<ListingField[]> {
    return [{ key: "lagTime", label: "Days to ship (handling time)", required: true, kind: "select", options: ["0", "1", "2", "3"].map((d) => ({ value: d, label: d })), help: "How many business days you need before the parcel leaves." }];
  }

  async publish(p: CatalogProduct, s: ListingSettings, images: string[], state: Record<string, unknown>): Promise<PublishResult> {
    const type = s.categoryId;
    if (!type) throw new PublishError("Choose the Walmart product type first.");
    if (!/^\d{12,14}$/.test(p.gtin)) throw new PublishError("Walmart needs a UPC, EAN or GTIN barcode for the product (UPC / EAN field).");
    if (!images.length) throw new PublishError("Walmart needs at least one photo.");
    const spec = await this.spec(type);
    const { price } = effectivePriceQty(p, s);
    if (price === null) throw new PublishError("The product has no price.");
    const description = s.description?.trim() || p.description || p.title;
    const bullets = description.split(/\r?\n/).map((l) => l.replace(/^\s*[-•*]\s*/, "").trim()).filter(Boolean).slice(1, 7);
    const visible: Record<string, unknown> = {
      productName: (s.title?.trim() || p.title).slice(0, RULES.walmart_seller.titleMax),
      brand: p.brand || "Unbranded",
      shortDescription: description.slice(0, 4000),
      mainImageUrl: images[0],
      ...(images.length > 1 ? { productSecondaryImageURL: images.slice(1, RULES.walmart_seller.images.max) } : {}),
      ...(bullets.length ? { keyFeatures: bullets } : {}),
      ...(p.mpn ? { manufacturerPartNumber: p.mpn } : {}),
    };
    for (const [k, v] of Object.entries(s.fields ?? {})) {
      const prop = spec.props[k];
      if (!prop || AUTO.has(k) || !v.trim()) continue;
      visible[k] = prop.type === "array" ? splitValues(v, true) : prop.type === "number" || prop.type === "integer" ? Number(v) : v.trim();
    }
    const feed = {
      MPItemFeedHeader: { businessUnit: "WALMART_US", locale: "en", version: WALMART_SPEC },
      MPItem: [
        {
          Orderable: {
            sku: p.sku,
            productIdentifiers: { productIdType: p.gtin.length === 12 ? "UPC" : p.gtin.length === 13 ? "EAN" : "GTIN", productId: p.gtin },
            price,
            ShippingWeight: p.weightLb || 1,
            fulfillmentLagTime: Number(s.options?.lagTime ?? 1),
          },
          Visible: { [type]: visible },
        },
      ],
    };
    const form = new FormData();
    form.append("file", new Blob([JSON.stringify(feed)], { type: "application/json" }), "item.json");
    const j = await this.call("POST", "/v3/feeds?feedType=MP_ITEM", undefined, form);
    const feedId = typeof j.feedId === "string" ? j.feedId : null;
    if (!feedId) throw new PublishError("Walmart did not take the item.");
    return { externalId: p.sku, url: null, state: { ...state, sku: p.sku, feedId, productType: type } };
  }

  /** Walmart's answer about the item feed: still working, done, or its errors. */
  async feedStatus(feedId: string): Promise<{ state: "working" | "done" | "failed"; message: string | null }> {
    const j = await this.call("GET", `/v3/feeds/${encodeURIComponent(feedId)}?includeDetails=true`);
    const status = String(j.feedStatus ?? "");
    const item = ((j.itemDetails as { itemIngestionStatus?: { ingestionStatus?: string; ingestionErrors?: { ingestionError?: { description?: string }[] } }[] } | undefined)?.itemIngestionStatus ?? [])[0];
    const errs = (item?.ingestionErrors?.ingestionError ?? []).map((e) => e.description).filter(Boolean).join("; ");
    if (status === "RECEIVED" || status === "INPROGRESS" || item?.ingestionStatus === "INPROGRESS") return { state: "working", message: null };
    if (errs || status === "ERROR" || item?.ingestionStatus === "DATA_ERROR" || item?.ingestionStatus === "SYSTEM_ERROR") return { state: "failed", message: errs.slice(0, 500) || null };
    return { state: "done", message: null };
  }

  async updateStock(p: CatalogProduct, _s: ListingSettings, state: Record<string, unknown>, quantity: number, price: number): Promise<Record<string, unknown>> {
    const sku = String(state.sku ?? p.sku);
    await this.call("PUT", `/v3/inventory?sku=${encodeURIComponent(sku)}`, { sku, quantity: { unit: "EACH", amount: quantity } });
    await this.call("PUT", "/v3/price", { sku, pricing: [{ currentPriceType: "BASE", currentPrice: { currency: p.currency || "USD", amount: price } }] });
    return state;
  }
}
