import { randomUUID } from "node:crypto";
import type { FetchLike } from "./google";
import { addDays, zonedTimeToUtc } from "../../lib/dates";
import { type Connector, ConnectorError, connectorErrorFromHttp, type FetchContext, type FetchResult } from "./types";
import { money, type StoreLine, storeRecords } from "./store";

// WALMART MARKETPLACE LIVE connector — Walmart Marketplace API (US) with the seller's own
// Client ID and Client Secret (Seller Center → Settings → API Key Management). Each load gets a
// 15-minute token (client credentials) and lists orders created in the window (Orders API keeps
// 180 days). Read only. Status: unit-tested against mocked HTTP; NOT verified live.

const API = "https://marketplace.walmartapis.com";
const LIMIT = 200;
const MAX_PAGES = 250; // 50,000 orders per load
const OLDEST_DAYS = 180;

export interface WalmartCreds {
  clientId: string;
  clientSecret: string;
}

export function walmartKeyProblem(id: string, secret: string): string | null {
  if (!/^[A-Za-z0-9-]{20,64}$/.test(id) || !/^[A-Za-z0-9_\-+/=]{20,200}$/.test(secret)) return "This does not look like a Walmart Client ID and Client Secret. Copy them again from Seller Center → API Key Management.";
  return null;
}

export function parseWalmartCreds(secret: string): WalmartCreds {
  try {
    const c = JSON.parse(secret) as Partial<WalmartCreds>;
    if (c.clientId && c.clientSecret) return c as WalmartCreds;
  } catch {
    /* fall through */
  }
  throw new ConnectorError("auth_expired", "walmart: stored keys are not readable; connect again");
}

const headers = (extra: Record<string, string>) => ({ "wm_svc.name": "Walmart Marketplace", "wm_qos.correlation_id": randomUUID(), accept: "application/json", ...extra });

export async function walmartToken(f: FetchLike, c: WalmartCreds): Promise<string> {
  let res: Response;
  try {
    res = await f(`${API}/v3/token`, {
      method: "POST",
      headers: headers({ authorization: `Basic ${Buffer.from(`${c.clientId}:${c.clientSecret}`).toString("base64")}`, "content-type": "application/x-www-form-urlencoded" }),
      body: "grant_type=client_credentials",
      signal: AbortSignal.timeout(30_000),
    });
  } catch (err) {
    throw new ConnectorError("timeout", `walmart: token request failed (${(err as Error).name})`);
  }
  const body = await res.text();
  if (res.ok) {
    const tok = (JSON.parse(body || "{}") as { access_token?: string }).access_token;
    if (tok) return tok;
  }
  if (res.status === 400 || res.status === 401 || res.status === 403) throw new ConnectorError("auth_expired", "walmart: Walmart did not accept the Client ID and Client Secret");
  throw connectorErrorFromHttp(res.status, body, "walmart");
}

async function walmartGet(f: FetchLike, token: string, pathAndQuery: string): Promise<unknown> {
  let res: Response;
  try {
    res = await f(`${API}${pathAndQuery}`, { headers: headers({ "wm_sec.access_token": token }), signal: AbortSignal.timeout(60_000) });
  } catch (err) {
    throw new ConnectorError("timeout", `walmart: request failed (${(err as Error).name})`);
  }
  const body = await res.text();
  // No orders in the window: Walmart answers 404 "No orders found".
  if (res.status === 404 && /CONTENT_NOT_FOUND|not found/i.test(body)) return { list: { elements: { order: [] }, meta: {} } };
  if (!res.ok) throw connectorErrorFromHttp(res.status, body, "walmart");
  return JSON.parse(body || "{}");
}

interface WalmartCharge {
  chargeType?: string;
  chargeAmount?: { currency?: string; amount?: number | string };
}
interface WalmartOrder {
  purchaseOrderId?: string;
  orderDate?: number | string;
  orderLines?: {
    orderLine?: {
      item?: { productName?: string; sku?: string };
      charges?: { charge?: WalmartCharge[] };
      orderLineQuantity?: { amount?: string | number };
      orderLineStatuses?: { orderLineStatus?: { status?: string; trackingInfo?: { trackingNumber?: string; carrierName?: { carrier?: string; otherCarrier?: string } } }[] };
      refund?: { refundCharges?: { refundCharge?: { charge?: WalmartCharge }[] } } | null;
    }[];
  };
}

export function walmartLines(orders: WalmartOrder[]): StoreLine[] {
  const out: StoreLine[] = [];
  for (const o of orders) {
    const at = typeof o.orderDate === "string" && /^\d+$/.test(o.orderDate) ? Number(o.orderDate) : o.orderDate;
    if (at === undefined) continue;
    for (const l of o.orderLines?.orderLine ?? []) {
      const charges = l.charges?.charge ?? [];
      const product = charges.filter((c) => (c.chargeType ?? "PRODUCT").toUpperCase() === "PRODUCT");
      const statuses = (l.orderLineStatuses?.orderLineStatus ?? []).map((s) => (s.status ?? "").toLowerCase());
      const refunds = (l.refund?.refundCharges?.refundCharge ?? []).filter((r) => (r.charge?.chargeType ?? "PRODUCT").toUpperCase() === "PRODUCT").reduce((s, r) => s + Math.abs(money(r.charge?.chargeAmount?.amount)), 0);
      out.push({
        orderId: String(o.purchaseOrderId ?? ""),
        at,
        sku: l.item?.sku ?? "",
        title: l.item?.productName ?? "",
        units: money(l.orderLineQuantity?.amount) || 1,
        sales: product.reduce((s, c) => s + money(c.chargeAmount?.amount), 0),
        refunds,
        currency: product[0]?.chargeAmount?.currency ?? "USD",
        cancelled: statuses.length > 0 && statuses.every((s) => s === "cancelled"),
        status: statuses[statuses.length - 1] || undefined,
        tracking: (() => { const ti = (l.orderLineStatuses?.orderLineStatus ?? []).map((s) => s.trackingInfo).find((x) => x?.trackingNumber); return ti ? [ti.carrierName?.carrier ?? ti.carrierName?.otherCarrier, ti.trackingNumber].filter(Boolean).join(" ") : undefined; })(),
      });
    }
  }
  return out;
}

export class WalmartConnector implements Connector {
  readonly providerId = "walmart_seller" as const;
  readonly origin = "walmart_seller" as const;
  readonly mode = "live" as const;
  readonly requiredScopes = [] as const;
  readonly finalizationDays = 3;
  readonly lookbackDays = 7;

  constructor(private readonly cfg: { fetch?: FetchLike } = {}) {}

  async fetchDaily(ctx: FetchContext): Promise<FetchResult> {
    if (!ctx.credentials) throw new ConnectorError("auth_expired", "walmart: connection has no stored keys");
    const c = parseWalmartCreds(ctx.credentials.refreshToken);
    const f = this.cfg.fetch ?? fetch;
    const notes: string[] = [];
    const oldest = addDays(ctx.now.toISOString().slice(0, 10), -OLDEST_DAYS + 1);
    const from = ctx.window.from < oldest ? oldest : ctx.window.from;
    if (from !== ctx.window.from) notes.push(`Walmart keeps orders in its API for ${OLDEST_DAYS} days; days before ${from} are not available.`);
    if (from > ctx.window.to) return { records: [], apiCalls: 0, complete: true, notes };
    const token = await walmartToken(f, c);
    let apiCalls = 1;
    const start = zonedTimeToUtc(from, "00:00", ctx.companyTimezone).toISOString();
    const end = zonedTimeToUtc(addDays(ctx.window.to, 1), "00:00", ctx.companyTimezone).toISOString();
    let next: string | null = `/v3/orders?${new URLSearchParams({ createdStartDate: start, createdEndDate: end, limit: String(LIMIT) }).toString()}`;
    const orders: WalmartOrder[] = [];
    let complete = false;
    for (let page = 0; page < MAX_PAGES && next; page++) {
      const json = (await walmartGet(f, token, next)) as { list?: { meta?: { nextCursor?: string | null }; elements?: { order?: WalmartOrder[] } } };
      apiCalls++;
      orders.push(...(json.list?.elements?.order ?? []));
      const cursor = json.list?.meta?.nextCursor;
      // nextCursor is the query string of the next page ("?limit=…&nextCursor=…").
      next = cursor && /^\?[A-Za-z0-9=&%._:+\-]+$/.test(cursor) ? `/v3/orders${cursor}` : null;
      if (!next) complete = true;
    }
    const orderLinesAll = walmartLines(orders);
    await ctx.orderLines?.(orderLinesAll);
    const out = storeRecords(orderLinesAll, ctx, { channel: "Walmart" });
    if (!complete) out.notes.push(`More than ${MAX_PAGES * LIMIT} orders in this period; the rest were not counted.`);
    return { records: out.records, apiCalls, complete, notes: [...notes, ...out.notes] };
  }
}

/** Proves the keys work and can read orders. */
export async function walmartCheck(f: FetchLike, c: WalmartCreds, now = new Date()): Promise<void> {
  const token = await walmartToken(f, c);
  const since = new Date(now.getTime() - 7 * 86_400_000).toISOString();
  await walmartGet(f, token, `/v3/orders?${new URLSearchParams({ createdStartDate: since, limit: "1" }).toString()}`);
}
