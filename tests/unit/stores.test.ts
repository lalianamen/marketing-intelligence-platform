import { describe, expect, it, vi } from "vitest";
import { gzipSync } from "node:zlib";
import { aggregateStore, orderDay, spreadRefund, storeRecords, type StoreLine } from "@/server/connectors/store";
import { normalizeShop, ShopifyConnector, shopifyLines } from "@/server/connectors/shopify";
import { WooCommerceConnector, wooKeyProblem, wooLines } from "@/server/connectors/woocommerce";
import { WalmartConnector, walmartLines } from "@/server/connectors/walmart";
import { miraklBase, MiraklConnector, miraklLines } from "@/server/connectors/mirakl";
import { amazonChunks, amazonKeyProblem, amazonLines, AmazonSellerConnector, parseTsv } from "@/server/connectors/amazon";
import { isPrivateAddress, normalizeSiteUrl, assertPublicHost } from "@/server/net/publicUrl";
import { channelTotals, crossChannel, mergeProductRows, sortProducts } from "@/lib/products";
import { buildCatalog } from "@/lib/metricCatalog";
import { packFor } from "@/lib/packs";

vi.mock("server-only", () => ({}));

const json = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers });
const base = { window: { from: "2026-12-01", to: "2026-12-02" }, companyId: "c", companyTimezone: "America/Los_Angeles", now: new Date("2026-12-03T12:00:00Z") };
const okHost = async () => {};

describe("store lines → dashboard and product rows", () => {
  it("puts orders on the company's day, also for times without a zone", () => {
    expect(orderDay("2026-12-02T03:00:00Z", "America/Los_Angeles")).toBe("2026-12-01");
    expect(orderDay("2026-12-02T03:00:00", "America/Los_Angeles")).toBe("2026-12-01");
    expect(orderDay(Date.parse("2026-12-02T20:00:00Z"), "America/Los_Angeles")).toBe("2026-12-02");
    expect(orderDay("2026-12-02", "America/Los_Angeles")).toBe("2026-12-02");
    expect(orderDay("not a date", "UTC")).toBeNull();
  });

  it("spreads an order refund over its lines by their sales", () => {
    const lines: StoreLine[] = [
      { orderId: "1", at: "2026-12-01T18:00:00Z", sku: "A", title: "A", units: 1, sales: 30, refunds: 0, currency: "USD" },
      { orderId: "1", at: "2026-12-01T18:00:00Z", sku: "B", title: "B", units: 1, sales: 10, refunds: 0, currency: "USD" },
    ];
    spreadRefund(lines, 20);
    expect(lines.map((l) => l.refunds)).toEqual([15, 5]);
  });

  it("counts orders once per day, skips cancelled lines and days outside the window", () => {
    const at = "2026-12-01T18:00:00Z";
    const lines: StoreLine[] = [
      { orderId: "1", at, sku: "A", title: "Mug", units: 2, sales: 20, refunds: 5, currency: "USD" },
      { orderId: "1", at, sku: "B", title: "Cup", units: 1, sales: 8, refunds: 0, currency: "USD" },
      { orderId: "2", at, sku: "A", title: "Mug", units: 1, sales: 10, refunds: 0, currency: "USD" },
      { orderId: "3", at, sku: "A", title: "Mug", units: 9, sales: 90, refunds: 0, currency: "USD", cancelled: true },
      { orderId: "4", at: "2026-11-20T18:00:00Z", sku: "A", title: "Mug", units: 1, sales: 10, refunds: 0, currency: "USD" },
    ];
    const agg = aggregateStore(lines, base.window, base.companyTimezone);
    expect(agg.days).toEqual([{ date: "2026-12-01", orders: 2, units: 4, sales: 38, refunds: 5 }]);
    expect(agg.products.find((p) => p.sku === "A")).toMatchObject({ units: 3, orders: 2, sales: 30, refunds: 5 });
    const { records } = storeRecords(lines, { ...base, externalAccountId: "shop" }, { channel: "Shopify" });
    const dash = records.filter((r) => r.role === "dashboard");
    expect(dash).toHaveLength(1);
    expect(dash[0]!.metrics).toMatchObject({ conversions: 2, billed_revenue: 33 });
    const table = records.filter((r) => r.role === "table");
    expect(table.map((r) => r.raw)).toContainEqual(expect.objectContaining({ channel: "Shopify", sku: "A", product: "Mug", units: 3, orders: 2, sales: 30, refunds: 5, net_sales: 25 }));
    // No buyer details anywhere.
    expect(JSON.stringify(records)).not.toMatch(/email|address|phone/i);
  });
});

describe("Shopify", () => {
  it("reads the store address in any form", () => {
    expect(normalizeShop("My-Store")).toBe("my-store.myshopify.com");
    expect(normalizeShop("https://my-store.myshopify.com/admin/orders")).toBe("my-store.myshopify.com");
    expect(normalizeShop("https://admin.shopify.com/store/my-store/orders")).toBe("my-store.myshopify.com");
    expect(normalizeShop("evil.com")).toBeNull();
  });

  it("skips test orders and spreads refunds", () => {
    const { lines } = shopifyLines([
      { id: "gid://1", createdAt: "2026-12-01T18:00:00Z", cancelledAt: null, test: true, lineItems: { nodes: [{ sku: "A", quantity: 1, discountedTotalSet: { shopMoney: { amount: "9.00" } } }] } },
      { id: "gid://2", createdAt: "2026-12-01T18:00:00Z", cancelledAt: null, currencyCode: "USD", totalRefundedSet: { shopMoney: { amount: "4.00" } }, lineItems: { nodes: [{ sku: "A", quantity: 2, discountedTotalSet: { shopMoney: { amount: "16.00" } }, product: { title: "Mug" } }] } },
    ]);
    expect(lines).toEqual([expect.objectContaining({ orderId: "gid://2", sku: "A", title: "Mug", units: 2, sales: 16, refunds: 4 })]);
  });

  it("gets a token with the client credentials, then pages through orders", async () => {
    const order = (id: string) => ({ id, createdAt: "2026-12-01T18:00:00Z", cancelledAt: null, currencyCode: "USD", lineItems: { nodes: [{ sku: "A", name: "Mug", quantity: 1, discountedTotalSet: { shopMoney: { amount: "10.00" } } }] } });
    const f = vi
      .fn()
      .mockResolvedValueOnce(json(200, { access_token: "tok", scope: "read_orders", expires_in: 86399 }))
      .mockResolvedValueOnce(json(200, { data: { orders: { pageInfo: { hasNextPage: true, endCursor: "c1" }, nodes: [order("1")] } } }))
      .mockResolvedValueOnce(json(200, { data: { orders: { pageInfo: { hasNextPage: false }, nodes: [order("2")] } } }));
    const creds = JSON.stringify({ shop: "my-store.myshopify.com", clientId: "a".repeat(32), clientSecret: "b".repeat(38) });
    const out = await new ShopifyConnector({ fetch: f }).fetchDaily({ ...base, externalAccountId: "my-store.myshopify.com", credentials: { refreshToken: creds } });
    const [tokUrl, tokInit] = f.mock.calls[0]!;
    expect(tokUrl).toBe("https://my-store.myshopify.com/admin/oauth/access_token");
    expect(String(tokInit.body)).toContain("grant_type=client_credentials");
    expect(f.mock.calls[1]![1].headers["x-shopify-access-token"]).toBe("tok");
    const body2 = JSON.parse(String(f.mock.calls[2]![1].body));
    expect(body2.variables.after).toBe("c1");
    expect(body2.variables.q).toMatch(/created_at:>='2026-12-01T08:00:00.000Z' AND created_at:<'2026-12-03T08:00:00.000Z'/);
    expect(out.records.find((r) => r.role === "dashboard")!.metrics.conversions).toBe(2);
  });

  it("explains a throttled or forbidden answer", async () => {
    const creds = JSON.stringify({ shop: "my-store.myshopify.com", clientId: "a".repeat(32), clientSecret: "b".repeat(38) });
    const f = vi.fn().mockResolvedValueOnce(json(200, { access_token: "tok" })).mockResolvedValueOnce(json(200, { errors: [{ message: "Throttled", extensions: { code: "THROTTLED" } }] }));
    await expect(new ShopifyConnector({ fetch: f }).fetchDaily({ ...base, externalAccountId: "x", credentials: { refreshToken: creds } })).rejects.toMatchObject({ code: "rate_limited" });
    const g = vi.fn().mockResolvedValueOnce(new Response('{"error":"shop_not_permitted"}', { status: 400 }));
    await expect(new ShopifyConnector({ fetch: g }).fetchDaily({ ...base, externalAccountId: "x", credentials: { refreshToken: creds } })).rejects.toMatchObject({ code: "auth_expired", message: expect.stringContaining("shop_not_permitted") });
  });
});

describe("WooCommerce", () => {
  it("checks key shape", () => {
    expect(wooKeyProblem(`ck_${"a".repeat(40)}`, `cs_${"b".repeat(40)}`)).toBeNull();
    expect(wooKeyProblem("abc", "def")).not.toBeNull();
  });

  it("counts only paid orders and subtracts refunds", () => {
    const lines = wooLines([
      { id: 1, status: "completed", currency: "USD", date_created_gmt: "2026-12-01T18:00:00", refunds: [{ total: "-2.00" }], line_items: [{ sku: "A", name: "Mug", quantity: 1, total: "10.00" }] },
      { id: 2, status: "pending", date_created_gmt: "2026-12-01T18:00:00", line_items: [{ sku: "A", quantity: 1, total: "10.00" }] },
      { id: 3, status: "cancelled", date_created_gmt: "2026-12-01T18:00:00", line_items: [{ sku: "A", quantity: 1, total: "10.00" }] },
    ]);
    // Unpaid and cancelled orders stay as cancelled lines (not counted as sales; the shared stock gives units back).
    expect(lines.filter((l) => !l.cancelled)).toEqual([expect.objectContaining({ orderId: "1", sales: 10, refunds: 2 })]);
    expect(lines.filter((l) => l.cancelled).map((l) => l.orderId)).toEqual(["2", "3"]);
  });

  it("pages with basic auth and GMT dates", async () => {
    const page = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i + 1, status: "processing", currency: "USD", date_created_gmt: "2026-12-01T18:00:00", line_items: [{ sku: "A", name: "Mug", quantity: 1, total: "5.00" }] }));
    const f = vi.fn().mockResolvedValueOnce(json(200, page(100), { "x-wp-totalpages": "2" })).mockResolvedValueOnce(json(200, page(3), { "x-wp-totalpages": "2" }));
    const creds = JSON.stringify({ url: "https://shop.example.com", key: `ck_${"a".repeat(40)}`, secret: `cs_${"b".repeat(40)}` });
    const out = await new WooCommerceConnector({ fetch: f, check: okHost }).fetchDaily({ ...base, externalAccountId: "shop.example.com", credentials: { refreshToken: creds } });
    const url = new URL(String(f.mock.calls[0]![0]));
    expect(url.pathname).toBe("/wp-json/wc/v3/orders");
    expect(url.searchParams.get("after")).toBe("2026-12-01T08:00:00");
    expect(url.searchParams.get("dates_are_gmt")).toBe("true");
    expect(f.mock.calls[0]![1].headers.authorization).toMatch(/^Basic /);
    expect(f.mock.calls[0]![1].redirect).toBe("error");
    expect(f).toHaveBeenCalledTimes(2);
    expect(out.complete).toBe(true);
  });
});

describe("Walmart", () => {
  it("reads product charges, refunds and cancelled lines", () => {
    const lines = walmartLines([
      {
        purchaseOrderId: "P1",
        orderDate: 1764612000000,
        orderLines: {
          orderLine: [
            { item: { sku: "A", productName: "Mug" }, charges: { charge: [{ chargeType: "PRODUCT", chargeAmount: { currency: "USD", amount: 12 } }, { chargeType: "SHIPPING", chargeAmount: { amount: 5 } }] }, orderLineQuantity: { amount: "1" }, orderLineStatuses: { orderLineStatus: [{ status: "Shipped" }] }, refund: { refundCharges: { refundCharge: [{ charge: { chargeType: "PRODUCT", chargeAmount: { amount: -3 } } }] } } },
            { item: { sku: "B" }, charges: { charge: [{ chargeType: "PRODUCT", chargeAmount: { amount: 7 } }] }, orderLineStatuses: { orderLineStatus: [{ status: "Cancelled" }] } },
          ],
        },
      },
    ]);
    expect(lines[0]).toMatchObject({ sku: "A", sales: 12, refunds: 3, units: 1, cancelled: false });
    expect(lines[1]).toMatchObject({ sku: "B", cancelled: true });
  });

  it("follows nextCursor and treats 'no orders' as empty", async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(json(200, { access_token: "t", expires_in: 900 }))
      .mockResolvedValueOnce(json(200, { list: { meta: { nextCursor: "?limit=200&nextCursor=abc" }, elements: { order: [] } } }))
      .mockResolvedValueOnce(new Response('{"errors":[{"code":"CONTENT_NOT_FOUND.GMP_ORDER_API"}]}', { status: 404 }));
    const creds = JSON.stringify({ clientId: "a".repeat(36), clientSecret: "b".repeat(40) });
    const out = await new WalmartConnector({ fetch: f }).fetchDaily({ ...base, externalAccountId: "walmart-x", credentials: { refreshToken: creds } });
    expect(String(f.mock.calls[0]![0])).toBe("https://marketplace.walmartapis.com/v3/token");
    expect(f.mock.calls[1]![1].headers["wm_sec.access_token"]).toBe("t");
    expect(String(f.mock.calls[2]![0])).toBe("https://marketplace.walmartapis.com/v3/orders?limit=200&nextCursor=abc");
    expect(out.records).toEqual([]);
  });

  it("says when the window is older than Walmart keeps", async () => {
    const out = await new WalmartConnector({ fetch: vi.fn() }).fetchDaily({ ...base, window: { from: "2025-01-01", to: "2025-01-31" }, externalAccountId: "w", credentials: { refreshToken: JSON.stringify({ clientId: "a".repeat(36), clientSecret: "b".repeat(40) }) } });
    expect(out.notes[0]).toMatch(/180 days/);
  });
});

describe("Mirakl", () => {
  it("keeps only the portal root", () => {
    expect(miraklBase("https://lowesus-prod.mirakl.net/mmp/shop/order/all")).toBe("https://lowesus-prod.mirakl.net");
    expect(miraklBase("http://x.mirakl.net")).toBeNull();
  });

  it("skips refused and cancelled orders, keeps refunds", () => {
    const lines = miraklLines([
      { order_id: "1", created_date: "2026-12-01T18:00:00Z", order_state: "SHIPPED", currency_iso_code: "USD", order_lines: [{ offer_sku: "A", product_title: "Mug", quantity: 2, price: 20, refunds: [{ amount: 5 }] }] },
      { order_id: "2", created_date: "2026-12-01T18:00:00Z", order_state: "REFUSED", order_lines: [{ offer_sku: "A", quantity: 1, price: 10 }] },
    ]);
    expect(lines[0]).toMatchObject({ sku: "A", units: 2, sales: 20, refunds: 5, cancelled: false });
    expect(lines[1]!.cancelled).toBe(true);
  });

  it("sends the key and pages by offset", async () => {
    const orders = Array.from({ length: 100 }, (_, i) => ({ order_id: String(i), created_date: "2026-12-01T18:00:00Z", order_state: "SHIPPED", order_lines: [{ offer_sku: "A", quantity: 1, price: 1 }] }));
    const f = vi.fn().mockResolvedValueOnce(json(200, { orders, total_count: 101 })).mockResolvedValueOnce(json(200, { orders: orders.slice(0, 1), total_count: 101 }));
    const creds = JSON.stringify({ url: "https://lowesus-prod.mirakl.net", key: "k".repeat(36), marketplace: "Lowe's" });
    const out = await new MiraklConnector({ fetch: f, check: okHost }).fetchDaily({ ...base, externalAccountId: "lowesus-prod.mirakl.net/1", credentials: { refreshToken: creds } });
    expect(f.mock.calls[0]![1].headers.authorization).toBe("k".repeat(36));
    expect(new URL(String(f.mock.calls[1]![0])).searchParams.get("offset")).toBe("100");
    expect(out.records.find((r) => r.role === "dashboard")).toMatchObject({ campaign_name: "Lowe's", metrics: expect.objectContaining({ conversions: 100 }) });
  });
});

describe("Amazon", () => {
  const creds = { clientId: `amzn1.application-oa2-client.${"a".repeat(32)}`, clientSecret: "s".repeat(64), refreshToken: `Atzr|${"r".repeat(100)}`, region: "na" as const };

  it("checks the keys' shape", () => {
    expect(amazonKeyProblem(creds)).toBeNull();
    expect(amazonKeyProblem({ ...creds, refreshToken: "nope" })).toMatch(/Atzr/);
  });

  it("splits long windows into 30-day pieces", () => {
    expect(amazonChunks({ from: "2026-09-01", to: "2026-11-15" })).toEqual([
      { from: "2026-09-01", to: "2026-09-30" },
      { from: "2026-10-01", to: "2026-10-30" },
      { from: "2026-10-31", to: "2026-11-15" },
    ]);
  });

  it("reads the order report", () => {
    const rows = parseTsv("amazon-order-id\tpurchase-date\torder-status\tproduct-name\tsku\tquantity\tcurrency\titem-price\titem-status\titem-promotion-discount\n111\t2026-12-01T18:00:00+00:00\tShipped\tMug\tA\t2\tUSD\t20.00\tShipped\t-2.00\n222\t2026-12-01T19:00:00+00:00\tPending\tMug\tA\t1\t\t\tUnshipped\t\n333\t2026-12-01T19:00:00+00:00\tCancelled\tMug\tA\t1\tUSD\t10.00\tCancelled\t\n");
    const { lines, pendingNoPrice } = amazonLines(rows);
    expect(lines[0]).toMatchObject({ orderId: "111", sku: "A", units: 2, sales: 18, cancelled: false });
    expect(pendingNoPrice).toBe(1);
    expect(lines[2]!.cancelled).toBe(true);
  });

  it("asks for the report, waits, then reads it", async () => {
    let saved: Record<string, unknown> = {};
    const state = { get: async () => saved, set: async (v: Record<string, unknown>) => void (saved = v) };
    const ctx = { ...base, externalAccountId: "ATVPDKIKX0DER", credentials: { refreshToken: JSON.stringify(creds) }, state };
    const f1 = vi.fn().mockResolvedValueOnce(json(200, { access_token: "t" })).mockResolvedValueOnce(json(202, { reportId: "R1" }));
    await expect(new AmazonSellerConnector({ fetch: f1 }).fetchDaily(ctx)).rejects.toMatchObject({ code: "report_pending" });
    const created = JSON.parse(String(f1.mock.calls[1]![1].body));
    expect(created).toMatchObject({ reportType: "GET_FLAT_FILE_ALL_ORDERS_DATA_BY_ORDER_DATE_GENERAL", marketplaceIds: ["ATVPDKIKX0DER"], dataStartTime: "2026-12-01T08:00:00.000Z" });
    expect(f1.mock.calls[1]![1].headers["x-amz-access-token"]).toBe("t");

    const tsv = "amazon-order-id\tpurchase-date\torder-status\tproduct-name\tsku\tquantity\tcurrency\titem-price\titem-status\n111\t2026-12-01T18:00:00+00:00\tShipped\tMug\tA\t2\tUSD\t20.00\tShipped\n";
    const f2 = vi
      .fn()
      .mockResolvedValueOnce(json(200, { access_token: "t" }))
      .mockResolvedValueOnce(json(200, { processingStatus: "DONE", reportDocumentId: "D1" }))
      .mockResolvedValueOnce(json(200, { url: "https://tortuga-prod-na.s3.amazonaws.com/doc", compressionAlgorithm: "GZIP" }))
      .mockResolvedValueOnce(new Response(gzipSync(Buffer.from(tsv))));
    const out = await new AmazonSellerConnector({ fetch: f2 }).fetchDaily(ctx);
    expect(out.records.find((r) => r.role === "dashboard")!.metrics).toMatchObject({ conversions: 1, billed_revenue: 20 });
    expect((saved.amazon_reports as Record<string, unknown>)["ATVPDKIKX0DER|2026-12-01|2026-12-02"]).toBeUndefined();
  });

  it("refuses a report address that is not Amazon's", async () => {
    let saved: Record<string, unknown> = { amazon_reports: { "ATVPDKIKX0DER|2026-12-01|2026-12-02": { id: "R1", at: base.now.toISOString() } } };
    const state = { get: async () => saved, set: async (v: Record<string, unknown>) => void (saved = v) };
    const f = vi.fn().mockResolvedValueOnce(json(200, { access_token: "t" })).mockResolvedValueOnce(json(200, { processingStatus: "DONE", reportDocumentId: "D1" })).mockResolvedValueOnce(json(200, { url: "https://evil.example.com/x" }));
    await expect(new AmazonSellerConnector({ fetch: f }).fetchDaily({ ...base, externalAccountId: "ATVPDKIKX0DER", credentials: { refreshToken: JSON.stringify(creds) }, state })).rejects.toMatchObject({ code: "unavailable" });
  });
});

describe("typed shop addresses", () => {
  it("cleans addresses and refuses non-public ones", async () => {
    expect(normalizeSiteUrl("Shop.Example.com/wp-admin/")).toBe("https://shop.example.com");
    expect(normalizeSiteUrl("https://example.com/store/wp-admin")).toBe("https://example.com/store");
    expect(normalizeSiteUrl("http://example.com")).toBeNull();
    expect(normalizeSiteUrl("https://127.0.0.1")).toBeNull();
    expect(normalizeSiteUrl("https://localhost")).toBeNull();
    expect(normalizeSiteUrl("https://user:pw@example.com")).toBeNull();
    expect(isPrivateAddress("10.0.0.1")).toBe(true);
    expect(isPrivateAddress("169.254.169.254")).toBe(true);
    expect(isPrivateAddress("::ffff:192.168.1.1")).toBe(true);
    expect(isPrivateAddress("8.8.8.8")).toBe(false);
    await expect(assertPublicHost("https://shop.example.com", async () => ["10.1.2.3"])).rejects.toThrow("not_public");
    await expect(assertPublicHost("https://shop.example.com", async () => ["93.184.216.34"])).resolves.toBeUndefined();
  });
});

describe("Products page and totals", () => {
  it("merges renamed products, totals per channel, finds products sold in several places", () => {
    const rows = mergeProductRows([
      { keys: ["Amazon", "A", "Mug"], values: [3, 3, 30, 0] },
      { keys: ["Amazon", "A", "Mug (new name)"], values: [1, 1, 10, 10] },
      { keys: ["Shopify", "A", "Mug"], values: [2, 2, 25, 0] },
      { keys: ["Shopify", "", ""], values: [9, 9, 9, 9] },
    ]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ channel: "Amazon", units: 4, sales: 40, refunds: 10 });
    expect(channelTotals(rows).map((c) => c.channel)).toEqual(["Amazon", "Shopify"]);
    expect(sortProducts(rows, "refund_rate")[0]!.channel).toBe("Amazon");
    expect(crossChannel(rows)[0]!.channels.map((c) => c.channel)).toEqual(["Amazon", "Shopify"]);
  });

  it("adds every store to the dashboard totals", () => {
    const cat = buildCatalog(["amazon_seller", "shopify", "google_ads"]);
    const ids = new Set(cat.map((m) => m.id));
    for (const id of ["amazon.orders", "amazon.sales", "shopify.sales", "x.store_sales", "x.orders", "x.avg_order", "x.ad_cost_share", "x.revenue", "x.roas"]) expect(ids.has(id), id).toBe(true);
    expect(cat.find((m) => m.id === "x.store_sales")!.sumOf).toEqual(["shopify.sales", "amazon.sales"]);
    expect(cat.find((m) => m.id === "x.sales")!.sumOf).toEqual(["shopify.orders", "amazon.orders"]);
  });

  it("the products pack lists the marketplaces first", () => {
    const pack = packFor("ecommerce");
    expect(pack.sources.slice(0, 7).map((s) => s.provider)).toEqual(["amazon_seller", "shopify", "walmart_seller", "ebay", "etsy", "mirakl", "woocommerce"]);
  });
});
