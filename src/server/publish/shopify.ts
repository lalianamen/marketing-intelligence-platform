import type { FetchLike } from "../connectors/google";
import { ConnectorError } from "../connectors/types";
import { shopifyGraphql, shopifyToken, type ShopifyCreds } from "../connectors/shopify";
import type { CatalogProduct } from "../../lib/catalog";
import { effectivePriceQty, fieldValues, splitValues, type CategoryChoice, type ListingField, type ListingSettings } from "../../lib/publish";
import { imageKey } from "./etsy";
import { RULES } from "../../lib/marketplaceRules";
import { PublishError, type PublishAdapter, type PublishResult } from "./types";

// Shopify publishing: one productSet call (Admin GraphQL) creates or updates the product with its
// single variant (price, SKU, barcode, stock at the chosen location) and pictures; then, when the
// app may, the product is shown in the chosen sales channels (publishablePublish).
// Category = Shopify's Standard Product Taxonomy (optional). The store owner's own app (Dev
// Dashboard) needs the scopes write_products, write_inventory and read_locations;
// write_publications + read_publications to show the product in sales channels.
// Status: unit-tested against mocked HTTP; NOT verified live.

export const SHOPIFY_PUBLISH_SCOPES = ["write_products", "write_inventory", "read_locations"];

const SET = `mutation Set($input: ProductSetInput!, $identifier: ProductSetIdentifiers) {
  productSet(synchronous: true, input: $input, identifier: $identifier) {
    product { id handle onlineStoreUrl }
    userErrors { field message code }
  }
}`;

export class ShopifyPublisher implements PublishAdapter {
  readonly channel = "shopify" as const;
  readonly categoryOptional = true;
  private token: string | null = null;
  private scopes: string[] | null = null;

  constructor(private readonly cfg: { creds: ShopifyCreds; fetch?: FetchLike }) {}

  needsReconnect(): boolean {
    return false; // the store owner's app has its own scopes (checked in options())
  }

  private get f(): FetchLike {
    return this.cfg.fetch ?? fetch;
  }

  private async gql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
    try {
      this.token ??= await shopifyToken(this.f, this.cfg.creds);
      return await shopifyGraphql<T>(this.f, this.cfg.creds.shop, this.token, query, variables);
    } catch (e) {
      if (e instanceof ConnectorError) {
        if (e.code === "auth_expired") throw new PublishError("Shopify did not accept the app's keys. Check the app in the Dev Dashboard and connect Shopify again.", true);
        if (e.code === "permission_denied") throw new PublishError(MISSING_SCOPES);
        if (e.code === "rate_limited") throw new PublishError("Shopify asks to slow down. Please try again in a minute.");
        if (e.code === "timeout") throw new PublishError("Shopify did not answer. Please try again.");
        throw new PublishError(`Shopify: ${e.message.replace(/^shopify: /, "")}`);
      }
      throw e;
    }
  }

  private async appScopes(): Promise<string[]> {
    if (!this.scopes) {
      const d = await this.gql<{ currentAppInstallation?: { accessScopes?: { handle?: string }[] } }>("{ currentAppInstallation { accessScopes { handle } } }");
      this.scopes = (d.currentAppInstallation?.accessScopes ?? []).map((s) => s.handle ?? "");
    }
    return this.scopes;
  }

  private async checkScopes(): Promise<string[]> {
    const have = await this.appScopes();
    // write_x includes read_x.
    const missing = SHOPIFY_PUBLISH_SCOPES.filter((s) => !have.includes(s) && !(s.startsWith("read_") && have.includes(s.replace("read_", "write_"))));
    if (missing.length) throw new PublishError(MISSING_SCOPES);
    return have;
  }

  async categories(q: string): Promise<CategoryChoice[]> {
    const query = q.trim().slice(0, 100);
    if (!query) return [];
    const d = await this.gql<{ taxonomy?: { categories?: { nodes?: { id?: string; name?: string; fullName?: string }[] } } }>(
      "query Cat($q: String!) { taxonomy { categories(search: $q, first: 15) { nodes { id name fullName } } } }",
      { q: query },
    );
    return (d.taxonomy?.categories?.nodes ?? []).filter((n) => n.id).map((n) => ({ id: n.id!, name: n.name ?? "", path: (n.fullName ?? n.name ?? "").replace(/ > /g, " › ") }));
  }

  async fields(): Promise<ListingField[]> {
    return [
      { key: "productType", label: "Product type", required: false, kind: "text", max: 255, help: "Your own grouping in Shopify, for example Mugs." },
      { key: "vendor", label: "Vendor", required: false, kind: "text", max: 255 },
      { key: "tags", label: "Tags", required: false, kind: "text", multi: true, max: 2000 },
    ];
  }

  async options(): Promise<ListingField[]> {
    const have = await this.checkScopes();
    const d = await this.gql<{ locations?: { nodes?: { id?: string; name?: string }[] } }>("{ locations(first: 50) { nodes { id name } } }");
    const pubs = have.includes("write_publications");
    const out: ListingField[] = [
      { key: "locationId", label: "Stock location", required: true, kind: "select", options: (d.locations?.nodes ?? []).filter((l) => l.id).map((l) => ({ value: l.id!, label: l.name ?? l.id! })) },
      {
        key: "status",
        label: "Status in Shopify",
        required: true,
        kind: "select",
        options: [{ value: "ACTIVE", label: "Active (for sale)" }, { value: "DRAFT", label: "Draft (hidden)" }],
        ...(pubs ? {} : { help: "To show products in your Online Store automatically, add the scopes write_publications and read_publications to your Shopify app. Without them, turn the channel on in Shopify." }),
      },
    ];
    if (pubs) {
      const p = await this.gql<{ publications?: { nodes?: { id?: string; name?: string }[] } }>("{ publications(first: 20) { nodes { id name } } }");
      out.push({ key: "publications", label: "Sales channels", required: false, kind: "select", multi: true, freeText: true, options: (p.publications?.nodes ?? []).filter((x) => x.id).map((x) => ({ value: x.name ?? x.id!, label: x.name ?? x.id! })), help: "Channel names separated by |, for example Online Store." });
    }
    return out;
  }

  async publish(p: CatalogProduct, s: ListingSettings, images: string[], state: Record<string, unknown>): Promise<PublishResult> {
    const have = await this.checkScopes();
    const o = s.options ?? {};
    if (!o.locationId) throw new PublishError("Choose the Shopify location that holds the stock.");
    const { price, quantity } = effectivePriceQty(p, s);
    if (price === null) throw new PublishError("Set a price (on the product or for Shopify).");
    const fields = await this.fields();
    const v = fieldValues(fields, p, s.fields);
    const productId = typeof state.productId === "string" ? state.productId : "";
    const keys = images.map(imageKey);
    const sameImages = JSON.stringify(state.imageKeys ?? null) === JSON.stringify(keys);
    const input: Record<string, unknown> = {
      title: (s.title?.trim() || p.title).slice(0, 255),
      descriptionHtml: textToHtml(s.description?.trim() || p.description),
      vendor: (v.vendor || p.brand).slice(0, 255) || undefined,
      productType: v.productType || undefined,
      tags: splitValues(v.tags ?? "", true),
      status: o.status === "DRAFT" ? "DRAFT" : "ACTIVE",
      ...(s.categoryId ? { category: s.categoryId } : {}),
      productOptions: [{ name: "Title", values: [{ name: "Default Title" }] }],
      variants: [
        {
          optionValues: [{ optionName: "Title", name: "Default Title" }],
          price: price.toFixed(2),
          ...(p.gtin ? { barcode: p.gtin } : {}),
          inventoryItem: { sku: p.sku, tracked: true, ...(p.weightLb ? { measurement: { weight: { value: p.weightLb, unit: "POUNDS" } } } : {}) },
          inventoryQuantities: [{ locationId: o.locationId, name: "available", quantity }],
        },
      ],
      // Pictures only when they changed: sending them again would add copies.
      ...(sameImages && productId ? {} : { files: images.slice(0, RULES.shopify.images.max).map((u) => ({ originalSource: u, contentType: "IMAGE" })) }),
    };
    const d = await this.gql<{ productSet?: { product?: { id?: string; handle?: string; onlineStoreUrl?: string | null } | null; userErrors?: { field?: string[]; message?: string }[] } }>(SET, {
      input,
      ...(productId ? { identifier: { id: productId } } : {}),
    });
    const errs = d.productSet?.userErrors ?? [];
    if (errs.length || !d.productSet?.product?.id) throw new PublishError(`Shopify: ${errs.map((e) => e.message ?? "").filter(Boolean).join("; ").slice(0, 400) || "the product was not saved."}`);
    const prod = d.productSet.product;
    // Sales channels (names chosen by the person, matched to the store's channels).
    const wanted = splitValues(o.publications ?? "", true).map((x) => x.toLowerCase());
    if (wanted.length && have.includes("write_publications")) {
      const pubs = await this.gql<{ publications?: { nodes?: { id?: string; name?: string }[] } }>("{ publications(first: 20) { nodes { id name } } }");
      const ids = (pubs.publications?.nodes ?? []).filter((x) => x.id && wanted.includes((x.name ?? "").toLowerCase())).map((x) => ({ publicationId: x.id! }));
      if (ids.length) {
        const r = await this.gql<{ publishablePublish?: { userErrors?: { message?: string }[] } }>(
          "mutation Pub($id: ID!, $input: [PublicationInput!]!) { publishablePublish(id: $id, input: $input) { userErrors { message } } }",
          { id: prod.id, input: ids },
        );
        const pe = r.publishablePublish?.userErrors ?? [];
        if (pe.length) throw Object.assign(new PublishError(`Shopify saved the product but did not show it in the channel: ${pe.map((e) => e.message).join("; ").slice(0, 300)}`), { state: { productId: prod.id, imageKeys: keys } });
      }
    }
    const numeric = prod.id!.split("/").pop() ?? prod.id!;
    const url = prod.onlineStoreUrl || `https://${this.cfg.creds.shop}/admin/products/${numeric}`;
    return { externalId: prod.id!, url, state: { productId: prod.id, handle: prod.handle, imageKeys: keys } };
  }

  async updateStock(_p: CatalogProduct, s: ListingSettings, state: Record<string, unknown>, quantity: number, price: number): Promise<Record<string, unknown>> {
    const productId = typeof state.productId === "string" ? state.productId : "";
    const locationId = s.options?.locationId ?? "";
    if (!productId || !locationId) throw new PublishError("Publish on Shopify once more: the Shopify product is not known.");
    const d = await this.gql<{ product?: { variants?: { nodes?: { id?: string; inventoryItem?: { id?: string } }[] } } | null }>(
      "query V($id: ID!) { product(id: $id) { variants(first: 1) { nodes { id inventoryItem { id } } } } }",
      { id: productId },
    );
    const v = d.product?.variants?.nodes?.[0];
    if (!v?.id || !v.inventoryItem?.id) throw new PublishError("The product is no longer in Shopify. Publish it again.");
    const inv = await this.gql<{ inventorySetQuantities?: { userErrors?: { message?: string }[] } }>(
      `mutation Q($input: InventorySetQuantitiesInput!, $key: String!) { inventorySetQuantities(input: $input) @idempotent(key: $key) { userErrors { message } } }`,
      { input: { name: "available", reason: "correction", quantities: [{ inventoryItemId: v.inventoryItem.id, locationId, quantity, changeFromQuantity: null }] }, key: crypto.randomUUID() },
    );
    const price2 = await this.gql<{ productVariantsBulkUpdate?: { userErrors?: { message?: string }[] } }>(
      "mutation P($pid: ID!, $v: [ProductVariantsBulkInput!]!) { productVariantsBulkUpdate(productId: $pid, variants: $v) { userErrors { message } } }",
      { pid: productId, v: [{ id: v.id, price: price.toFixed(2) }] },
    );
    const errs = [...(inv.inventorySetQuantities?.userErrors ?? []), ...(price2.productVariantsBulkUpdate?.userErrors ?? [])];
    if (errs.length) throw new PublishError(`Shopify: ${errs.map((e) => e.message).join("; ").slice(0, 300)}`);
    return state;
  }
}

const MISSING_SCOPES = "Your Shopify app may not add products yet. In the Shopify Dev Dashboard open your app → Versions → Create version, add the scopes write_products, write_inventory, read_locations, press Release, then Home → Install app again.";

/** Plain text → simple HTML paragraphs (Shopify stores the description as HTML). */
export function textToHtml(text: string): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return text
    .split(/\n{2,}/)
    .map((para) => para.trim())
    .filter(Boolean)
    .map((para) => `<p>${esc(para).replace(/\n/g, "<br>")}</p>`)
    .join("");
}
