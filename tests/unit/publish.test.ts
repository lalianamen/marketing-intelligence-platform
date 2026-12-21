import { describe, expect, it, vi } from "vitest";
import { checkProduct, parseCatalogCsv, type CatalogProduct } from "@/lib/catalog";
import { defaultFieldValue, effectivePriceQty, fieldValues, missingFields, splitValues, type ListingField } from "@/lib/publish";
import { aspectFields, EbayPublisher } from "@/server/publish/ebay";
import { flattenTaxonomy, imageKey, searchTaxonomy } from "@/server/publish/etsy";
import { keepingState, PublishError } from "@/server/publish/types";

vi.mock("server-only", () => ({}));

const product = (over: Partial<CatalogProduct> = {}): CatalogProduct => ({
  id: "p1", sku: "MUG-1", title: "Red ceramic mug", description: "A mug", brand: "Acme", condition: "new", price: 12.5, currency: "USD",
  quantity: 3, gtin: "012345678905", mpn: "M1", weightLb: 1, dimensionsIn: {}, mediaIds: [], imageUrls: ["https://x.example/a.jpg"],
  attributes: { color: "Red", Material: "Ceramic" }, source: "manual", status: "active", updatedAt: "", ...over,
});

describe("catalog CSV", () => {
  it("reads marketplace column names, pictures and extra fields", () => {
    const r = parseCatalogCsv("Variant SKU,Title,Variant Price,Image Src,Color\nA1,Mug,$9.99,https://x.example/1.jpg|https://x.example/2.jpg,Blue\n");
    expect(r.errors).toEqual([]);
    expect(r.products[0]).toMatchObject({ sku: "A1", title: "Mug", price: 9.99, imageUrls: ["https://x.example/1.jpg", "https://x.example/2.jpg"], attributes: { Color: "Blue" } });
  });
  it("flags missing title and repeated SKU", () => {
    const r = parseCatalogCsv("sku,title\nA,\nB,One\nB,Two\n");
    expect(r.errors.length).toBeGreaterThanOrEqual(2);
  });
  it("rejects a bad barcode", () => {
    const { problems } = checkProduct({ ...product(), gtin: "123" });
    expect(problems.length).toBeGreaterThan(0);
  });
});

describe("marketplace fields from the product", () => {
  const color: ListingField = { key: "Color", label: "Color", required: true, kind: "select", options: [{ value: "Red", label: "Red" }, { value: "Blue", label: "Blue" }] };
  it("takes an extra field with the same name, brand, UPC", () => {
    expect(defaultFieldValue(color, product())).toBe("Red");
    expect(defaultFieldValue({ key: "Brand", label: "Brand", required: true, kind: "text" }, product())).toBe("Acme");
    expect(defaultFieldValue({ key: "Brand", label: "Brand", required: true, kind: "text" }, product({ brand: "" }))).toBe("Unbranded");
    expect(defaultFieldValue({ key: "UPC", label: "UPC", required: false, kind: "text" }, product())).toBe("012345678905");
  });
  it("does not put a value outside the list into a closed list", () => {
    expect(defaultFieldValue(color, product({ attributes: { Color: "Green" } }))).toBe("");
  });
  it("saved values win; missing required are listed", () => {
    const v = fieldValues([color], product(), { Color: "Blue" });
    expect(v.Color).toBe("Blue");
    expect(missingFields([color], { Color: " " })).toEqual(["Color"]);
  });
  it("splits several values and uses own price", () => {
    expect(splitValues("Red | Blue", true)).toEqual(["Red", "Blue"]);
    expect(splitValues("Red | Blue", false)).toEqual(["Red | Blue"]);
    expect(effectivePriceQty(product(), { price: "15", quantity: "" })).toEqual({ price: 15, quantity: 3 });
  });
});

describe("eBay", () => {
  it("keeps required and recommended item specifics", () => {
    const f = aspectFields([
      { localizedAspectName: "Brand", aspectConstraint: { aspectRequired: true, aspectMode: "FREE_TEXT" }, aspectValues: [{ localizedValue: "Acme" }] },
      { localizedAspectName: "Color", aspectConstraint: { aspectUsage: "RECOMMENDED", itemToAspectCardinality: "MULTI", aspectMode: "SELECTION_ONLY" }, aspectValues: [{ localizedValue: "Red" }] },
      { localizedAspectName: "Other", aspectConstraint: { aspectUsage: "OPTIONAL" } },
    ]);
    expect(f.map((x) => x.key)).toEqual(["Brand", "Color"]);
    expect(f[0]).toMatchObject({ required: true, freeText: true });
    expect(f[1]).toMatchObject({ required: false, multi: true, freeText: false });
  });

  it("asks to reconnect without the publish permission", () => {
    const p = new EbayPublisher({ app: { appId: "a", certId: "c", ruName: "r" }, refreshToken: "rt", marketplace: "EBAY_US", scopes: [] });
    expect(p.needsReconnect()).toBe(true);
  });

  it("publishes: location, item, offer, publish", async () => {
    const calls: string[] = [];
    const f = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      calls.push(`${init?.method ?? "GET"} ${u.replace("https://api.ebay.com", "")}`);
      const r = (s: number, b: unknown) => new Response(JSON.stringify(b), { status: s });
      if (u.includes("/identity/v1/oauth2/token")) return r(200, { access_token: "t" });
      if (u.includes("get_default_category_tree_id")) return r(200, { categoryTreeId: "0" });
      if (u.includes("get_item_aspects_for_category")) return r(200, { aspects: [{ localizedAspectName: "Color", aspectConstraint: { aspectRequired: true }, aspectValues: [{ localizedValue: "Red" }] }] });
      if (u.endsWith("/location/mip-default")) return r(409, { errors: [{ message: "Location already exists" }] });
      if (u.includes("/inventory_item/")) return new Response(null, { status: 204 });
      if (u.endsWith("/sell/inventory/v1/offer") && init?.method === "POST") return r(201, { offerId: "O1" });
      if (u.endsWith("/offer/O1/publish")) return r(200, { listingId: "L9" });
      return r(500, {});
    });
    const p = new EbayPublisher({ app: { appId: "a", certId: "c", ruName: "r" }, refreshToken: "rt", marketplace: "EBAY_US", scopes: ["https://api.ebay.com/oauth/api_scope/sell.inventory", "https://api.ebay.com/oauth/api_scope/sell.account.readonly"], fetch: f as never });
    const res = await p.publish(product(), { categoryId: "123", options: { fulfillmentPolicyId: "F", paymentPolicyId: "P", returnPolicyId: "R", postalCode: "91201" } }, ["https://x.example/a.jpg"], {});
    expect(res).toMatchObject({ externalId: "L9", url: "https://www.ebay.com/itm/L9", state: { offerId: "O1", listingId: "L9" } });
    expect(calls.filter((c) => c.startsWith("POST /sell") || c.startsWith("PUT /sell"))).toEqual([
      "POST /sell/inventory/v1/location/mip-default",
      "PUT /sell/inventory/v1/inventory_item/MUG-1",
      "POST /sell/inventory/v1/offer",
      "POST /sell/inventory/v1/offer/O1/publish",
    ]);
  });

  it("stops before calling eBay when policies are missing", async () => {
    const f = vi.fn(async (url: string | URL | Request) => {
      const u = String(url);
      if (u.includes("oauth2/token")) return new Response(JSON.stringify({ access_token: "t" }));
      if (u.includes("tree_id")) return new Response(JSON.stringify({ categoryTreeId: "0" }));
      return new Response(JSON.stringify({ aspects: [] }));
    });
    const p = new EbayPublisher({ app: { appId: "a", certId: "c", ruName: "r" }, refreshToken: "rt", marketplace: "EBAY_US", scopes: [], fetch: f as never });
    await expect(p.publish(product(), { categoryId: "123", options: {} }, ["https://x.example/a.jpg"], {})).rejects.toBeInstanceOf(PublishError);
  });
});

describe("Etsy", () => {
  const tree = [{ id: 1, name: "Home & Living", children: [{ id: 2, name: "Kitchen", children: [{ id: 3, name: "Mugs" }, { id: 4, name: "Plates" }] }] }, { id: 5, name: "Toys" }];
  it("flattens the category tree and finds by words", () => {
    const flat = flattenTaxonomy(tree as never);
    expect(flat.map((c) => c.id)).toEqual(["3", "4", "5"]);
    expect(flat[0]!.path).toBe("Home & Living › Kitchen › Mugs");
    expect(searchTaxonomy(flat, "ceramic mugs")[0]!.id).toBe("3");
    expect(searchTaxonomy(flat, "")).toEqual([]);
  });
  it("same library picture whatever the link expiry", () => {
    const id = "11111111-2222-3333-4444-555555555555";
    expect(imageKey(`https://app.example/api/studio/file/${id}.1.a/x.jpg`)).toBe(imageKey(`https://app.example/api/studio/file/${id}.2.b/x.jpg`));
  });
});

describe("partial publish", () => {
  it("keeps what was done when a later step fails", async () => {
    const err = await keepingState(() => ({ listingId: 7 }), async () => { throw new PublishError("x"); }).catch((e) => e);
    expect(err).toBeInstanceOf(PublishError);
    expect((err as PublishError).state).toEqual({ listingId: 7 });
  });
});

import { ShopifyPublisher, textToHtml } from "@/server/publish/shopify";
import { WooPublisher } from "@/server/publish/woocommerce";

describe("Shopify", () => {
  const creds = { shop: "s.myshopify.com", clientId: "id", clientSecret: "sec" };
  const make = (scopes: string[], onSet: (vars: Record<string, unknown>) => unknown) => {
    const bodies: string[] = [];
    const f = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      const r = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
      if (u.endsWith("/admin/oauth/access_token")) return r({ access_token: "t" });
      const { query, variables } = JSON.parse(String(init?.body)) as { query: string; variables: Record<string, unknown> };
      bodies.push(query);
      if (query.includes("currentAppInstallation")) return r({ data: { currentAppInstallation: { accessScopes: scopes.map((handle) => ({ handle })) } } });
      if (query.includes("productSet")) return r({ data: { productSet: onSet(variables) } });
      if (query.includes("publications")) return r({ data: { publications: { nodes: [{ id: "gid://shopify/Publication/1", name: "Online Store" }] } } });
      if (query.includes("publishablePublish")) return r({ data: { publishablePublish: { userErrors: [] } } });
      return r({ data: {} });
    });
    return { p: new ShopifyPublisher({ creds, fetch: f as never }), bodies };
  };

  it("explains missing app scopes", async () => {
    const { p } = make(["read_orders"], () => ({}));
    await expect(p.options()).rejects.toThrow(/write_products, write_inventory, read_locations/);
  });

  it("creates one product with stock, then updates it without sending pictures again", async () => {
    const seen: Record<string, unknown>[] = [];
    const { p, bodies } = make(["write_products", "write_inventory", "read_locations", "write_publications"], (v) => {
      seen.push(v);
      return { product: { id: "gid://shopify/Product/42", handle: "mug", onlineStoreUrl: "https://shop.example/products/mug" }, userErrors: [] };
    });
    const s = { options: { locationId: "gid://shopify/Location/1", status: "ACTIVE", publications: "Online Store" }, fields: { tags: "mug | red" } };
    const r1 = await p.publish(product(), s, ["https://x.example/a.jpg"], {});
    expect(r1).toMatchObject({ externalId: "gid://shopify/Product/42", url: "https://shop.example/products/mug" });
    const input = seen[0]!.input as Record<string, unknown>;
    expect(input).toMatchObject({ title: "Red ceramic mug", vendor: "Acme", tags: ["mug", "red"], status: "ACTIVE" });
    expect((input.variants as Record<string, unknown>[])[0]).toMatchObject({ price: "12.50", barcode: "012345678905", inventoryQuantities: [{ locationId: "gid://shopify/Location/1", name: "available", quantity: 3 }] });
    expect(input.files).toHaveLength(1);
    expect(bodies.some((q) => q.includes("publishablePublish"))).toBe(true);
    await p.publish(product(), s, ["https://x.example/a.jpg"], r1.state);
    expect(seen[1]!.identifier).toEqual({ id: "gid://shopify/Product/42" });
    expect((seen[1]!.input as Record<string, unknown>).files).toBeUndefined();
  });

  it("shows Shopify's own error", async () => {
    const { p } = make(["write_products", "write_inventory", "read_locations"], () => ({ product: null, userErrors: [{ message: "Handle has already been taken" }] }));
    await expect(p.publish(product(), { options: { locationId: "L" } }, [], {})).rejects.toThrow("Shopify: Handle has already been taken");
  });

  it("description becomes safe HTML", () => {
    expect(textToHtml("a <b>\nline\n\nnext")).toBe("<p>a &lt;b&gt;<br>line</p><p>next</p>");
  });
});

describe("WooCommerce", () => {
  const creds = { url: "https://shop.example", key: "ck_x", secret: "cs_x" };
  const make = (handler: (method: string, path: string, body: unknown) => Response) => {
    const f = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const u = new URL(String(url));
      return handler(init?.method ?? "GET", u.pathname.replace("/wp-json/wc/v3", ""), init?.body ? JSON.parse(String(init.body)) : undefined);
    });
    return new WooPublisher({ creds, scopes: ["read_write"], fetch: f as never, check: async () => undefined });
  };
  const j = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });

  it("creates a simple product with the shop's attributes", async () => {
    let sent: Record<string, unknown> = {};
    const p = make((m, path, body) => {
      if (path === "/products/attributes") return j([{ id: 7, name: "Color" }]);
      if (path === "/products/attributes/7/terms") return j([{ name: "Red" }, { name: "Blue" }]);
      if (m === "POST" && path === "/products") {
        sent = body as Record<string, unknown>;
        return j({ id: 99, permalink: "https://shop.example/product/mug" }, 201);
      }
      return j({}, 500);
    });
    const r = await p.publish(product(), { categoryId: "15", options: { status: "publish" } }, ["https://x.example/a.jpg"], {});
    expect(r).toMatchObject({ externalId: "99", url: "https://shop.example/product/mug", state: { productId: 99 } });
    expect(sent).toMatchObject({ name: "Red ceramic mug", sku: "MUG-1", regular_price: "12.50", stock_quantity: 3, manage_stock: true, categories: [{ id: 15 }], attributes: [{ id: 7, options: ["Red"], visible: true }], images: [{ src: "https://x.example/a.jpg" }] });
  });

  it("asks to reconnect when the key may only read", async () => {
    const p = make((m, path) => (path === "/products/attributes" ? j([]) : j({ code: "woocommerce_rest_cannot_create", message: "Sorry" }, 403)));
    const err = await p.publish(product(), { options: {} }, [], {}).catch((e) => e);
    expect(err).toBeInstanceOf(PublishError);
    expect((err as PublishError).reconnect).toBe(true);
  });

  it("makes the product again when it was deleted in the shop", async () => {
    const calls: string[] = [];
    const p = make((m, path) => {
      calls.push(`${m} ${path}`);
      if (path === "/products/attributes") return j([]);
      if (m === "PUT") return j({ code: "woocommerce_rest_product_invalid_id" }, 400);
      if (m === "POST") return j({ id: 5, permalink: "https://shop.example/p/5" });
      return j({}, 500);
    });
    const r = await p.publish(product(), { options: {} }, [], { productId: 3, imageKeys: [] });
    expect(r.externalId).toBe("5");
    expect(calls).toEqual(["GET /products/attributes", "PUT /products/3", "POST /products"]);
  });
});
