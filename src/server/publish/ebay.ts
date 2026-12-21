import type { FetchLike } from "../connectors/google";
import { EBAY_PUBLISH_SCOPES, ebayAccessToken, type EbayApp } from "../connectors/ebay";
import type { CatalogProduct } from "../../lib/catalog";
import { effectivePriceQty, fieldValues, missingFields, splitValues, type CategoryChoice, type ListingField, type ListingSettings } from "../../lib/publish";
import { keepingState, PublishError, type PublishAdapter, type PublishResult } from "./types";

// eBay publishing (Sell Inventory API): inventory item (product + quantity) → offer (category,
// price, business policies, location) → publish → listing id.
// Fields of a category = its item specifics (Taxonomy API getItemAspectsForCategory).
// Needs the scopes sell.inventory and sell.account.readonly (asked at "Connect with eBay" since
// 2026-12-21; older connections reconnect once).
// Status: unit-tested against mocked HTTP; NOT verified live.

const API = "https://api.ebay.com";
const LOCATION_KEY = "mip-default";
const CONDITION: Record<CatalogProduct["condition"], string> = { new: "NEW", used: "USED_EXCELLENT", refurbished: "SELLER_REFURBISHED" };
const MAX_OPTIONAL = 25;

interface EbayError {
  errors?: { errorId?: number; message?: string; longMessage?: string; parameters?: { name?: string; value?: string }[] }[];
}

/** Plain text of eBay's error answer. */
export function ebayErrorText(body: string): string {
  try {
    const e = JSON.parse(body) as EbayError;
    const msgs = (e.errors ?? []).map((x) => x.longMessage || x.message).filter(Boolean);
    if (msgs.length) return msgs.slice(0, 3).join(" ");
  } catch {
    /* not JSON */
  }
  return body.slice(0, 300);
}

export class EbayPublisher implements PublishAdapter {
  readonly channel = "ebay" as const;
  private token: string | null = null;

  constructor(private readonly cfg: { app: EbayApp; refreshToken: string; marketplace: string; scopes: string[]; fetch?: FetchLike }) {}

  needsReconnect(): boolean {
    return !EBAY_PUBLISH_SCOPES.every((s) => this.cfg.scopes.includes(s));
  }

  private get f(): FetchLike {
    return this.cfg.fetch ?? fetch;
  }

  private async call(method: string, path: string, body?: unknown, extra: Record<string, string> = {}): Promise<{ status: number; json: unknown; text: string }> {
    this.token ??= await ebayAccessToken(this.f, this.cfg.app, this.cfg.refreshToken, EBAY_PUBLISH_SCOPES);
    let res: Response;
    try {
      res = await this.f(`${API}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${this.token}`,
          accept: "application/json",
          "accept-language": "en-US",
          "x-ebay-c-marketplace-id": this.cfg.marketplace,
          ...(body === undefined ? {} : { "content-type": "application/json", "content-language": "en-US" }),
          ...extra,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(60_000),
      });
    } catch {
      throw new PublishError("eBay did not answer. Please try again.");
    }
    const text = await res.text();
    let json: unknown = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      /* keep text */
    }
    if (res.status === 401) throw new PublishError("The eBay sign-in expired. Reconnect eBay (Connectors) and try again.", true);
    return { status: res.status, json, text };
  }

  private async ok(method: string, path: string, body?: unknown): Promise<unknown> {
    const r = await this.call(method, path, body);
    if (r.status >= 400) throw new PublishError(`eBay: ${ebayErrorText(r.text)}`);
    return r.json;
  }

  private async treeId(): Promise<string> {
    const j = (await this.ok("GET", `/commerce/taxonomy/v1/get_default_category_tree_id?marketplace_id=${this.cfg.marketplace}`)) as { categoryTreeId?: string };
    return j.categoryTreeId ?? "0";
  }

  async categories(q: string): Promise<CategoryChoice[]> {
    const query = q.trim().slice(0, 100);
    if (!query) return [];
    const tree = await this.treeId();
    const j = (await this.ok("GET", `/commerce/taxonomy/v1/category_tree/${tree}/get_category_suggestions?q=${encodeURIComponent(query)}`)) as {
      categorySuggestions?: { category?: { categoryId?: string; categoryName?: string }; categoryTreeNodeAncestors?: { categoryName?: string }[] }[];
    };
    return (j.categorySuggestions ?? [])
      .filter((s) => s.category?.categoryId)
      .slice(0, 15)
      .map((s) => ({
        id: s.category!.categoryId!,
        name: s.category!.categoryName ?? "",
        path: [...(s.categoryTreeNodeAncestors ?? []).map((a) => a.categoryName ?? "").reverse(), s.category!.categoryName ?? ""].filter(Boolean).join(" › "),
      }));
  }

  async fields(categoryId: string): Promise<ListingField[]> {
    if (!/^\d{1,12}$/.test(categoryId)) return [];
    const tree = await this.treeId();
    const j = (await this.ok("GET", `/commerce/taxonomy/v1/category_tree/${tree}/get_item_aspects_for_category?category_id=${categoryId}`)) as {
      aspects?: {
        localizedAspectName?: string;
        aspectConstraint?: { aspectRequired?: boolean; aspectMode?: string; itemToAspectCardinality?: string; aspectUsage?: string; aspectMaxLength?: number };
        aspectValues?: { localizedValue?: string }[];
      }[];
    };
    return aspectFields(j.aspects ?? []);
  }

  async options(): Promise<ListingField[]> {
    const list = async (kind: "fulfillment" | "payment" | "return") => {
      const r = await this.call("GET", `/sell/account/v1/${kind}_policy?marketplace_id=${this.cfg.marketplace}`);
      if (r.status >= 400) return [];
      const key = `${kind}Policies` as const;
      return (((r.json as Record<string, { [k: string]: string }[] | undefined>)[key] ?? []) as { [k: string]: string }[]).map((p) => ({ value: p[`${kind}PolicyId`] ?? "", label: p.name ?? "" })).filter((o) => o.value);
    };
    const [ship, pay, ret] = await Promise.all([list("fulfillment"), list("payment"), list("return")]);
    const help = "Made in eBay: Account → Business policies.";
    return [
      { key: "fulfillmentPolicyId", label: "Shipping policy", required: true, kind: "select", options: ship, help },
      { key: "paymentPolicyId", label: "Payment policy", required: true, kind: "select", options: pay, help },
      { key: "returnPolicyId", label: "Return policy", required: true, kind: "select", options: ret, help },
      { key: "postalCode", label: "Ships from ZIP code", required: true, kind: "text", max: 10, help: "Where the item is: buyers see it and eBay counts shipping from it." },
    ];
  }

  async publish(p: CatalogProduct, s: ListingSettings, images: string[], state: Record<string, unknown>): Promise<PublishResult> {
    if (!s.categoryId) throw new PublishError("Choose the eBay category first.");
    const aspects = await this.fields(s.categoryId);
    const values = fieldValues(aspects, p, s.fields);
    const missing = missingFields(aspects, values);
    if (missing.length) throw new PublishError(`eBay needs these fields for this category: ${missing.join(", ")}.`);
    const o = s.options ?? {};
    for (const k of ["fulfillmentPolicyId", "paymentPolicyId", "returnPolicyId"]) if (!o[k]) throw new PublishError("Choose the shipping, payment and return policies.");
    const zip = (o.postalCode ?? "").trim();
    if (!/^[A-Za-z0-9 -]{3,10}$/.test(zip)) throw new PublishError("Enter the ZIP code the item ships from.");
    const { price, quantity } = effectivePriceQty(p, s);
    if (!price || price <= 0) throw new PublishError("Set a price (on the product or for eBay).");
    if (!images.length) throw new PublishError("eBay needs at least one picture.");
    const sku = p.sku.replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 50);

    // 1. Where the items are (created once; "already exists" is fine).
    const loc = await this.call("POST", `/sell/inventory/v1/location/${LOCATION_KEY}`, {
      location: { address: { postalCode: zip, country: this.cfg.marketplace === "EBAY_US" ? "US" : this.cfg.marketplace.slice(5, 7) } },
      name: "Main location",
      merchantLocationStatus: "ENABLED",
      locationTypes: ["WAREHOUSE"],
    });
    if (loc.status >= 400 && !/already exists/i.test(loc.text)) throw new PublishError(`eBay: ${ebayErrorText(loc.text)}`);

    // 2. The product and its quantity.
    const title = (s.title?.trim() || p.title).slice(0, 80);
    const aspectMap = Object.fromEntries(aspects.map((a) => [a.key, splitValues(values[a.key] ?? "", a.multi)]).filter(([, v]) => (v as string[]).length));
    const dims = p.dimensionsIn;
    const item = await this.call("PUT", `/sell/inventory/v1/inventory_item/${encodeURIComponent(sku)}`, {
      availability: { shipToLocationAvailability: { quantity } },
      condition: CONDITION[p.condition],
      product: {
        title,
        description: s.description?.trim() || p.description || p.title,
        aspects: aspectMap,
        ...(p.brand ? { brand: p.brand } : {}),
        ...(p.mpn ? { mpn: p.mpn } : {}),
        ...(p.gtin.length === 12 ? { upc: [p.gtin] } : p.gtin.length === 13 ? { ean: [p.gtin] } : {}),
        imageUrls: images.slice(0, 24),
      },
      ...(p.weightLb ? { packageWeightAndSize: { weight: { value: p.weightLb, unit: "POUND" }, ...(dims.length && dims.width && dims.height ? { dimensions: { length: dims.length, width: dims.width, height: dims.height, unit: "INCH" } } : {}) } } : {}),
    });
    if (item.status >= 400) throw new PublishError(`eBay: ${ebayErrorText(item.text)}`);

    // 3. The offer (update the one made before, if any).
    const offer = {
      sku,
      marketplaceId: this.cfg.marketplace,
      format: "FIXED_PRICE",
      availableQuantity: quantity,
      categoryId: s.categoryId,
      listingDescription: s.description?.trim() || p.description || p.title,
      listingPolicies: { fulfillmentPolicyId: o.fulfillmentPolicyId, paymentPolicyId: o.paymentPolicyId, returnPolicyId: o.returnPolicyId },
      pricingSummary: { price: { value: price.toFixed(2), currency: p.currency } },
      merchantLocationKey: LOCATION_KEY,
    };
    let offerId = typeof state.offerId === "string" ? state.offerId : "";
    if (offerId) {
      const u = await this.call("PUT", `/sell/inventory/v1/offer/${encodeURIComponent(offerId)}`, offer);
      if (u.status === 404) offerId = "";
      else if (u.status >= 400) throw new PublishError(`eBay: ${ebayErrorText(u.text)}`);
    }
    if (!offerId) {
      const c = await this.call("POST", "/sell/inventory/v1/offer", offer);
      if (c.status >= 400) {
        // An offer for this SKU exists already (made outside the platform): use it.
        const existing = (await this.ok("GET", `/sell/inventory/v1/offer?sku=${encodeURIComponent(sku)}&marketplace_id=${this.cfg.marketplace}`)) as { offers?: { offerId?: string }[] };
        offerId = existing.offers?.[0]?.offerId ?? "";
        if (!offerId) throw new PublishError(`eBay: ${ebayErrorText(c.text)}`);
        await this.ok("PUT", `/sell/inventory/v1/offer/${encodeURIComponent(offerId)}`, offer);
      } else {
        offerId = (c.json as { offerId?: string }).offerId ?? "";
      }
    }
    // 4. Publish (also pushes changes to a listing that is already live).
    const pub = (await keepingState(() => ({ ...state, offerId, sku }), () => this.ok("POST", `/sell/inventory/v1/offer/${encodeURIComponent(offerId)}/publish`))) as { listingId?: string };
    const listingId = pub.listingId ?? (typeof state.listingId === "string" ? state.listingId : "");
    return { externalId: listingId || offerId, url: listingId ? `https://www.ebay.com/itm/${listingId}` : null, state: { offerId, listingId, sku } };
  }

  async updateStock(p: CatalogProduct, _s: ListingSettings, state: Record<string, unknown>, quantity: number, price: number): Promise<Record<string, unknown>> {
    const sku = typeof state.sku === "string" ? state.sku : p.sku.replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 50);
    const offerId = typeof state.offerId === "string" ? state.offerId : "";
    if (!offerId) throw new PublishError("Publish on eBay once more: the eBay offer is not known.");
    const j = (await this.ok("POST", "/sell/inventory/v1/bulk_update_price_quantity", {
      requests: [{ sku, shipToLocationAvailability: { quantity }, offers: [{ offerId, availableQuantity: quantity, price: { value: price.toFixed(2), currency: p.currency } }] }],
    })) as { responses?: { statusCode?: number; errors?: { message?: string }[] }[] };
    const bad = (j.responses ?? []).find((r) => (r.statusCode ?? 200) >= 400);
    if (bad) throw new PublishError(`eBay: ${(bad.errors ?? []).map((e) => e.message).join("; ").slice(0, 300) || "the stock was not changed."}`);
    return state;
  }
}

/** Item specifics → fields: required ones and up to 25 recommended ones. */
export function aspectFields(
  aspects: { localizedAspectName?: string; aspectConstraint?: { aspectRequired?: boolean; aspectMode?: string; itemToAspectCardinality?: string; aspectUsage?: string; aspectMaxLength?: number }; aspectValues?: { localizedValue?: string }[] }[],
): ListingField[] {
  const out: ListingField[] = [];
  let optional = 0;
  for (const a of aspects) {
    const name = a.localizedAspectName;
    if (!name) continue;
    const required = Boolean(a.aspectConstraint?.aspectRequired);
    if (!required && (a.aspectConstraint?.aspectUsage !== "RECOMMENDED" || optional >= MAX_OPTIONAL)) continue;
    if (!required) optional++;
    const values = (a.aspectValues ?? []).map((v) => v.localizedValue ?? "").filter(Boolean).slice(0, 300);
    out.push({
      key: name,
      label: name,
      required,
      kind: values.length ? "select" : "text",
      multi: a.aspectConstraint?.itemToAspectCardinality === "MULTI",
      options: values.length ? values.map((v) => ({ value: v, label: v })) : undefined,
      freeText: a.aspectConstraint?.aspectMode !== "SELECTION_ONLY",
      max: a.aspectConstraint?.aspectMaxLength,
    });
  }
  return out;
}
