import { describe, expect, it } from "vitest";
import type { CatalogProduct } from "@/lib/catalog";
import { feedCsv, feedProblems, productLink } from "@/lib/feed";

const product = (over: Partial<CatalogProduct> = {}): CatalogProduct => ({
  id: "p1", sku: "MUG-1", title: "Red, \"big\" mug", description: "A mug", brand: "Acme", condition: "new", price: 12.5, currency: "USD",
  quantity: 0, gtin: "012345678905", mpn: "", weightLb: 1, dimensionsIn: {}, mediaIds: [], imageUrls: [],
  attributes: {}, source: "manual", status: "active", updatedAt: "", ...over,
} as CatalogProduct);

describe("product feed", () => {
  it("finds the product page: own field first, then own store", () => {
    expect(productLink(product({ attributes: { Link: "https://shop.example/mug" } }), [{ channel: "ebay", url: "https://ebay.com/itm/1" }])).toBe("https://shop.example/mug");
    expect(productLink(product(), [{ channel: "ebay", url: "https://ebay.com/itm/1" }, { channel: "shopify", url: "https://s.example/p" }])).toBe("https://s.example/p");
    expect(productLink(product(), [])).toBeNull();
  });
  it("writes Meta/Google columns and leaves out products with problems", () => {
    const ok = { product: product(), link: "https://s.example/p", images: ["https://x.example/a.jpg", "https://x.example/b.jpg"] };
    const bad = { product: product({ id: "p2", sku: "B" }), link: null, images: [] };
    expect(feedProblems(bad).length).toBe(2);
    const csv = feedCsv([ok, bad]).trim().split("\n");
    expect(csv[0]).toMatch(/^id,title,description,availability,condition,price,link,image_link/);
    expect(csv).toHaveLength(2);
    expect(csv[1]).toContain('"Red, ""big"" mug"');
    expect(csv[1]).toContain("out of stock,new,12.50 USD,https://s.example/p,https://x.example/a.jpg,https://x.example/b.jpg");
  });
});
