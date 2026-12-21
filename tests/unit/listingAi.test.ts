import { describe, expect, it } from "vitest";
import type { CatalogProduct } from "@/lib/catalog";
import { listingPrompt, parseListingText } from "@/lib/listingAi";

const product = { id: "p", sku: "M", title: "Mug", description: "Taza roja", brand: "Acme", condition: "new", price: 10, currency: "USD", quantity: 1, gtin: "", mpn: "", weightLb: null, dimensionsIn: {}, mediaIds: [], imageUrls: [], attributes: { Color: "Red" }, source: "manual", status: "active", updatedAt: "" } as unknown as CatalogProduct;

describe("AI listing texts", () => {
  it("asks for the marketplace's limits and the language", () => {
    const q = listingPrompt(product, "etsy", "es", {});
    expect(q).toContain("at most 140 characters");
    expect(q).toContain("Up to 13 tags, each at most 20 characters");
    expect(q).toContain("in Español");
    expect(q).toContain("Color: Red");
  });
  it("cuts the answer to the rules", () => {
    const long = "x".repeat(200);
    const t = parseListingText(`Here: {"title": "${long}", "description": "Nice mug", "tags": ["red mug", "Red Mug", "${"y".repeat(30)}", 5]}`, "etsy")!;
    expect(t.title).toHaveLength(140);
    expect(t.tags).toEqual(["red mug", "y".repeat(20)]);
    expect(parseListingText('{"title": "A", "description": "B", "tags": ["a"]}', "ebay")!.tags).toEqual([]);
    expect(parseListingText("no json", "ebay")).toBeNull();
  });
});
