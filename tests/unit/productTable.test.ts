import { describe, expect, it, vi } from "vitest";
import { parseCatalogCsv, type CatalogProduct } from "@/lib/catalog";
import { attributeNames, columnFor, marketplaceNeeds, rowFromProduct, rowToInput, tableCsv } from "@/lib/catalogTable";
import { shopifyProducts, wooProduct, fetchWooCatalog } from "@/server/catalogImport";

vi.mock("server-only", () => ({}));

const product = (over: Partial<CatalogProduct> = {}): CatalogProduct => ({
  id: "11111111-1111-1111-1111-111111111111", sku: "MUG-1", title: "Red mug", description: "", brand: "Acme", condition: "new", price: 12.5, currency: "USD",
  quantity: 3, gtin: "", mpn: "", weightLb: null, dimensionsIn: { length: 4 }, mediaIds: [], imageUrls: ["https://x.example/a.jpg"],
  attributes: { Color: "Red" }, source: "manual", status: "active", updatedAt: "", ...over,
});

describe("product table", () => {
  it("row ↔ product round trip, extra fields as columns", () => {
    const row = rowFromProduct(product());
    expect(row.cells).toMatchObject({ sku: "MUG-1", price: "12.5", length_in: "4", "a:Color": "Red", images: "https://x.example/a.jpg" });
    const { product: back, problems } = rowToInput({ ...row.cells, "a:Size": "M", "a:Color": "" });
    expect(problems).toEqual([]);
    expect(back.attributes).toEqual({ Size: "M" });
    expect(back.dimensionsIn).toEqual({ length: 4 });
  });

  it("CSV download reads back with the import", () => {
    const rows = [rowFromProduct(product()), rowFromProduct(product({ id: "2", sku: "MUG-2", attributes: { Material: "Clay" } }))];
    const attrs = attributeNames([product(), product({ attributes: { Material: "Clay", color: "x" } })]);
    expect(attrs).toEqual(["Color", "Material"]);
    const r = parseCatalogCsv(tableCsv(rows, attrs));
    expect(r.errors).toEqual([]);
    expect(r.products.map((p) => p.attributes)).toEqual([{ Color: "Red" }, { Material: "Clay" }]);
  });

  it("marketplace fields map to columns; missing required values are flagged", () => {
    expect(columnFor("UPC", [])).toBe("gtin");
    expect(columnFor("color", ["Color"])).toBe("a:Color");
    const rows = [rowFromProduct(product())];
    const needs = marketplaceNeeds(rows, ["Color"], [
      { productId: rows[0]!.id, channel: "ebay", settings: { schema: [{ key: "Color", label: "Color", required: true }, { key: "Size", label: "Size", required: true }, { key: "Brand", label: "Brand", required: true }] } },
    ], (c) => (c === "ebay" ? "eBay" : c));
    expect(needs.usedBy["a:Color"]).toEqual(["eBay"]);
    expect(needs.suggested).toEqual(["Size"]);
    expect(Object.keys(needs.missing)).toEqual([`${rows[0]!.id}|a:Size`]);
  });
});

describe("take products from a store", () => {
  it("Shopify: one row per variant with its options", () => {
    const r = shopifyProducts([
      {
        handle: "mug", title: "Mug", descriptionHtml: "<p>Nice &amp; big</p>", vendor: "Acme", productType: "Mugs", tags: ["kitchen"], status: "ACTIVE",
        media: { nodes: [{ image: { url: "https://cdn.example/m.jpg" } }] },
        variants: { nodes: [
          { id: "gid://shopify/ProductVariant/1", sku: "MUG-R", price: "10.00", barcode: "012345678905", inventoryQuantity: 4, selectedOptions: [{ name: "Color", value: "Red" }], inventoryItem: { measurement: { weight: { value: 16, unit: "OUNCES" } } } },
          { id: "gid://shopify/ProductVariant/2", sku: "", price: "10.00", barcode: "bad", inventoryQuantity: -1, selectedOptions: [{ name: "Color", value: "Blue" }] },
        ] },
      },
    ], "USD");
    expect(r.skipped).toBe(0);
    expect(r.products[0]).toMatchObject({ sku: "MUG-R", title: "Mug - Red", description: "Nice & big", brand: "Acme", price: 10, quantity: 4, gtin: "012345678905", weightLb: 1, attributes: { Color: "Red", "Product type": "Mugs", Tags: "kitchen" } });
    expect(r.products[1]).toMatchObject({ sku: "mug-2", gtin: "", quantity: 0 });
  });

  it("WooCommerce: simple and variable products", async () => {
    const pages: Record<string, unknown> = {
      "/products": [
        { id: 1, name: "Plate", type: "simple", sku: "PL-1", regular_price: "5", stock_quantity: 2, images: [{ src: "https://shop.example/p.jpg" }], attributes: [{ name: "Material", options: ["Clay"] }], categories: [{ name: "Kitchen" }] },
        { id: 2, name: "Shirt", type: "variable", attributes: [{ name: "Size", options: ["S", "M"] }] },
      ],
      "/products/2/variations": [{ id: 3, sku: "SH-S", regular_price: "20", stock_quantity: 1, attributes: [{ name: "Size", option: "S" }] }],
    };
    const f = vi.fn(async (url: string | URL | Request) => {
      const path = new URL(String(url)).pathname.replace("/wp-json/wc/v3", "");
      if (path.startsWith("/settings")) return new Response(JSON.stringify({ value: "USD" }));
      return new Response(JSON.stringify(pages[path] ?? []), { headers: { "x-wp-totalpages": "1" } });
    });
    const r = await fetchWooCatalog(f as never, { url: "https://shop.example", key: "ck_1", secret: "cs_1" }, async () => undefined);
    expect(r.products.map((p) => [p.sku, p.title, p.attributes])).toEqual([
      ["PL-1", "Plate", { Material: "Clay", Category: "Kitchen" }],
      ["SH-S", "Shirt - S", { Size: "S" }],
    ]);
    expect(wooProduct({ id: 9, name: "" }, "USD")).toBeNull();
  });
});
