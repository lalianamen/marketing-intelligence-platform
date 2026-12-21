import type { FetchLike } from "../connectors/google";
import { assertPublicHost } from "../net/publicUrl";
import type { WooCreds } from "../connectors/woocommerce";
import type { CatalogProduct } from "../../lib/catalog";
import { effectivePriceQty, fieldValues, splitValues, type CategoryChoice, type ListingField, type ListingSettings } from "../../lib/publish";
import { imageKey } from "./etsy";
import { RULES } from "../../lib/marketplaceRules";
import { PublishError, type PublishAdapter, type PublishResult } from "./types";

// WooCommerce publishing: REST API v3 `POST /products` (simple product: price, SKU, stock,
// pictures by link, the shop's own category and global attributes), later `PUT /products/{id}`.
// Needs a Read/Write key (the "Connect" button asks for it since 2026-12-21; a read-only key gets
// woocommerce_rest_cannot_create → reconnect).
// Status: unit-tested against mocked HTTP; NOT verified live.

export class WooPublisher implements PublishAdapter {
  readonly channel = "woocommerce" as const;
  readonly categoryOptional = true;

  constructor(private readonly cfg: { creds: WooCreds; scopes: string[]; fetch?: FetchLike; check?: (url: string) => Promise<unknown> }) {}

  needsReconnect(): boolean {
    return false; // a key pasted by hand may be Read/Write; a read-only key is found at the first publish
  }

  private async call(method: string, path: string, body?: unknown, params: Record<string, string> = {}): Promise<unknown> {
    const url = new URL(`${this.cfg.creds.url}/wp-json/wc/v3${path}`);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    try {
      await (this.cfg.check ?? assertPublicHost)(url.toString());
    } catch {
      throw new PublishError("The shop address is not a public website.");
    }
    let res: Response;
    try {
      res = await (this.cfg.fetch ?? fetch)(url.toString(), {
        method,
        headers: {
          authorization: `Basic ${Buffer.from(`${this.cfg.creds.key}:${this.cfg.creds.secret}`).toString("base64")}`,
          accept: "application/json",
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.timeout(90_000),
      });
    } catch {
      throw new PublishError("The shop did not answer. Please try again.");
    }
    const text = await res.text();
    let json: { code?: string; message?: string } & Record<string, unknown> = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      throw new PublishError("The shop answered with a web page instead of data. Check that WooCommerce is on and the address is right.");
    }
    if (res.ok) return json;
    if (res.status === 401 || /woocommerce_rest_cannot_(create|edit)|woocommerce_rest_authentication_error/.test(json.code ?? "")) {
      throw new PublishError("The WooCommerce key may only read. Connect WooCommerce again (the button asks for Read/Write), or make a Read/Write key in WooCommerce → Settings → Advanced → REST API.", true);
    }
    if (method === "PUT" && (res.status === 404 || /invalid_id/.test(json.code ?? ""))) throw Object.assign(new PublishError("gone"), { gone: true });
    throw new PublishError(`WooCommerce: ${String(json.message ?? `error ${res.status}`).replace(/<[^>]+>/g, "").slice(0, 300)}`);
  }

  async categories(q: string): Promise<CategoryChoice[]> {
    const query = q.trim().slice(0, 100);
    if (!query) return [];
    const list = (await this.call("GET", "/products/categories", undefined, { search: query, per_page: "20" })) as unknown as { id?: number; name?: string; parent?: number }[];
    return (Array.isArray(list) ? list : []).filter((c) => c.id).map((c) => ({ id: String(c.id), name: decode(c.name ?? ""), path: decode(c.name ?? "") }));
  }

  /** The shop's global attributes (Products → Attributes), each with its terms. */
  async fields(): Promise<ListingField[]> {
    const attrs = (await this.call("GET", "/products/attributes")) as unknown as { id?: number; name?: string }[];
    const out: ListingField[] = [];
    for (const a of (Array.isArray(attrs) ? attrs : []).slice(0, 20)) {
      if (!a.id || !a.name) continue;
      const terms = (await this.call("GET", `/products/attributes/${a.id}/terms`, undefined, { per_page: "100" }).catch(() => [])) as unknown as { name?: string }[];
      const opts = (Array.isArray(terms) ? terms : []).map((x) => decode(x.name ?? "")).filter(Boolean);
      out.push({ key: `attr:${a.id}`, label: decode(a.name), required: false, kind: opts.length ? "select" : "text", multi: true, freeText: true, options: opts.length ? opts.map((x) => ({ value: x, label: x })) : undefined });
    }
    out.push({ key: "tags", label: "Tags", required: false, kind: "text", multi: true, max: 1000 });
    return out;
  }

  async options(): Promise<ListingField[]> {
    return [
      { key: "status", label: "Status in the shop", required: true, kind: "select", options: [{ value: "publish", label: "Published (for sale)" }, { value: "draft", label: "Draft (hidden)" }] },
      { key: "salePrice", label: "Sale price (optional)", required: false, kind: "text", max: 20, help: "Shown crossed-out next to the regular price." },
    ];
  }

  async publish(p: CatalogProduct, s: ListingSettings, images: string[], state: Record<string, unknown>): Promise<PublishResult> {
    const o = s.options ?? {};
    const { price, quantity } = effectivePriceQty(p, s);
    if (price === null) throw new PublishError("Set a price (on the product or for WooCommerce).");
    const fields = await this.fields();
    const v = fieldValues(fields, p, s.fields);
    const keys = images.map(imageKey);
    let id = typeof state.productId === "number" ? state.productId : 0;
    const sameImages = JSON.stringify(state.imageKeys ?? null) === JSON.stringify(keys);
    const sale = (o.salePrice ?? "").trim().replace(/[$,]/g, "");
    if (sale && !(Number(sale) > 0 && Number(sale) < price)) throw new PublishError("The sale price must be lower than the price.");
    const body: Record<string, unknown> = {
      name: (s.title?.trim() || p.title).slice(0, 200),
      type: "simple",
      status: o.status === "draft" ? "draft" : "publish",
      sku: p.sku,
      regular_price: price.toFixed(2),
      sale_price: sale ? Number(sale).toFixed(2) : "",
      description: s.description?.trim() || p.description,
      manage_stock: true,
      stock_quantity: quantity,
      ...(p.weightLb ? { weight: String(p.weightLb) } : {}),
      ...(p.dimensionsIn.length || p.dimensionsIn.width || p.dimensionsIn.height ? { dimensions: { length: String(p.dimensionsIn.length ?? ""), width: String(p.dimensionsIn.width ?? ""), height: String(p.dimensionsIn.height ?? "") } } : {}),
      ...(s.categoryId && /^\d+$/.test(s.categoryId) ? { categories: [{ id: Number(s.categoryId) }] } : {}),
      attributes: fields
        .filter((f) => f.key.startsWith("attr:") && (v[f.key] ?? "").trim())
        .map((f) => ({ id: Number(f.key.slice(5)), options: splitValues(v[f.key]!, true), visible: true })),
      tags: splitValues(v.tags ?? "", true).map((name) => ({ name })),
      // Pictures only when they changed: the shop downloads each link again and keeps copies.
      ...(sameImages && id ? {} : { images: images.slice(0, RULES.woocommerce.images.max).map((src) => ({ src })) }),
    };
    let res: { id?: number; permalink?: string } | null = null;
    if (id) {
      try {
        res = (await this.call("PUT", `/products/${id}`, body)) as { id?: number; permalink?: string };
      } catch (e) {
        if (!(e as { gone?: boolean }).gone) throw e;
        id = 0; // deleted in the shop: make it again
        body.images = images.slice(0, RULES.woocommerce.images.max).map((src) => ({ src }));
      }
    }
    if (!id) res = (await this.call("POST", "/products", body)) as { id?: number; permalink?: string };
    if (!res?.id) throw new PublishError("WooCommerce did not save the product. Please try again.");
    return { externalId: String(res.id), url: res.permalink ?? null, state: { productId: res.id, imageKeys: keys } };
  }

  async updateStock(_p: CatalogProduct, _s: ListingSettings, state: Record<string, unknown>, quantity: number, price: number): Promise<Record<string, unknown>> {
    const id = typeof state.productId === "number" ? state.productId : 0;
    if (!id) throw new PublishError("Publish on WooCommerce once more: the shop's product is not known.");
    await this.call("PUT", `/products/${id}`, { manage_stock: true, stock_quantity: quantity, regular_price: price.toFixed(2) });
    return state;
  }
}

const decode = (s: string) => s.replace(/&amp;/g, "&").replace(/&#0?39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">");
