import { describe, expect, it } from "vitest";
import { orderGroup, trackingUrl } from "@/lib/orders";
import { etsyLines } from "@/server/connectors/etsy";

describe("all orders", () => {
  it("puts store status words into plain groups", () => {
    expect(orderGroup("unfulfilled", false)).toBe("open");
    expect(orderGroup("not started", false)).toBe("open");
    expect(orderGroup("fulfilled", false)).toBe("shipped");
    expect(orderGroup("shipped", false)).toBe("shipped");
    expect(orderGroup("completed", false)).toBe("delivered");
    expect(orderGroup("processing", true)).toBe("cancelled");
    expect(orderGroup("paid", false, 10, 10)).toBe("refunded");
  });
  it("links tracking numbers to the carrier", () => {
    expect(trackingUrl("UPS 1Z999AA10123456784")).toContain("ups.com");
    expect(trackingUrl("USPS 9400111899223817123456")).toContain("usps.com");
    expect(trackingUrl("Other ABC123456")).toContain("google.com");
    expect(trackingUrl(null)).toBeNull();
  });
  it("Etsy gives shipped status and tracking", () => {
    const [l] = etsyLines([{ receipt_id: 1, created_timestamp: 1766300000, is_shipped: true, shipments: [{ carrier_name: "USPS", tracking_code: "9400111899223817123456" }], transactions: [{ sku: "A", quantity: 1, price: { amount: 500, divisor: 100, currency_code: "USD" } }] }]);
    expect(l).toMatchObject({ status: "shipped", tracking: "USPS 9400111899223817123456" });
  });
});
