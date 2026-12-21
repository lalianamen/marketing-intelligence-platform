import { describe, expect, it } from "vitest";
import type { CatalogProduct } from "@/lib/catalog";
import type { ListingField } from "@/lib/publish";
import { bulkSettings, templateFrom } from "@/lib/bulkPublish";

const product = (over: Partial<CatalogProduct> = {}): CatalogProduct => ({
  id: "p1", sku: "MUG-1", title: "Mug", description: "", brand: "Acme", condition: "new", price: 10, currency: "USD",
  quantity: 3, gtin: "", mpn: "", weightLb: null, dimensionsIn: {}, mediaIds: [], imageUrls: [],
  attributes: { Color: "Red" }, source: "manual", status: "active", updatedAt: "", ...over,
} as CatalogProduct);
const color: ListingField = { key: "Color", label: "Color", required: true, kind: "text" };

describe("bulk publish", () => {
  it("copies category and account settings, not tags", () => {
    expect(templateFrom({ categoryId: "1", categoryName: "Mugs", options: { tags: "a", shipping: "S" }, title: "x", price: "5" })).toEqual({ categoryId: "1", categoryName: "Mugs", options: { shipping: "S" } });
  });
  it("uses the template and fills fields from the product", () => {
    const r = bulkSettings(product(), null, { categoryId: "1", options: { shipping: "S" } }, [color], false);
    expect(r).toMatchObject({ ok: true, copied: true, settings: { categoryId: "1", options: { shipping: "S" }, fields: { Color: "Red" } } });
  });
  it("keeps the product's own settings", () => {
    const r = bulkSettings(product(), { categoryId: "2", fields: { Color: "Blue" }, title: "Own" }, { categoryId: "1" }, [color], false);
    expect(r).toMatchObject({ ok: true, copied: false, settings: { categoryId: "2", title: "Own", fields: { Color: "Blue" } } });
  });
  it("tells what is missing", () => {
    expect(bulkSettings(product({ attributes: {} }), null, { categoryId: "1" }, [color], false)).toMatchObject({ ok: false, vars: { fields: "Color" } });
    expect(bulkSettings(product(), null, null, [], false).ok).toBe(false);
    expect(bulkSettings(product(), null, null, [], true).ok).toBe(true);
  });
});
