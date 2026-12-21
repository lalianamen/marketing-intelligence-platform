import { describe, expect, it } from "vitest";
import { plainId, priceVerdict, snapshot } from "@/lib/competitors";
import { amazonHits } from "@/server/competitors";

const hit = (rank: number, id: string, price: number | null, seller: string | null = null) => ({ rank, id, title: id, price, currency: "USD", seller, url: null });

describe("competitor watch", () => {
  it("finds own listing by item number or seller and prices the others", () => {
    const s = snapshot([hit(1, "v1|111|0", 10, "a"), hit(2, "v1|222|0", 14, "me"), hit(3, "333", 20, "b"), hit(4, "444", 30, "c")], "me");
    expect(s).toMatchObject({ position: 2, ownPrice: 14, minPrice: 10, medianPrice: 20 });
    expect(s.top.map((h) => h.id)).toEqual(["v1|111|0", "333", "444"]);
    expect(snapshot([hit(1, "v1|111|0", 10)], "111").position).toBe(1);
    expect(plainId("v1|123|0")).toBe("123");
  });
  it("says where the price stands", () => {
    expect(priceVerdict({ ownPrice: 9, minPrice: 10, medianPrice: 20 })).toBe("cheapest");
    expect(priceVerdict({ ownPrice: 25, minPrice: 10, medianPrice: 20 })).toBe("above_median");
    expect(priceVerdict({ ownPrice: null, minPrice: 10, medianPrice: 20 })).toBe("unknown");
  });
  it("reads Amazon results (organic and sponsored, in order)", () => {
    const h = amazonHits([{ type: "amazon_serp", data_asin: "B01", title: "A", price_from: 9.99, currency: "USD" }, { type: "related_searches" }, { type: "amazon_paid", data_asin: "B02", title: "B" }]);
    expect(h.map((x) => [x.rank, x.id, x.price])).toEqual([[1, "B01", 9.99], [2, "B02", null]]);
  });
});
