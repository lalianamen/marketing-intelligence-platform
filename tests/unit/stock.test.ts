import { describe, expect, it, vi } from "vitest";
import type { CatalogProduct } from "@/lib/catalog";
import { mergeLines } from "@/server/stock";
import { EbayPublisher } from "@/server/publish/ebay";
import { ShopifyPublisher } from "@/server/publish/shopify";
import { WooPublisher } from "@/server/publish/woocommerce";
import { PublishError } from "@/server/publish/types";

vi.mock("server-only", () => ({}));

const product = (over: Partial<CatalogProduct> = {}): CatalogProduct => ({
  id: "p1", sku: "MUG-1", title: "Red ceramic mug", description: "A mug", brand: "Acme", condition: "new", price: 12.5, currency: "USD",
  quantity: 3, gtin: "", mpn: "", weightLb: null, dimensionsIn: {}, mediaIds: [], imageUrls: [],
  attributes: {}, source: "manual", status: "active", updatedAt: "", ...over,
} as CatalogProduct);

describe("order lines for shared stock", () => {
  it("joins the same product in one order and drops lines without SKU", () => {
    const base = { date: "2026-12-20", currency: "USD", refunds: 0 };
    const out = mergeLines([
      { ...base, orderId: "1", sku: "MUG-1", units: 1, sales: 10 },
      { ...base, orderId: "1", sku: "mug-1 ", units: 2, sales: 20 },
      { ...base, orderId: "1", sku: "", units: 5, sales: 50 },
      { ...base, orderId: "2", sku: "MUG-1", units: 1, sales: 10, cancelled: true },
    ] as never);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ orderId: "1", units: 3, sales: 30 });
    expect(out[1]).toMatchObject({ orderId: "2", cancelled: true });
  });
});

describe("sending stock and price", () => {
  it("eBay: one bulk call with the offer and the product", async () => {
    const sent: unknown[] = [];
    const f = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u.includes("oauth2/token")) return new Response(JSON.stringify({ access_token: "t" }));
      if (u.includes("bulk_update_price_quantity")) {
        sent.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify({ responses: [{ statusCode: 200 }] }));
      }
      return new Response("{}", { status: 500 });
    });
    const p = new EbayPublisher({ app: { appId: "a", certId: "c", ruName: "r" }, refreshToken: "rt", marketplace: "EBAY_US", scopes: [], fetch: f as never });
    await p.updateStock(product(), {}, { offerId: "O1", sku: "MUG-1" }, 2, 9.5);
    expect(JSON.stringify(sent[0])).toContain("O1");
    expect(JSON.stringify(sent[0])).toContain("9.5");
  });

  it("eBay: asks to publish again when the offer is unknown", async () => {
    const p = new EbayPublisher({ app: { appId: "a", certId: "c", ruName: "r" }, refreshToken: "rt", marketplace: "EBAY_US", scopes: [], fetch: vi.fn() as never });
    await expect(p.updateStock(product(), {}, {}, 2, 9.5)).rejects.toBeInstanceOf(PublishError);
  });

  it("WooCommerce: puts stock and price on the product", async () => {
    let body: Record<string, unknown> = {};
    let path = "";
    const f = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      path = `${init?.method} ${new URL(String(url)).pathname}`;
      body = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ id: 99 }));
    });
    const p = new WooPublisher({ creds: { url: "https://shop.example", key: "k", secret: "s" }, scopes: ["read_write"], fetch: f as never, check: async () => undefined });
    await p.updateStock(product(), {}, { productId: 99 }, 0, 12.5);
    expect(path).toBe("PUT /wp-json/wc/v3/products/99");
    expect(body).toEqual({ manage_stock: true, stock_quantity: 0, regular_price: "12.50" });
  });

  it("Shopify: sets stock at the chosen location and the price", async () => {
    const queries: { query: string; variables: Record<string, unknown> }[] = [];
    const f = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      const r = (b: unknown) => new Response(JSON.stringify(b));
      if (u.endsWith("/admin/oauth/access_token")) return r({ access_token: "t" });
      const q = JSON.parse(String(init?.body)) as { query: string; variables: Record<string, unknown> };
      queries.push(q);
      if (q.query.includes("inventorySetQuantities")) return r({ data: { inventorySetQuantities: { userErrors: [] } } });
      if (q.query.includes("productVariantsBulkUpdate")) return r({ data: { productVariantsBulkUpdate: { userErrors: [] } } });
      return r({ data: { product: { variants: { nodes: [{ id: "gid://shopify/ProductVariant/1", inventoryItem: { id: "gid://shopify/InventoryItem/1" } }] } } } });
    });
    const p = new ShopifyPublisher({ creds: { shop: "s.myshopify.com", clientId: "id", clientSecret: "sec" }, fetch: f as never });
    await p.updateStock(product(), { options: { locationId: "gid://shopify/Location/1" } }, { productId: "gid://shopify/Product/42" }, 4, 11);
    const inv = queries.find((q) => q.query.includes("inventorySetQuantities"))!;
    expect(JSON.stringify(inv.variables)).toContain("gid://shopify/Location/1");
    expect(JSON.stringify(inv.variables)).toContain('"quantity":4');
    expect(queries.some((q) => q.query.includes("productVariantsBulkUpdate"))).toBe(true);
  });
});
