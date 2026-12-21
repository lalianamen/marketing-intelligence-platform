import { gunzipSync } from "node:zlib";
import type { FetchLike } from "./google";
import { addDays, zonedTimeToUtc } from "../../lib/dates";
import { type Connector, ConnectorError, connectorErrorFromHttp, type FetchContext, type FetchResult } from "./types";
import { money, type StoreLine, storeRecords } from "./store";

// AMAZON SELLER LIVE connector — Selling Partner API (SP-API) for the seller's OWN account.
// The seller registers once as a "private developer" in Seller Central (Apps and Services →
// Develop Apps; role "Inventory and Order Tracking"), creates an app, presses "Authorize" and gives
// us the app's LWA Client ID, Client Secret and the refresh token. (A "Connect with Amazon" button
// needs the platform registered as a public developer with Amazon's review — later.)
// Data: Reports API, GET_FLAT_FILE_ALL_ORDERS_DATA_BY_ORDER_DATE_GENERAL (one line per order item:
// SKU, product name, quantity, item price, status). Reports are prepared in the background: the
// first load asks for them and looks again a few minutes later (report_pending), like Yelp.
// Buyer names and addresses are not read (this report has no buyer names; the city/ZIP columns are skipped).
// Status: unit-tested against mocked HTTP; NOT verified live.

export const AMAZON_REGIONS = {
  na: { host: "https://sellingpartnerapi-na.amazon.com", label: "North America (US, Canada, Mexico, Brazil)" },
  eu: { host: "https://sellingpartnerapi-eu.amazon.com", label: "Europe, Middle East, India" },
  fe: { host: "https://sellingpartnerapi-fe.amazon.com", label: "Japan, Australia, Singapore" },
} as const;
export type AmazonRegion = keyof typeof AMAZON_REGIONS;

const LWA_TOKEN = "https://api.amazon.com/auth/o2/token";
const REPORT = "GET_FLAT_FILE_ALL_ORDERS_DATA_BY_ORDER_DATE_GENERAL";
const CHUNK_DAYS = 30;
const RECHECK_SECONDS = 180;
const GIVE_UP_MS = 6 * 3600_000;

export interface AmazonCreds {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  region: AmazonRegion;
}

export function amazonKeyProblem(c: { clientId: string; clientSecret: string; refreshToken: string }): string | null {
  if (!/^amzn1\.application-oa2-client\.[a-z0-9]{20,64}$/i.test(c.clientId)) return "The Client ID should start with amzn1.application-oa2-client. Copy it again from Seller Central → Develop Apps → View (LWA credentials).";
  if (!/^[A-Za-z0-9._-]{30,200}$/.test(c.clientSecret)) return "This does not look like the LWA Client Secret. Copy it again from Seller Central → Develop Apps → View.";
  if (!/^Atzr\|[A-Za-z0-9\-_.|=+/]{20,1000}$/.test(c.refreshToken)) return "The refresh token should start with Atzr|. Press Authorize next to your app in Develop Apps and copy the token it shows.";
  return null;
}

export function parseAmazonCreds(secret: string): AmazonCreds {
  try {
    const c = JSON.parse(secret) as Partial<AmazonCreds>;
    if (c.clientId && c.clientSecret && c.refreshToken && c.region && c.region in AMAZON_REGIONS) return c as AmazonCreds;
  } catch {
    /* fall through */
  }
  throw new ConnectorError("auth_expired", "amazon: stored keys are not readable; connect again");
}

export async function amazonToken(f: FetchLike, c: AmazonCreds): Promise<string> {
  let res: Response;
  try {
    res = await f(LWA_TOKEN, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: c.refreshToken, client_id: c.clientId, client_secret: c.clientSecret }).toString(),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (err) {
    throw new ConnectorError("timeout", `amazon: token request failed (${(err as Error).name})`);
  }
  const body = await res.text();
  if (res.ok) {
    const tok = (JSON.parse(body || "{}") as { access_token?: string }).access_token;
    if (tok) return tok;
  }
  if (res.status === 400 || res.status === 401) throw new ConnectorError("auth_expired", "amazon: Amazon did not accept the keys (invalid_grant or invalid_client)");
  throw connectorErrorFromHttp(res.status, body, "amazon");
}

async function sp(f: FetchLike, c: AmazonCreds, token: string, path: string, init: { method?: string; body?: unknown } = {}): Promise<unknown> {
  let res: Response;
  try {
    res = await f(`${AMAZON_REGIONS[c.region].host}${path}`, {
      method: init.method ?? "GET",
      headers: { "x-amz-access-token": token, accept: "application/json", ...(init.body ? { "content-type": "application/json" } : {}) },
      body: init.body ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(60_000),
    });
  } catch (err) {
    throw new ConnectorError("timeout", `amazon: request failed (${(err as Error).name})`);
  }
  const body = await res.text();
  if (res.status === 403 && /Unauthorized|AccessDenied|role/i.test(body)) throw new ConnectorError("permission_denied", "amazon: the app may not read orders (add the role Inventory and Order Tracking to the app, then authorize again)");
  if (!res.ok) throw connectorErrorFromHttp(res.status, body, "amazon");
  return JSON.parse(body || "{}");
}

/** Marketplaces the seller sells in (for connecting). */
export async function amazonMarketplaces(f: FetchLike, c: AmazonCreds): Promise<{ id: string; name: string; currency: string | null }[]> {
  const token = await amazonToken(f, c);
  const json = (await sp(f, c, token, "/sellers/v1/marketplaceParticipations")) as {
    payload?: { marketplace?: { id?: string; name?: string; domainName?: string; defaultCurrencyCode?: string }; participation?: { isParticipating?: boolean } }[];
  };
  return (json.payload ?? [])
    .filter((p) => p.marketplace?.id && p.participation?.isParticipating !== false && !/non-amazon/i.test(p.marketplace.name ?? ""))
    .map((p) => ({ id: p.marketplace!.id!, name: p.marketplace!.domainName ?? p.marketplace!.name ?? p.marketplace!.id!, currency: p.marketplace!.defaultCurrencyCode ?? null }));
}

/** Pieces of at most 30 days (Amazon's limit for this report), oldest first. */
export function amazonChunks(window: { from: string; to: string }): { from: string; to: string }[] {
  const out: { from: string; to: string }[] = [];
  for (let from = window.from; from <= window.to; from = addDays(from, CHUNK_DAYS)) {
    const to = addDays(from, CHUNK_DAYS - 1);
    out.push({ from, to: to < window.to ? to : window.to });
  }
  return out;
}

/** Tab-separated report → rows keyed by column name. */
export function parseTsv(text: string): Record<string, string>[] {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.length);
  if (!lines.length) return [];
  const head = lines[0]!.split("\t").map((h) => h.trim().toLowerCase());
  return lines.slice(1).map((l) => {
    const cells = l.split("\t");
    const row: Record<string, string> = {};
    head.forEach((h, i) => (row[h] = (cells[i] ?? "").trim()));
    return row;
  });
}

export function amazonLines(rows: Record<string, string>[]): { lines: StoreLine[]; pendingNoPrice: number } {
  const out: StoreLine[] = [];
  let pendingNoPrice = 0;
  for (const r of rows) {
    const orderId = r["amazon-order-id"];
    const at = r["purchase-date"];
    if (!orderId || !at) continue;
    const status = (r["order-status"] ?? "").toLowerCase();
    const item = (r["item-status"] ?? "").toLowerCase();
    const price = r["item-price"];
    if (!price && status === "pending") pendingNoPrice++;
    out.push({
      orderId,
      at,
      sku: r["sku"] ?? "",
      title: r["product-name"] ?? r["asin"] ?? "",
      units: Number(r["quantity"] ?? 0) || 0,
      // item-price is the price of all units on the line; promotions are shown as their own column.
      sales: money(price) - Math.abs(money(r["item-promotion-discount"])),
      refunds: 0,
      currency: r["currency"] || null,
      cancelled: status === "cancelled" || item === "cancelled",
      status: status || undefined,
    });
  }
  return { lines: out, pendingNoPrice };
}

type Pending = Record<string, { id: string; at: string }>;

export class AmazonSellerConnector implements Connector {
  readonly providerId = "amazon_seller" as const;
  readonly origin = "amazon_seller" as const;
  readonly mode = "live" as const;
  readonly requiredScopes = [] as const;
  readonly finalizationDays = 3;
  /** Pending orders get their prices a few days later. */
  readonly lookbackDays = 7;

  constructor(private readonly cfg: { fetch?: FetchLike } = {}) {}

  async fetchDaily(ctx: FetchContext): Promise<FetchResult> {
    if (!ctx.credentials) throw new ConnectorError("auth_expired", "amazon: connection has no stored keys");
    const c = parseAmazonCreds(ctx.credentials.refreshToken);
    const marketplace = ctx.externalAccountId;
    if (!/^[A-Z0-9]{8,20}$/.test(marketplace)) throw new ConnectorError("invalid_request", "amazon: unexpected marketplace id");
    const f = this.cfg.fetch ?? fetch;
    const token = await amazonToken(f, c);
    let apiCalls = 1;
    const state = (await ctx.state?.get()) ?? {};
    const pending: Pending = { ...((state.amazon_reports as Pending | undefined) ?? {}) };
    const chunks = amazonChunks(ctx.window);
    const texts: string[] = [];
    let waiting = 0;
    for (const ch of chunks) {
      const k = `${marketplace}|${ch.from}|${ch.to}`;
      const p = pending[k];
      if (p && ctx.now.getTime() - Date.parse(p.at) < GIVE_UP_MS) {
        const r = (await sp(f, c, token, `/reports/2021-06-30/reports/${encodeURIComponent(p.id)}`)) as { processingStatus?: string; reportDocumentId?: string };
        apiCalls++;
        if (r.processingStatus === "DONE" && r.reportDocumentId) {
          const doc = (await sp(f, c, token, `/reports/2021-06-30/documents/${encodeURIComponent(r.reportDocumentId)}`)) as { url?: string; compressionAlgorithm?: string };
          apiCalls++;
          texts.push(await download(f, doc));
          apiCalls++;
          continue;
        }
        // CANCELLED: Amazon had no orders for these days (nothing to show), not an error.
        if (r.processingStatus === "CANCELLED") continue;
        if (r.processingStatus === "IN_QUEUE" || r.processingStatus === "IN_PROGRESS") {
          waiting++;
          continue;
        }
        // FATAL: ask again below.
      }
      const created = (await sp(f, c, token, "/reports/2021-06-30/reports", {
        method: "POST",
        body: {
          reportType: REPORT,
          marketplaceIds: [marketplace],
          dataStartTime: zonedTimeToUtc(ch.from, "00:00", ctx.companyTimezone).toISOString(),
          dataEndTime: new Date(zonedTimeToUtc(addDays(ch.to, 1), "00:00", ctx.companyTimezone).getTime() - 1000).toISOString(),
        },
      })) as { reportId?: string };
      apiCalls++;
      if (!created.reportId) throw new ConnectorError("unavailable", "amazon: Amazon did not start the report");
      pending[k] = { id: created.reportId, at: ctx.now.toISOString() };
      waiting++;
    }
    for (const [k, p] of Object.entries(pending)) if (ctx.now.getTime() - Date.parse(p.at) > 2 * GIVE_UP_MS) delete pending[k];
    if (!waiting) for (const ch of chunks) delete pending[`${marketplace}|${ch.from}|${ch.to}`];
    await ctx.state?.set({ ...state, amazon_reports: pending });
    if (waiting) throw new ConnectorError("report_pending", `amazon: Amazon is preparing the order report (${waiting} of ${chunks.length}); looking again in a few minutes`, RECHECK_SECONDS);

    const rows = texts.flatMap(parseTsv);
    const { lines, pendingNoPrice } = amazonLines(rows);
    const orderLinesAll = lines;
    await ctx.orderLines?.(orderLinesAll);
    const out = storeRecords(orderLinesAll, ctx, { channel: "Amazon" });
    if (pendingNoPrice) out.notes.push(`${pendingNoPrice} pending order lines have no price yet; their money is added when Amazon confirms them.`);
    out.notes.push("Amazon's order report has no refunds; returns are not subtracted yet.");
    return { records: out.records, apiCalls, complete: true, notes: out.notes };
  }
}

async function download(f: FetchLike, doc: { url?: string; compressionAlgorithm?: string }): Promise<string> {
  if (!doc.url || !/^https:\/\/[a-z0-9.-]+\.amazonaws\.com\//i.test(doc.url)) throw new ConnectorError("unavailable", "amazon: unexpected report address");
  let res: Response;
  try {
    res = await f(doc.url, { signal: AbortSignal.timeout(120_000) });
  } catch (err) {
    throw new ConnectorError("timeout", `amazon: report download failed (${(err as Error).name})`);
  }
  if (!res.ok) throw connectorErrorFromHttp(res.status, "", "amazon");
  const buf = Buffer.from(await res.arrayBuffer());
  const bytes = doc.compressionAlgorithm === "GZIP" ? gunzipSync(buf) : buf;
  // Amazon's flat files are UTF-8 in North America; older European files may be Windows-1252.
  return new TextDecoder("utf-8").decode(bytes);
}
