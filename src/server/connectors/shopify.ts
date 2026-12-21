import type { FetchLike } from "./google";
import { addDays, zonedTimeToUtc } from "../../lib/dates";
import { type Connector, ConnectorError, connectorErrorFromHttp, type FetchContext, type FetchResult } from "./types";
import { money, spreadRefund, type StoreLine, storeRecords } from "./store";

// SHOPIFY LIVE connector — Admin GraphQL API with the store owner's own app.
// Since 2026-01-01 Shopify no longer lets stores create "legacy custom apps" with a fixed token;
// the owner creates an app in the Dev Dashboard (dev.shopify.com), installs it on the store and gives
// us its Client ID and Client secret. Each load asks Shopify for a fresh 24-hour token
// (client credentials grant; works for stores in the same Shopify organization as the app).
// Read only: scopes read_orders (+ read_all_orders for history older than 60 days) and read_products.
// Status: unit-tested against mocked HTTP; NOT verified live.

export const SHOPIFY_API_VERSION = "2026-10";
const PAGE = 25; // 25 orders × 30 lines keeps one query under Shopify's cost limit of 1,000
const LINES = 30;
const MAX_PAGES = 800; // 20,000 orders per load

export interface ShopifyCreds {
  shop: string; // xxx.myshopify.com
  clientId: string;
  clientSecret: string;
}

/** "my-store", "my-store.myshopify.com", "https://my-store.myshopify.com/admin" → "my-store.myshopify.com". */
export function normalizeShop(input: string): string | null {
  let s = input.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  if (/^admin\.shopify\.com$/.test(s)) {
    // admin.shopify.com/store/<handle>
    const m = /admin\.shopify\.com\/store\/([a-z0-9][a-z0-9-]*)/.exec(input.toLowerCase());
    s = m ? m[1]! : "";
  }
  if (!s) return null;
  if (!s.includes(".")) s = `${s}.myshopify.com`;
  return /^[a-z0-9][a-z0-9-]{0,60}\.myshopify\.com$/.test(s) ? s : null;
}

export function parseShopifyCreds(secret: string): ShopifyCreds {
  try {
    const c = JSON.parse(secret) as Partial<ShopifyCreds>;
    if (c.shop && c.clientId && c.clientSecret && normalizeShop(c.shop) === c.shop) return c as ShopifyCreds;
  } catch {
    /* fall through */
  }
  throw new ConnectorError("auth_expired", "shopify: stored keys are not readable; connect again");
}

export async function shopifyToken(f: FetchLike, c: ShopifyCreds): Promise<string> {
  let res: Response;
  try {
    res = await f(`https://${c.shop}/admin/oauth/access_token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: c.clientId, client_secret: c.clientSecret }).toString(),
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    });
  } catch (err) {
    throw new ConnectorError("timeout", `shopify: token request failed (${(err as Error).name})`);
  }
  const body = await res.text();
  if (res.ok) {
    const tok = (JSON.parse(body || "{}") as { access_token?: string }).access_token;
    if (tok) return tok;
  }
  if (res.status === 400 || res.status === 401 || res.status === 403 || res.status === 404) {
    // shop_not_permitted: the app belongs to another Shopify organization; application_cannot_be_found: wrong Client ID.
    const code = /shop_not_permitted/.test(body) ? "shop_not_permitted" : /application_cannot_be_found|invalid_client/.test(body) ? "invalid_client" : "denied";
    throw new ConnectorError("auth_expired", `shopify: token refused (${code})`);
  }
  throw connectorErrorFromHttp(res.status, body, "shopify");
}

export async function shopifyGraphql<T>(f: FetchLike, shop: string, token: string, query: string, variables: Record<string, unknown> = {}): Promise<T> {
  let res: Response;
  try {
    res = await f(`https://${shop}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-shopify-access-token": token },
      body: JSON.stringify({ query, variables }),
      redirect: "error",
      signal: AbortSignal.timeout(60_000),
    });
  } catch (err) {
    throw new ConnectorError("timeout", `shopify: request failed (${(err as Error).name})`);
  }
  const body = await res.text();
  if (!res.ok) throw connectorErrorFromHttp(res.status, body, "shopify");
  const json = JSON.parse(body || "{}") as { data?: T; errors?: { message?: string; extensions?: { code?: string } }[] };
  if (json.errors?.length) {
    const codes = json.errors.map((e) => e.extensions?.code ?? "").join(",");
    const msg = json.errors.map((e) => e.message ?? "").join("; ").slice(0, 300);
    if (/THROTTLED/.test(codes)) throw new ConnectorError("rate_limited", "shopify: request limit reached");
    if (/ACCESS_DENIED/.test(codes) || /access denied|read_orders/i.test(msg)) throw new ConnectorError("permission_denied", `shopify: the app may not read orders (${msg})`);
    throw new ConnectorError("invalid_request", `shopify: ${msg}`);
  }
  return json.data as T;
}

export async function shopifyShopInfo(f: FetchLike, c: ShopifyCreds): Promise<{ name: string; domain: string; currency: string | null }> {
  const token = await shopifyToken(f, c);
  const d = await shopifyGraphql<{ shop?: { name?: string; myshopifyDomain?: string; currencyCode?: string } }>(f, c.shop, token, "{ shop { name myshopifyDomain currencyCode } }");
  // One order read proves the app has read_orders.
  await shopifyGraphql(f, c.shop, token, "{ orders(first: 1) { nodes { id } } }");
  return { name: d.shop?.name ?? c.shop, domain: d.shop?.myshopifyDomain ?? c.shop, currency: d.shop?.currencyCode ?? null };
}

const ORDERS_QUERY = `query Orders($q: String!, $after: String) {
  orders(first: ${PAGE}, after: $after, query: $q, sortKey: CREATED_AT) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id
      createdAt
      cancelledAt
      test
      currencyCode
      displayFulfillmentStatus
      fulfillments(first: 3) { trackingInfo(first: 1) { number company } }
      totalRefundedSet { shopMoney { amount } }
      lineItems(first: ${LINES}) {
        pageInfo { hasNextPage }
        nodes { sku name quantity discountedTotalSet { shopMoney { amount } } product { title } }
      }
    }
  }
}`;

function trackingOf(o: ShopifyOrder): string | undefined {
  const t = (o.fulfillments ?? []).flatMap((f) => f.trackingInfo ?? []).find((x) => x.number);
  return t ? [t.company, t.number].filter(Boolean).join(" ") : undefined;
}

interface ShopifyOrder {
  id: string;
  createdAt: string;
  cancelledAt: string | null;
  test?: boolean;
  displayFulfillmentStatus?: string;
  fulfillments?: { trackingInfo?: { number?: string | null; company?: string | null }[] }[];
  currencyCode?: string;
  totalRefundedSet?: { shopMoney?: { amount?: string } };
  lineItems?: { pageInfo?: { hasNextPage?: boolean }; nodes?: { sku?: string | null; name?: string; quantity?: number; discountedTotalSet?: { shopMoney?: { amount?: string } }; product?: { title?: string } | null }[] };
}

export function shopifyLines(orders: ShopifyOrder[]): { lines: StoreLine[]; truncatedOrders: number } {
  const lines: StoreLine[] = [];
  let truncatedOrders = 0;
  for (const o of orders) {
    if (o.test) continue;
    if (o.lineItems?.pageInfo?.hasNextPage) truncatedOrders++;
    const mine: StoreLine[] = (o.lineItems?.nodes ?? []).map((li) => ({
      orderId: o.id,
      at: o.createdAt,
      sku: li.sku ?? "",
      title: li.product?.title ?? li.name ?? "",
      units: Number(li.quantity ?? 0) || 0,
      sales: money(li.discountedTotalSet?.shopMoney?.amount),
      refunds: 0,
      currency: o.currencyCode ?? null,
      cancelled: Boolean(o.cancelledAt),
      status: o.cancelledAt ? "cancelled" : (o.displayFulfillmentStatus ?? "").toLowerCase() || undefined,
      tracking: trackingOf(o),
    }));
    spreadRefund(mine, money(o.totalRefundedSet?.shopMoney?.amount));
    lines.push(...mine);
  }
  return { lines, truncatedOrders };
}

export class ShopifyConnector implements Connector {
  readonly providerId = "shopify" as const;
  readonly origin = "shopify" as const;
  readonly mode = "live" as const;
  readonly requiredScopes = ["read_orders", "read_products"] as const;
  readonly finalizationDays = 3;
  /** Refunds and cancellations change recent days: look back a week. */
  readonly lookbackDays = 7;

  constructor(private readonly cfg: { fetch?: FetchLike } = {}) {}

  async fetchDaily(ctx: FetchContext): Promise<FetchResult> {
    if (!ctx.credentials) throw new ConnectorError("auth_expired", "shopify: connection has no stored keys");
    const c = parseShopifyCreds(ctx.credentials.refreshToken);
    const f = this.cfg.fetch ?? fetch;
    const token = await shopifyToken(f, c);
    let apiCalls = 1;
    const start = zonedTimeToUtc(ctx.window.from, "00:00", ctx.companyTimezone).toISOString();
    const end = zonedTimeToUtc(addDays(ctx.window.to, 1), "00:00", ctx.companyTimezone).toISOString();
    const q = `created_at:>='${start}' AND created_at:<'${end}'`;
    const orders: ShopifyOrder[] = [];
    let after: string | null = null;
    let complete = false;
    for (let page = 0; page < MAX_PAGES; page++) {
      const d: { orders?: { pageInfo?: { hasNextPage?: boolean; endCursor?: string }; nodes?: ShopifyOrder[] } } = await shopifyGraphql(f, c.shop, token, ORDERS_QUERY, { q, after });
      apiCalls++;
      orders.push(...(d.orders?.nodes ?? []));
      if (!d.orders?.pageInfo?.hasNextPage || !d.orders.pageInfo.endCursor) {
        complete = true;
        break;
      }
      after = d.orders.pageInfo.endCursor;
    }
    const { lines, truncatedOrders } = shopifyLines(orders);
    const orderLinesAll = lines;
    await ctx.orderLines?.(orderLinesAll);
    const { records, notes } = storeRecords(orderLinesAll, ctx, { channel: "Shopify" });
    if (!complete) notes.push(`More than ${MAX_PAGES * PAGE} orders in this period; the rest were not counted.`);
    if (truncatedOrders) notes.push(`${truncatedOrders} orders have more than ${LINES} products; only the first ${LINES} of each are in the product table.`);
    const sixtyDaysAgo = addDays(ctx.now.toISOString().slice(0, 10), -60);
    if (ctx.window.from < sixtyDaysAgo && !orders.some((o) => o.createdAt.slice(0, 10) < sixtyDaysAgo))
      notes.push("Shopify shows orders older than 60 days only to apps with the read_all_orders permission; add it to the app if older days are empty.");
    return { records, apiCalls, complete, notes };
  }
}
