import { describe, expect, it } from "vitest";
import { parseMoney, profitRows } from "@/lib/profit";

const row = (channel: string, sku: string, units: number, orders: number, sales: number, refunds = 0) => ({ channel, sku, product: sku, units, orders, sales, refunds });

describe("profit per product", () => {
  it("takes fees, unit cost, shipping and a share of ads", () => {
    const rows = profitRows(
      [row("ebay", "A", 2, 2, 100), row("shopify", "a", 1, 1, 50), row("etsy", "B", 1, 1, 50)],
      new Map([["a", { unitCost: 10, shipCost: 5 }]]),
      { ebay: { pct: 10, perOrder: 0 } },
      40,
    );
    const a = rows.find((r) => r.sku.toLowerCase() === "a")!;
    // eBay 10% of 100 + Shopify default 2.9% of 50 + 0.30
    expect(a.fees).toBeCloseTo(10 + 1.45 + 0.3, 2);
    expect(a.cost).toBe(30);
    expect(a.shipping).toBe(15);
    expect(a.ads).toBe(30); // 150 of 200 net
    expect(a.profit).toBeCloseTo(150 - 11.75 - 30 - 15 - 30, 2);
    expect(a.channels).toEqual(["ebay", "shopify"]);
    expect(rows.find((r) => r.sku === "B")!.noCost).toBe(true);
  });
  it("reads money typed by hand", () => {
    expect(parseMoney("$12,50")).toBe(12.5);
    expect(parseMoney("")).toBeNull();
    expect(parseMoney("-3")).toBeNull();
  });
});
