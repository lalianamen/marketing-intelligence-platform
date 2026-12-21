import type { FetchLike } from "../connectors/google";
import { ETSY_PUBLISH_SCOPES, etsyRefresh, type EtsyApp } from "../connectors/etsy";
import type { CatalogProduct } from "../../lib/catalog";
import { RULES } from "../../lib/marketplaceRules";
import { effectivePriceQty, fieldValues, missingFields, splitValues, type CategoryChoice, type ListingField, type ListingSettings } from "../../lib/publish";
import { type Downloader, keepingState, PublishError, type PublishAdapter, type PublishResult } from "./types";

// Etsy publishing (Open API v3): draft listing (title, price, category, who/when made, shipping and
// processing profiles) → pictures (uploaded, up to 20) → category properties → state "active".
// Fields of a category = its properties (getPropertiesByTaxonomyId). Etsy charges its listing fee
// when the listing goes active. Needs listings_w (asked at "Connect with Etsy" since 2026-12-21).
// Status: unit-tested against mocked HTTP; NOT verified live.

const API = "https://api.etsy.com/v3/application";
const MAX_IMAGES = RULES.etsy.images.max;

interface Node {
  id?: number;
  name?: string;
  children?: Node[];
}

/** Same picture, whatever its link's expiry: library files by id, other links as they are. */
export function imageKey(url: string): string {
  return /\/api\/studio\/file\/([0-9a-f-]{36})\./.exec(url)?.[1] ?? url;
}

let taxonomyCache: { at: number; flat: CategoryChoice[] } | undefined;

/** The category tree as a flat list of leaves with their path. */
export function flattenTaxonomy(nodes: Node[], parents: string[] = [], out: CategoryChoice[] = []): CategoryChoice[] {
  for (const n of nodes) {
    if (!n.id || !n.name) continue;
    const path = [...parents, n.name];
    if (n.children?.length) flattenTaxonomy(n.children, path, out);
    else out.push({ id: String(n.id), name: n.name, path: path.join(" › ") });
  }
  return out;
}

export function searchTaxonomy(flat: CategoryChoice[], q: string): CategoryChoice[] {
  const words = q.toLowerCase().split(/\s+/).filter((w) => w.length > 1);
  if (!words.length) return [];
  return flat
    .map((c) => ({ c, score: words.filter((w) => c.name.toLowerCase().includes(w)).length * 3 + words.filter((w) => c.path.toLowerCase().includes(w)).length }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.c.path.length - b.c.path.length)
    .slice(0, 15)
    .map((x) => x.c);
}

export class EtsyPublisher implements PublishAdapter {
  readonly channel = "etsy" as const;
  private token: string | null = null;

  constructor(
    private readonly cfg: { app: EtsyApp; refreshToken: string; shopId: string; scopes: string[]; saveRefreshToken: (t: string) => Promise<void>; fetch?: FetchLike },
  ) {}

  needsReconnect(): boolean {
    return !ETSY_PUBLISH_SCOPES.every((s) => this.cfg.scopes.includes(s));
  }

  private get f(): FetchLike {
    return this.cfg.fetch ?? fetch;
  }

  private async auth(): Promise<string> {
    if (this.token) return this.token;
    try {
      const t = await etsyRefresh(this.f, this.cfg.app, this.cfg.refreshToken);
      if (t.refreshToken !== this.cfg.refreshToken) await this.cfg.saveRefreshToken(t.refreshToken);
      this.token = t.accessToken;
      return t.accessToken;
    } catch {
      throw new PublishError("The Etsy sign-in expired. Reconnect Etsy (Connectors) and try again.", true);
    }
  }

  private async call(method: string, path: string, body?: URLSearchParams | FormData | { json: unknown }): Promise<unknown> {
    const token = await this.auth();
    const json = body && !(body instanceof URLSearchParams) && !(body instanceof FormData) ? JSON.stringify(body.json) : null;
    let res: Response;
    try {
      res = await this.f(`${API}${path}`, {
        method,
        headers: { "x-api-key": `${this.cfg.app.keystring}:${this.cfg.app.secret}`, authorization: `Bearer ${token}`, accept: "application/json", ...(json ? { "content-type": "application/json" } : {}) },
        body: json ?? (body as URLSearchParams | FormData | undefined),
        signal: AbortSignal.timeout(60_000),
      });
    } catch {
      throw new PublishError("Etsy did not answer. Please try again.");
    }
    const text = await res.text();
    if (res.status === 401) throw new PublishError("The Etsy sign-in expired. Reconnect Etsy (Connectors) and try again.", true);
    if (res.status >= 400) {
      let msg = text.slice(0, 300);
      try {
        msg = (JSON.parse(text) as { error?: string }).error ?? msg;
      } catch {
        /* text */
      }
      throw new PublishError(`Etsy: ${msg}`);
    }
    return text ? JSON.parse(text) : {};
  }

  async categories(q: string): Promise<CategoryChoice[]> {
    if (!taxonomyCache || Date.now() - taxonomyCache.at > 24 * 3600_000) {
      const j = (await this.call("GET", "/seller-taxonomy/nodes")) as { results?: Node[] };
      taxonomyCache = { at: Date.now(), flat: flattenTaxonomy(j.results ?? []) };
    }
    return searchTaxonomy(taxonomyCache.flat, q);
  }

  async fields(categoryId: string): Promise<ListingField[]> {
    if (!/^\d{1,10}$/.test(categoryId)) return [];
    const j = (await this.call("GET", `/seller-taxonomy/nodes/${categoryId}/properties`)) as {
      results?: { property_id?: number; display_name?: string; name?: string; is_required?: boolean; possible_values?: { value_id?: number; name?: string }[]; supports_attributes?: boolean }[];
    };
    return (j.results ?? [])
      .filter((p) => p.property_id && (p.is_required || p.supports_attributes !== false))
      .slice(0, 40)
      .map((p) => {
        const values = (p.possible_values ?? []).filter((v) => v.value_id && v.name).slice(0, 300);
        return {
          key: String(p.property_id),
          label: p.display_name || p.name || String(p.property_id),
          required: Boolean(p.is_required),
          kind: values.length ? ("select" as const) : ("text" as const),
          options: values.length ? values.map((v) => ({ value: String(v.value_id), label: v.name! })) : undefined,
        };
      });
  }

  async options(): Promise<ListingField[]> {
    const shop = this.cfg.shopId;
    const safe = async <T,>(path: string): Promise<T[]> => ((await this.call("GET", path).catch(() => ({ results: [] }))) as { results?: T[] }).results ?? [];
    const [ship, ready, ret] = await Promise.all([
      safe<{ shipping_profile_id?: number; title?: string }>(`/shops/${shop}/shipping-profiles`),
      safe<{ readiness_state_id?: number; readiness_state_definition_id?: number; id?: number; readiness_state?: string; min_processing_time?: number; max_processing_time?: number }>(`/shops/${shop}/readiness-state-definitions`),
      safe<{ return_policy_id?: number; accepts_returns?: boolean; return_deadline?: number }>(`/shops/${shop}/policies/return`),
    ]);
    const year = new Date().getFullYear();
    return [
      { key: "who_made", label: "Who made it", required: true, kind: "select", options: [{ value: "i_did", label: "I did" }, { value: "collective", label: "A member of my shop" }, { value: "someone_else", label: "Another company or person" }] },
      { key: "when_made", label: "When was it made", required: true, kind: "select", freeText: true, options: [{ value: "made_to_order", label: "Made to order" }, { value: `2020_${year}`, label: `2020–${year}` }, { value: "2010_2019", label: "2010–2019" }] },
      { key: "is_supply", label: "What is it", required: true, kind: "select", options: [{ value: "false", label: "A finished product" }, { value: "true", label: "A supply or tool to make things" }] },
      { key: "shipping_profile_id", label: "Shipping profile", required: true, kind: "select", options: ship.filter((x) => x.shipping_profile_id).map((x) => ({ value: String(x.shipping_profile_id), label: x.title ?? String(x.shipping_profile_id) })), help: "Made in Etsy: Shop Manager → Settings → Shipping settings." },
      {
        key: "readiness_state_id",
        label: "Processing profile",
        required: true,
        kind: "select",
        options: ready
          .map((x) => ({ id: x.readiness_state_id ?? x.readiness_state_definition_id ?? x.id, x }))
          .filter((r) => r.id)
          .map(({ id, x }) => ({ value: String(id), label: `${x.readiness_state === "made_to_order" ? "Made to order" : "Ready to ship"}${x.min_processing_time ? `, ${x.min_processing_time}–${x.max_processing_time ?? x.min_processing_time} days` : ""}` })),
        help: "Made in Etsy: Shop Manager → Settings → Shipping settings → Processing profiles.",
      },
      { key: "return_policy_id", label: "Return policy", required: false, kind: "select", options: ret.filter((x) => x.return_policy_id).map((x) => ({ value: String(x.return_policy_id), label: x.accepts_returns ? `Returns within ${x.return_deadline ?? 30} days` : "No returns" })) },
      { key: "tags", label: "Tags (up to 13, separated by |)", required: false, kind: "text", help: "Words buyers search for, up to 20 characters each." },
    ];
  }

  async publish(p: CatalogProduct, s: ListingSettings, images: string[], state: Record<string, unknown>, download?: Downloader): Promise<PublishResult> {
    if (!s.categoryId) throw new PublishError("Choose the Etsy category first.");
    const o = s.options ?? {};
    for (const k of ["who_made", "when_made", "is_supply", "shipping_profile_id", "readiness_state_id"]) if (!o[k]) throw new PublishError("Fill in the Etsy settings: who made it, when, what it is, shipping and processing profiles.");
    const props = await this.fields(s.categoryId);
    const values = fieldValues(props, p, s.fields);
    const missing = missingFields(props, values);
    if (missing.length) throw new PublishError(`Etsy needs these fields for this category: ${missing.join(", ")}.`);
    const { price, quantity } = effectivePriceQty(p, s);
    if (!price || price < 0.2) throw new PublishError("Set a price of at least $0.20 (on the product or for Etsy).");
    if (quantity < 1) throw new PublishError("Etsy needs a quantity of at least 1.");
    if (!images.length) throw new PublishError("Etsy needs at least one picture.");
    const shop = this.cfg.shopId;
    const base = new URLSearchParams({
      quantity: String(Math.min(quantity, 999)),
      title: (s.title?.trim() || p.title).slice(0, 140),
      description: s.description?.trim() || p.description || p.title,
      price: price.toFixed(2),
      who_made: o.who_made!,
      when_made: o.when_made!,
      is_supply: o.is_supply === "true" ? "true" : "false",
      taxonomy_id: s.categoryId,
      shipping_profile_id: o.shipping_profile_id!,
      readiness_state_id: o.readiness_state_id!,
      type: "physical",
      sku: p.sku.slice(0, 32),
    });
    if (o.return_policy_id) base.set("return_policy_id", o.return_policy_id);
    const tags = splitValues(o.tags ?? "", true).map((x) => x.slice(0, 20)).slice(0, 13);
    if (tags.length) base.set("tags", tags.join(","));
    if (p.weightLb) {
      base.set("item_weight", String(p.weightLb));
      base.set("item_weight_unit", "lb");
    }

    let listingId = typeof state.listingId === "string" ? state.listingId : "";
    if (listingId) {
      await this.call("PATCH", `/shops/${shop}/listings/${listingId}`, base);
    } else {
      const created = (await this.call("POST", `/shops/${shop}/listings`, base)) as { listing_id?: number };
      if (!created.listing_id) throw new PublishError("Etsy did not create the listing. Please try again.");
      listingId = String(created.listing_id);
    }

    const uploaded: string[] = Array.isArray(state.images) ? [...(state.images as string[])] : [];
    return keepingState(() => ({ listingId, images: uploaded }), async () => {
    // Pictures: each one uploaded once (Etsy keeps them with the listing); library links change, so they are known by file id.
    const todo = images.slice(0, MAX_IMAGES).filter((url) => !uploaded.includes(imageKey(url)));
    if (todo.length && !download) throw new PublishError("Pictures could not be read.");
    for (const url of todo) {
      if (uploaded.length >= MAX_IMAGES) break;
      const file = await download!(url);
      const form = new FormData();
      form.set("image", new Blob([new Uint8Array(file.bytes)], { type: file.type }), file.name);
      form.set("rank", String(uploaded.length + 1));
      await this.call("POST", `/shops/${shop}/listings/${listingId}/images`, form);
      uploaded.push(imageKey(url));
    }

    // Category properties (Color, Material…).
    for (const prop of props) {
      const v = (values[prop.key] ?? "").trim();
      if (!v) continue;
      const body = new URLSearchParams();
      if (prop.options?.length) {
        for (const id of splitValues(v, true)) {
          body.append("value_ids", id);
          body.append("values", prop.options.find((x) => x.value === id)?.label ?? id);
        }
      } else {
        body.append("values", v);
      }
      await this.call("PUT", `/shops/${shop}/listings/${listingId}/properties/${prop.key}`, body);
    }

    await this.call("PATCH", `/shops/${shop}/listings/${listingId}`, new URLSearchParams({ state: "active" }));
    return { externalId: listingId, url: `https://www.etsy.com/listing/${listingId}`, state: { listingId, images: uploaded } };
    });
  }

  async updateStock(p: CatalogProduct, _s: ListingSettings, state: Record<string, unknown>, quantity: number, price: number): Promise<Record<string, unknown>> {
    const listingId = typeof state.listingId === "string" ? state.listingId : "";
    if (!listingId) throw new PublishError("Publish on Etsy once more: the Etsy listing is not known.");
    // Etsy keeps stock and price in the listing's inventory (one product, no variations).
    await this.call("PUT", `/listings/${listingId}/inventory`, {
      json: { products: [{ sku: p.sku.slice(0, 32), property_values: [], offerings: [{ price: Number(price.toFixed(2)), quantity: Math.min(quantity, 999), is_enabled: true }] }], price_on_property: [], quantity_on_property: [], sku_on_property: [] },
    });
    return state;
  }
}
