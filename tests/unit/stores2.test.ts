import { describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { MerchantCenterConnector, merchantQuery, parseMerchantRows, registerMerchantProject, listMerchantAccounts } from "@/server/connectors/merchantCenter";
import { ebayChallengeResponse, EbayConnector, ebayKeyProblem, ebayLines, ebayTrafficDays, ebayVerificationToken, parseEbayCreds } from "@/server/connectors/ebay";
import { EtsyConnector, etsyKeyProblem, etsyLines, etsyUserId } from "@/server/connectors/etsy";
import { mergeGoogleRows, unitsBySku } from "@/lib/products";
import { applyPlatformKeys } from "@/server/platformKeys";
import { loadConfig } from "@/server/config";
import { buildCatalog } from "@/lib/metricCatalog";
import { packFor } from "@/lib/packs";
import { connectorFor } from "@/server/connectors/factory";

vi.mock("server-only", () => ({}));

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const base = { window: { from: "2026-12-01", to: "2026-12-02" }, companyId: "c", companyTimezone: "America/Los_Angeles", now: new Date("2026-12-03T12:00:00Z") };

describe("Google Merchant Center", () => {
  const results = [
    { productPerformanceView: { date: { year: 2026, month: 12, day: 1 }, marketingMethod: "ORGANIC", offerId: "SKU-1", title: "Red mug", clicks: "5", impressions: "100", conversions: 1, conversionValue: { amountMicros: "12500000", currencyCode: "USD" } } },
    { productPerformanceView: { date: { year: 2026, month: 12, day: 1 }, marketingMethod: "ADS", offerId: "SKU-1", title: "Red mug", clicks: "7", impressions: "300" } },
    { productPerformanceView: { date: { year: 2026, month: 12, day: 2 }, marketingMethod: "ORGANIC", offerId: "SKU-2", title: "", clicks: "1", impressions: "40" } },
  ];

  it("reads report rows per day, kind and product", () => {
    const rows = parseMerchantRows(results);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ date: "2026-12-01", method: "ORGANIC", offerId: "SKU-1", clicks: 5, impressions: 100, value: 12.5, currency: "USD" });
    expect(rows[2]!.title).toBe("SKU-2");
    expect(merchantQuery("2026-12-01", "2026-12-02")).toContain("BETWEEN '2026-12-01' AND '2026-12-02'");
  });

  it("puts only free listings on the dashboard and every product in the table", async () => {
    const f = vi.fn().mockResolvedValueOnce(json(200, { access_token: "t" })).mockResolvedValueOnce(json(200, { results, nextPageToken: "p2" })).mockResolvedValueOnce(json(200, { results: [] }));
    const out = await new MerchantCenterConnector({ clientId: "id", clientSecret: "s", fetch: f }).fetchDaily({ ...base, externalAccountId: "123456", credentials: { refreshToken: "r" } });
    expect(out.complete).toBe(true);
    const dash = out.records.filter((r) => r.role === "dashboard");
    expect(dash.map((d) => [d.date, d.metrics.clicks, d.metrics.impressions])).toEqual([["2026-12-01", 5, 100], ["2026-12-02", 1, 40]]);
    const table = out.records.filter((r) => r.role === "table");
    expect(table.map((r) => r.raw.channel)).toEqual(["Google (free listings)", "Google Shopping ads", "Google (free listings)"]);
    expect(JSON.parse(f.mock.calls[2]![1].body).pageToken).toBe("p2");
  });

  it("says plainly when the platform is not registered with the Merchant API", async () => {
    const f = vi.fn().mockResolvedValueOnce(json(401, { error: { status: "UNAUTHENTICATED", details: [{ reason: "AUTH_GCP_NOT_REGISTERED" }] } }));
    await expect(listMerchantAccounts("t", f)).rejects.toMatchObject({ code: "not_configured" });
    const g = vi.fn().mockResolvedValueOnce(json(200, { accounts: [{ name: "accounts/42", accountId: "42", accountName: "My store" }] }));
    expect(await listMerchantAccounts("t", g)).toEqual([{ id: "42", name: "My store", group: null }]);
  });

  it("registers the platform once and explains refusals", async () => {
    expect((await registerMerchantProject("t", "42", vi.fn().mockResolvedValueOnce(json(200, { gcpIds: ["1"] })))).ok).toBe(true);
    expect((await registerMerchantProject("t", "42", vi.fn().mockResolvedValueOnce(json(403, { error: { status: "PERMISSION_DENIED" } })))).message).toMatch(/administrator/);
  });

  it("is a ready connector only with Google sign-in", () => {
    const cfg = loadConfig();
    const withGoogle = { ...cfg, tokenEncryptionKey: "k".repeat(44), google: { ...cfg.google, clientId: "a", clientSecret: "b" } };
    expect(connectorFor("google_merchant_center", "live", withGoogle).providerId).toBe("google_merchant_center");
  });
});

describe("eBay", () => {
  const orders = [
    {
      orderId: "O1",
      creationDate: "2026-12-01T18:00:00.000Z",
      lineItems: [
        { sku: "A", title: "Lamp", quantity: 2, lineItemCost: { value: "40.00", currency: "USD" } },
        { legacyItemId: "1234", title: "Shade", quantity: 1, lineItemCost: { value: "10.00", currency: "USD" } },
      ],
      paymentSummary: { refunds: [{ amount: { value: "5.00" }, refundStatus: "REFUNDED" }] },
    },
    { orderId: "O2", creationDate: "2026-12-02T18:00:00.000Z", cancelStatus: { cancelState: "CANCELED" }, lineItems: [{ sku: "A", quantity: 1, lineItemCost: { value: "20.00" } }] },
    { orderId: "O3", creationDate: "2026-12-02T18:00:00.000Z", lineItems: [{ sku: "A", quantity: 1, lineItemCost: { value: "20.00" }, refunds: [{ amount: { value: "20.00" } }] }] },
  ];

  it("turns orders into lines: item id when there is no SKU, refunds by line or spread", () => {
    const lines = ebayLines(orders);
    expect(lines.map((l) => [l.sku, l.units, l.sales, Math.round(l.refunds * 100) / 100, Boolean(l.cancelled)])).toEqual([
      ["A", 2, 40, 4, false],
      ["1234", 1, 10, 1, false],
      ["A", 1, 20, 0, true],
      ["A", 1, 20, 20, false],
    ]);
  });

  it("reads the traffic report per day", () => {
    const days = ebayTrafficDays({
      header: { metrics: [{ key: "LISTING_IMPRESSION_TOTAL" }, { key: "LISTING_VIEWS_TOTAL" }] },
      records: [{ dimensionValues: [{ value: "20261201" }], metricValues: [{ value: 500, applicable: true }, { value: 30, applicable: true }] }],
    });
    expect(days.get("2026-12-01")).toEqual({ impressions: 500, views: 30 });
  });

  it("loads orders and listing views; a traffic failure keeps the orders", async () => {
    const app = { appId: "App-PRD-123456", certId: "PRD-abcdef1234", ruName: "Name-App-PRD-xyz" };
    const ctx = { ...base, externalAccountId: "u1", credentials: { refreshToken: JSON.stringify({ refreshToken: "r", marketplace: "EBAY_US" }) } };
    const f = vi.fn().mockResolvedValueOnce(json(200, { access_token: "t" })).mockResolvedValueOnce(json(200, { orders, total: 3 })).mockResolvedValueOnce(json(500, {}));
    const out = await new EbayConnector({ app, fetch: f }).fetchDaily(ctx);
    expect(out.records.filter((r) => r.role === "dashboard" && r.campaign_id === "(store)")).toHaveLength(2);
    expect(out.notes.join(" ")).toMatch(/Listing views did not load/);
    expect(String(f.mock.calls[1]![0])).toContain("creationdate%3A%5B2026-12-01T08%3A00%3A00.000Z..2026-12-03T07%3A59%3A59.999Z%5D");
    expect(f.mock.calls[0]![1].headers.authorization).toBe(`Basic ${Buffer.from("App-PRD-123456:PRD-abcdef1234").toString("base64")}`);
  });

  it("checks keys and answers eBay's endpoint challenge", () => {
    expect(ebayKeyProblem({ appId: "Name-App-SBX-123456", certId: "SBX-123456789", ruName: "Name-App" })).toMatch(/Sandbox/);
    expect(ebayKeyProblem({ appId: "Name-App-PRD-123456", certId: "PRD-123456789", ruName: "https://x" })).toMatch(/RuName/);
    expect(ebayKeyProblem({ appId: "Name-App-PRD-123456", certId: "PRD-123456789", ruName: "Name-Name-App-PRD-abc" })).toBeNull();
    const token = ebayVerificationToken("k".repeat(32));
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(ebayChallengeResponse("abc", token, "https://x/api/ebay/account-deletion")).toBe(createHash("sha256").update(`abc${token}https://x/api/ebay/account-deletion`).digest("hex"));
    expect(parseEbayCreds(JSON.stringify({ refreshToken: "r", marketplace: "bad" })).marketplace).toBe("EBAY_US");
  });
});

describe("Etsy", () => {
  it("reads receipts: price per unit, refunds spread, cancelled left out", () => {
    const lines = etsyLines([
      {
        receipt_id: 1,
        status: "Paid",
        created_timestamp: Date.parse("2026-12-01T20:00:00Z") / 1000,
        transactions: [
          { sku: "MUG", title: "Mug", quantity: 2, price: { amount: 1250, divisor: 100, currency_code: "USD" } },
          { listing_id: 99, title: "Card", quantity: 1, price: { amount: 500, divisor: 100, currency_code: "USD" } },
        ],
        refunds: [{ amount: { amount: 600, divisor: 100 } }],
      },
      { receipt_id: 2, status: "Canceled", created_timestamp: 1, transactions: [{ sku: "MUG", quantity: 1, price: { amount: 1250, divisor: 100 } }] },
    ]);
    expect(lines.map((l) => [l.sku, l.units, l.sales, Math.round(l.refunds * 100) / 100, Boolean(l.cancelled)])).toEqual([
      ["MUG", 2, 25, 5, false],
      ["99", 1, 5, 1, false],
      ["MUG", 1, 12.5, 0, true],
    ]);
    expect(etsyUserId("12345678.abc")).toBe("12345678");
    expect(etsyKeyProblem({ keystring: "abc", secret: "x" })).toMatch(/Keystring/);
  });

  it("stores the new refresh token Etsy hands back", async () => {
    const saveCredentials = vi.fn();
    const f = vi.fn().mockResolvedValueOnce(json(200, { access_token: "1.a", refresh_token: "1.new" })).mockResolvedValueOnce(json(200, { count: 0, results: [] }));
    const out = await new EtsyConnector({ app: { keystring: "k".repeat(24), secret: "s".repeat(10) }, fetch: f }).fetchDaily({ ...base, externalAccountId: "555", credentials: { refreshToken: "1.old" }, saveCredentials });
    expect(out.complete).toBe(true);
    expect(saveCredentials).toHaveBeenCalledWith("1.new");
    expect(f.mock.calls[1]![1].headers["x-api-key"]).toBe(`${"k".repeat(24)}:${"s".repeat(10)}`);
  });
});

describe("platform keys, catalog and products page", () => {
  it("applies eBay, Etsy and the Merchant registration from Platform setup", () => {
    const cfg = applyPlatformKeys(loadConfig(), {
      ebay: { clientId: "App-PRD-1", secret: JSON.stringify({ certId: "PRD-2", ruName: "Ru" }) },
      etsy: { clientId: "key", secret: "sec" },
      google_merchant: { clientId: "42", secret: "-" },
    });
    expect(cfg.commerce).toEqual({ ebay: { appId: "App-PRD-1", certId: "PRD-2", ruName: "Ru" }, etsy: { keystring: "key", secret: "sec" }, merchantRegistered: "42" });
    expect(() => connectorFor("ebay", "live", loadConfig())).toThrow(/not set up/);
    expect(connectorFor("etsy", "live", cfg).providerId).toBe("etsy");
  });

  it("counts eBay and Etsy in the store totals and Merchant Center free listings", () => {
    const ids = buildCatalog(["ebay", "etsy", "google_merchant_center"]).map((m) => m.id);
    expect(ids).toEqual(expect.arrayContaining(["ebay.sales", "ebay.listing_views", "etsy.orders", "gmc.clicks", "x.store_sales", "x.orders"]));
    const sales = buildCatalog(["ebay", "etsy"]).find((m) => m.id === "x.store_sales");
    expect(sales?.sumOf).toEqual(["ebay.sales", "etsy.sales"]);
    expect(packFor("ecommerce").sources.map((s) => s.provider)).toEqual(expect.arrayContaining(["ebay", "etsy", "google_merchant_center"]));
  });

  it("joins Google numbers per product and units sold by SKU", () => {
    const g = mergeGoogleRows([
      { keys: ["Google (free listings)", "SKU-1", "Mug"], values: [100, 5] },
      { keys: ["Google Shopping ads", "SKU-1", "Mug"], values: [300, 7] },
      { keys: ["Google (free listings)", "SKU-2", "Card"], values: [50, 0] },
    ]);
    expect(g[0]).toEqual({ sku: "SKU-1", product: "Mug", freeImpressions: 100, freeClicks: 5, adImpressions: 300, adClicks: 7 });
    expect(unitsBySku([{ channel: "eBay", sku: "sku-1", product: "Mug", units: 3, orders: 1, sales: 1, refunds: 0 }]).get("sku-1")).toBe(3);
  });
});
