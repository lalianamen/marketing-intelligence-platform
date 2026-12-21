import type { FetchLike } from "./google";
import { addDays, zonedTimeToUtc } from "../../lib/dates";
import { assertPublicHost, normalizeSiteUrl } from "../net/publicUrl";
import { type Connector, ConnectorError, connectorErrorFromHttp, type FetchContext, type FetchResult } from "./types";
import { money, type StoreLine, storeRecords } from "./store";

// MIRAKL LIVE connector — one connector for the many retailer marketplaces that run on Mirakl
// (Lowe's, Best Buy, Macy's, Kroger, Home Depot's drop-ship suppliers and more). The seller (or
// supplier) copies the API key from their seller portal (their name → API Key) and the portal's
// address. Orders: OR11 GET /api/orders (by creation date, 100 per page). Shop: A01 GET /api/account.
// Status: unit-tested against mocked HTTP; NOT verified live.

const MAX = 100;
const MAX_PAGES = 300; // 30,000 orders per load
const NOT_SALES = new Set(["CANCELED", "CANCELLED", "REFUSED", "STAGING", "WAITING_ACCEPTANCE", "WAITING_DEBIT"]);

/** Known marketplaces: label shown to the user; any other Mirakl portal works by its address. */
export const MIRAKL_MARKETPLACES: { id: string; label: string; hint: string }[] = [
  { id: "homedepot", label: "The Home Depot", hint: "Drop-ship suppliers (by invitation)" },
  { id: "lowes", label: "Lowe's", hint: "lowesus-prod.mirakl.net" },
  { id: "bestbuy", label: "Best Buy", hint: "" },
  { id: "macys", label: "Macy's", hint: "" },
  { id: "kroger", label: "Kroger", hint: "" },
  { id: "other", label: "Another Mirakl marketplace", hint: "" },
];

export interface MiraklCreds {
  url: string; // https://xxx.mirakl.net
  key: string;
  marketplace: string; // label
}

export function miraklKeyProblem(key: string): string | null {
  if (!/^[A-Za-z0-9-]{20,80}$/.test(key)) return "This does not look like a Mirakl API key. Copy it again from your seller portal (your name → API Key).";
  return null;
}

export function parseMiraklCreds(secret: string): MiraklCreds {
  try {
    const c = JSON.parse(secret) as Partial<MiraklCreds>;
    if (c.url && c.key && normalizeSiteUrl(c.url) === c.url) return { url: c.url, key: c.key, marketplace: c.marketplace ?? "Mirakl" };
  } catch {
    /* fall through */
  }
  throw new ConnectorError("auth_expired", "mirakl: stored key is not readable; connect again");
}

/** The portal's address, without any page path: the API lives at the root (https://x.mirakl.net/api/…). */
export function miraklBase(input: string): string | null {
  const s = normalizeSiteUrl(input);
  return s ? new URL(s).origin : null;
}

export async function miraklGet(f: FetchLike, c: { url: string; key: string }, path: string, params: Record<string, string> = {}, check = assertPublicHost): Promise<unknown> {
  const url = new URL(`${c.url}/api${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  try {
    await check(url.toString());
  } catch {
    throw new ConnectorError("invalid_request", "mirakl: the portal address is not a public website");
  }
  let res: Response;
  try {
    res = await f(url.toString(), { headers: { authorization: c.key, accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(60_000) });
  } catch (err) {
    throw new ConnectorError("timeout", `mirakl: the marketplace did not answer (${(err as Error).name})`);
  }
  const body = await res.text();
  if (!res.ok) {
    if (res.status === 404) throw new ConnectorError("invalid_request", "mirakl: no Mirakl API at this address");
    throw connectorErrorFromHttp(res.status, body, "mirakl");
  }
  try {
    return JSON.parse(body);
  } catch {
    throw new ConnectorError("invalid_request", "mirakl: the address answered with a web page instead of data");
  }
}

export async function miraklShopInfo(f: FetchLike, c: { url: string; key: string }, check = assertPublicHost): Promise<{ id: string; name: string; currency: string | null }> {
  const a = (await miraklGet(f, c, "/account", {}, check)) as { shop_id?: number | string; shop_name?: string; currency_iso_code?: string };
  if (a.shop_id === undefined) throw new ConnectorError("invalid_request", "mirakl: the answer has no shop");
  return { id: String(a.shop_id), name: a.shop_name ?? `Shop ${a.shop_id}`, currency: a.currency_iso_code ?? null };
}

interface MiraklOrder {
  order_id?: string;
  created_date?: string;
  order_state?: string;
  shipping_tracking?: string;
  shipping_company?: string;
  currency_iso_code?: string;
  order_lines?: { offer_sku?: string; product_sku?: string; product_title?: string; quantity?: number; price?: number | string; order_line_state?: string; refunds?: { amount?: number | string }[] }[];
}

export function miraklLines(orders: MiraklOrder[]): StoreLine[] {
  const out: StoreLine[] = [];
  for (const o of orders) {
    if (!o.created_date) continue;
    const orderGone = NOT_SALES.has(String(o.order_state ?? "").toUpperCase());
    for (const l of o.order_lines ?? []) {
      out.push({
        orderId: String(o.order_id ?? ""),
        at: o.created_date,
        sku: l.offer_sku || l.product_sku || "",
        title: l.product_title ?? "",
        units: Number(l.quantity ?? 0) || 0,
        sales: money(l.price),
        refunds: (l.refunds ?? []).reduce((s, r) => s + Math.abs(money(r.amount)), 0),
        currency: o.currency_iso_code ?? null,
        cancelled: orderGone || NOT_SALES.has(String(l.order_line_state ?? "").toUpperCase()),
        status: String(l.order_line_state || o.order_state || "").toLowerCase().replace(/_/g, " ") || undefined,
        tracking: o.shipping_tracking ? [o.shipping_company, o.shipping_tracking].filter(Boolean).join(" ") : undefined,
      });
    }
  }
  return out;
}

export class MiraklConnector implements Connector {
  readonly providerId = "mirakl" as const;
  readonly origin = "mirakl" as const;
  readonly mode = "live" as const;
  readonly requiredScopes = [] as const;
  readonly finalizationDays = 3;
  readonly lookbackDays = 7;

  constructor(private readonly cfg: { fetch?: FetchLike; check?: (url: string) => Promise<void> } = {}) {}

  async fetchDaily(ctx: FetchContext): Promise<FetchResult> {
    if (!ctx.credentials) throw new ConnectorError("auth_expired", "mirakl: connection has no stored key");
    const c = parseMiraklCreds(ctx.credentials.refreshToken);
    const f = this.cfg.fetch ?? fetch;
    const check = this.cfg.check ?? assertPublicHost;
    const start = zonedTimeToUtc(ctx.window.from, "00:00", ctx.companyTimezone).toISOString();
    const end = zonedTimeToUtc(addDays(ctx.window.to, 1), "00:00", ctx.companyTimezone).toISOString();
    const orders: MiraklOrder[] = [];
    let apiCalls = 0;
    let complete = false;
    for (let page = 0; page < MAX_PAGES; page++) {
      const json = (await miraklGet(f, c, "/orders", { start_date: start, end_date: end, max: String(MAX), offset: String(page * MAX), sort: "dateCreated", order: "asc" }, check)) as { orders?: MiraklOrder[]; total_count?: number };
      apiCalls++;
      const list = json.orders ?? [];
      orders.push(...list);
      if (!list.length || list.length < MAX || (typeof json.total_count === "number" && (page + 1) * MAX >= json.total_count)) {
        complete = true;
        break;
      }
    }
    const orderLinesAll = miraklLines(orders);
    await ctx.orderLines?.(orderLinesAll);
    const { records, notes } = storeRecords(orderLinesAll, ctx, { channel: c.marketplace });
    if (!complete) notes.push(`More than ${MAX_PAGES * MAX} orders in this period; the rest were not counted.`);
    return { records, apiCalls, complete, notes };
  }
}
