import { describe, expect, it, vi } from "vitest";
import type { CatalogProduct } from "@/lib/catalog";
import { AmazonPublisher } from "@/server/publish/amazon";
import { WalmartPublisher } from "@/server/publish/walmart";
import { PublishError } from "@/server/publish/types";

const product = (over: Partial<CatalogProduct> = {}): CatalogProduct => ({
  id: "p1", sku: "MUG-1", title: "Red ceramic mug", description: "A red mug\n- 12 oz\n- Dishwasher safe", brand: "Acme", condition: "new", price: 12.5, currency: "USD",
  quantity: 3, gtin: "012345678905", mpn: "M1", weightLb: 1, dimensionsIn: {}, mediaIds: [], imageUrls: [],
  attributes: {}, source: "manual", status: "active", updatedAt: "", ...over,
} as CatalogProduct);
const j = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const amazonCreds = { clientId: "c", clientSecret: "s", refreshToken: "Atzr|x", region: "na" as const };

describe("Amazon publishing", () => {
  const schema = { required: ["item_name", "brand", "item_type_keyword", "color"], properties: { item_name: { items: { properties: { value: {}, language_tag: {} } } }, item_type_keyword: { title: "Item type", items: { properties: { value: {} } } }, color: { title: "Color", items: { properties: { value: { enum: ["Red", "Blue"] }, language_tag: {} } } } } };
  const make = (onPut: (body: Record<string, unknown>) => Response) => {
    const f = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u.includes("api.amazon.com/auth")) return j({ access_token: "t" });
      if (u.includes("/definitions/2020-09-01/productTypes/MUG")) return j({ schema: { link: { resource: "https://s3.example/schema.json" } } });
      if (u === "https://s3.example/schema.json") return j(schema);
      if (u.includes("/definitions/2020-09-01/productTypes?")) return j({ productTypes: [{ name: "MUG", displayName: "Mug" }] });
      if (init?.method === "PUT") return onPut(JSON.parse(String(init.body)));
      if (u.includes("includedData=summaries")) return j({ summaries: [{ asin: "B0TEST" }] });
      return j({}, 500);
    });
    return new AmazonPublisher({ creds: amazonCreds, marketplaceId: "ATVPDKIKX0DER", fetch: f as never });
  };

  it("asks only for the attributes it cannot fill itself", async () => {
    const p = make(() => j({}));
    expect((await p.categories("mug"))[0]).toMatchObject({ id: "MUG" });
    const fields = await p.fields("MUG");
    expect(fields.map((x) => x.key)).toEqual(["item_type_keyword", "color"]);
    expect(fields[1]).toMatchObject({ kind: "select" });
  });

  it("puts the listing with price, stock, UPC and photos", async () => {
    let sent: Record<string, unknown> = {};
    const p = make((b) => {
      sent = b;
      return j({ status: "ACCEPTED", submissionId: "S1", issues: [] });
    });
    const r = await p.publish(product(), { categoryId: "MUG", options: { sellerId: "A1B2C3D4E5" }, fields: { color: "Red" } }, ["https://x.example/a.jpg", "https://x.example/b.jpg"], {});
    expect(r).toMatchObject({ externalId: "MUG-1", url: "https://www.amazon.com/dp/B0TEST" });
    const a = sent.attributes as Record<string, unknown>;
    expect(sent.productType).toBe("MUG");
    expect(a.item_name).toEqual([{ value: "Red ceramic mug", language_tag: "en_US", marketplace_id: "ATVPDKIKX0DER" }]);
    expect(a.externally_assigned_product_identifier).toEqual([{ type: "upc", value: "012345678905", marketplace_id: "ATVPDKIKX0DER" }]);
    expect(a.fulfillment_availability).toEqual([{ fulfillment_channel_code: "DEFAULT", quantity: 3 }]);
    expect(a.color).toEqual([{ value: "Red", language_tag: "en_US", marketplace_id: "ATVPDKIKX0DER" }]);
    expect(a.other_product_image_locator_1).toBeDefined();
  });

  it("shows Amazon's own problems", async () => {
    const p = make(() => j({ status: "INVALID", issues: [{ severity: "ERROR", message: "Missing value", attributeNames: ["color"] }] }, 400));
    await expect(p.publish(product(), { categoryId: "MUG", options: { sellerId: "A1B2C3D4E5" } }, ["https://x.example/a.jpg"], {})).rejects.toThrow("color: Missing value");
  });

  it("needs the Merchant Token", async () => {
    await expect(make(() => j({})).publish(product(), { categoryId: "MUG", options: {} }, [], {})).rejects.toBeInstanceOf(PublishError);
  });
});

describe("Walmart publishing", () => {
  it("sends an MP_ITEM feed with Orderable and Visible", async () => {
    let feed: Record<string, unknown> = {};
    const f = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith("/v3/token")) return j({ access_token: "t" });
      if (u.endsWith("/v3/items/spec")) return j({ schema: { properties: { MPItem: { items: { properties: { Visible: { properties: { Mugs: { required: ["productName", "color"], properties: { productName: {}, color: { title: "Color", type: "string" } } } } } } } } } } });
      if (u.includes("/v3/feeds?feedType=MP_ITEM")) {
        feed = JSON.parse(await ((init?.body as FormData).get("file") as Blob).text());
        return j({ feedId: "F1" });
      }
      return j({}, 500);
    });
    const p = new WalmartPublisher({ creds: { clientId: "c", clientSecret: "s" }, fetch: f as never });
    expect((await p.fields("Mugs")).map((x) => x.key)).toEqual(["color"]);
    const r = await p.publish(product(), { categoryId: "Mugs", fields: { color: "Red" }, options: { lagTime: "2" } }, ["https://x.example/a.jpg"], {});
    expect(r.state).toMatchObject({ feedId: "F1", sku: "MUG-1" });
    const item = (feed.MPItem as Record<string, Record<string, unknown>>[])[0]!;
    expect(item.Orderable).toMatchObject({ sku: "MUG-1", productIdentifiers: { productIdType: "UPC", productId: "012345678905" }, price: 12.5, fulfillmentLagTime: 2 });
    expect((item.Visible as Record<string, unknown>).Mugs).toMatchObject({ productName: "Red ceramic mug", brand: "Acme", color: "Red", mainImageUrl: "https://x.example/a.jpg" });
  });

  it("needs a barcode", async () => {
    const p = new WalmartPublisher({ creds: { clientId: "c", clientSecret: "s" }, fetch: vi.fn() as never });
    await expect(p.publish(product({ gtin: "" }), { categoryId: "Mugs" }, ["https://x.example/a.jpg"], {})).rejects.toThrow(/UPC/);
  });
});
