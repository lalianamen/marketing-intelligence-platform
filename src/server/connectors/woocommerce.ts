import type { FetchLike } from "./google";
import { addDays, zonedTimeToUtc } from "../../lib/dates";
import { assertPublicHost, normalizeSiteUrl } from "../net/publicUrl";
import { type Connector, ConnectorError, connectorErrorFromHttp, type FetchContext, type FetchResult } from "./types";
import { money, spreadRefund, type StoreLine, storeRecords } from "./store";

// WOOCOMMERCE LIVE connector — WooCommerce REST API v3 (WordPress shops) with the shop's key.
// The key is made by the shop itself: the owner presses "Approve" on their own shop
// (/wc-auth/v1/authorize, scope read_write since 2026-12-21: loading numbers only reads; writing is
// used only to publish catalog products) and WooCommerce sends the key to our callback, or the
// owner pastes a key from WooCommerce → Settings → Advanced → REST API.
// Orders that were never paid (pending, failed, cancelled, draft, trash) are not counted.
// Status: unit-tested against mocked HTTP; NOT verified live.

const PER_PAGE = 100;
const MAX_PAGES = 300; // 30,000 orders per load
const NOT_SALES = new Set(["pending", "failed", "cancelled", "checkout-draft", "trash", "draft"]);

export interface WooCreds {
  url: string; // https://shop.example.com (may include a sub-folder)
  key: string; // ck_…
  secret: string; // cs_…
}

export function wooKeyProblem(key: string, secret: string): string | null {
  if (!/^ck_[a-f0-9]{20,64}$/i.test(key) || !/^cs_[a-f0-9]{20,64}$/i.test(secret))
    return "This does not look like a WooCommerce key (the Consumer key starts with ck_, the Consumer secret with cs_).";
  return null;
}

export function parseWooCreds(secret: string): WooCreds {
  try {
    const c = JSON.parse(secret) as Partial<WooCreds>;
    if (c.url && c.key && c.secret && normalizeSiteUrl(c.url) === c.url) return c as WooCreds;
  } catch {
    /* fall through */
  }
  throw new ConnectorError("auth_expired", "woocommerce: stored key is not readable; connect again");
}

export async function wooGet(f: FetchLike, c: WooCreds, path: string, params: Record<string, string> = {}, check = assertPublicHost): Promise<{ json: unknown; totalPages: number | null }> {
  const url = new URL(`${c.url}/wp-json/wc/v3${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  try {
    await check(url.toString());
  } catch {
    throw new ConnectorError("invalid_request", "woocommerce: the shop address is not a public website");
  }
  let res: Response;
  try {
    res = await f(url.toString(), {
      headers: { authorization: `Basic ${Buffer.from(`${c.key}:${c.secret}`).toString("base64")}`, accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(45_000),
    });
  } catch (err) {
    throw new ConnectorError("timeout", `woocommerce: the shop did not answer (${(err as Error).name})`);
  }
  const body = await res.text();
  if (!res.ok) {
    if (res.status === 401 || /woocommerce_rest_cannot_view|woocommerce_rest_authentication_error/.test(body)) throw new ConnectorError("auth_expired", "woocommerce: the shop did not accept the key");
    if (res.status === 404) throw new ConnectorError("invalid_request", "woocommerce: no WooCommerce REST API at this address");
    throw connectorErrorFromHttp(res.status, body, "woocommerce");
  }
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    throw new ConnectorError("invalid_request", "woocommerce: the shop answered with a web page instead of data");
  }
  const tp = Number(res.headers.get("x-wp-totalpages"));
  return { json, totalPages: Number.isFinite(tp) && tp > 0 ? tp : null };
}

/** Shop name and currency, and proof the key can read orders. */
export async function wooShopInfo(f: FetchLike, c: WooCreds, check = assertPublicHost): Promise<{ name: string; currency: string | null }> {
  await wooGet(f, c, "/orders", { per_page: "1" }, check);
  let currency: string | null = null;
  try {
    const s = (await wooGet(f, c, "/settings/general/woocommerce_currency", {}, check)).json as { value?: string };
    currency = typeof s.value === "string" ? s.value : null;
  } catch {
    /* a read key may not see settings; the currency comes with the orders anyway */
  }
  return { name: new URL(c.url).hostname.replace(/^www\./, ""), currency };
}

interface WooOrder {
  id?: number;
  status?: string;
  currency?: string;
  date_created_gmt?: string;
  refunds?: { total?: string }[];
  line_items?: { sku?: string; name?: string; quantity?: number; total?: string }[];
}

export function wooLines(orders: WooOrder[]): StoreLine[] {
  const out: StoreLine[] = [];
  for (const o of orders) {
    if (!o.date_created_gmt) continue;
    // Unpaid or cancelled orders are not sales; they stay as cancelled lines so the shared stock gives units back.
    const notSale = NOT_SALES.has(String(o.status ?? ""));
    const mine: StoreLine[] = (o.line_items ?? []).map((li) => ({
      orderId: String(o.id ?? ""),
      at: o.date_created_gmt!,
      sku: li.sku ?? "",
      title: li.name ?? "",
      units: Number(li.quantity ?? 0) || 0,
      sales: money(li.total),
      refunds: 0,
      currency: o.currency ?? null,
      cancelled: notSale,
      status: String(o.status ?? "").slice(0, 60) || undefined,
    }));
    // WooCommerce lists refunds as negative totals.
    spreadRefund(mine, Math.abs((o.refunds ?? []).reduce((s, r) => s + money(r.total), 0)));
    out.push(...mine);
  }
  return out;
}

export class WooCommerceConnector implements Connector {
  readonly providerId = "woocommerce" as const;
  readonly origin = "woocommerce" as const;
  readonly mode = "live" as const;
  readonly requiredScopes = ["read"] as const;
  readonly finalizationDays = 3;
  readonly lookbackDays = 7;

  constructor(private readonly cfg: { fetch?: FetchLike; check?: (url: string) => Promise<void> } = {}) {}

  async fetchDaily(ctx: FetchContext): Promise<FetchResult> {
    if (!ctx.credentials) throw new ConnectorError("auth_expired", "woocommerce: connection has no stored key");
    const c = parseWooCreds(ctx.credentials.refreshToken);
    const f = this.cfg.fetch ?? fetch;
    const check = this.cfg.check ?? assertPublicHost;
    // A day either side: the filter is in GMT; days outside the window are dropped when counting.
    const after = zonedTimeToUtc(ctx.window.from, "00:00", ctx.companyTimezone).toISOString().slice(0, 19);
    const before = zonedTimeToUtc(addDays(ctx.window.to, 1), "00:00", ctx.companyTimezone).toISOString().slice(0, 19);
    const orders: WooOrder[] = [];
    let apiCalls = 0;
    let complete = false;
    for (let page = 1; page <= MAX_PAGES; page++) {
      const { json, totalPages } = await wooGet(f, c, "/orders", { after, before, dates_are_gmt: "true", per_page: String(PER_PAGE), page: String(page), orderby: "date", order: "asc" }, check);
      apiCalls++;
      const list = Array.isArray(json) ? (json as WooOrder[]) : [];
      orders.push(...list);
      if (!list.length || list.length < PER_PAGE || (totalPages !== null && page >= totalPages)) {
        complete = true;
        break;
      }
    }
    const orderLinesAll = wooLines(orders);
    await ctx.orderLines?.(orderLinesAll);
    const { records, notes } = storeRecords(orderLinesAll, ctx, { channel: "WooCommerce" });
    if (!complete) notes.push(`More than ${MAX_PAGES * PER_PAGE} orders in this period; the rest were not counted.`);
    return { records, apiCalls, complete, notes };
  }
}
