import { createHash, createHmac } from "node:crypto";
import type { FetchLike } from "./google";
import { addDays, zonedTimeToUtc } from "../../lib/dates";
import { type Connector, ConnectorError, connectorErrorFromHttp, type FetchContext, type FetchResult, type ProviderDailyRecord } from "./types";
import { money, spreadRefund, type StoreLine, storeRecords } from "./store";

// EBAY LIVE connector — the seller signs in with eBay (OAuth, the platform's own eBay app from
// Platform setup: App ID, Cert ID and RuName).
//   - Orders: Sell Fulfillment API getOrders (orders by creation date; line items with SKU,
//     title, quantity, price and refunds). No buyer details are read or stored.
//   - Listing views and impressions per day: Sell Analytics API traffic report (a failure here
//     keeps the orders; note).
// The connection's secret is JSON {refreshToken, marketplace}. eBay refresh tokens last 18 months.
// Status: unit-tested against mocked HTTP; NOT verified live.

export const EBAY_AUTH_URL = "https://auth.ebay.com/oauth2/authorize";
export const EBAY_TOKEN_URL = "https://api.ebay.com/identity/v1/oauth2/token";
const API = "https://api.ebay.com";
export const EBAY_SCOPES = [
  "https://api.ebay.com/oauth/api_scope/sell.fulfillment.readonly",
  "https://api.ebay.com/oauth/api_scope/sell.analytics.readonly",
  "https://api.ebay.com/oauth/api_scope/commerce.identity.readonly",
];
/** Publishing from the catalog (Sell Inventory API + business policies). */
export const EBAY_PUBLISH_SCOPES = ["https://api.ebay.com/oauth/api_scope/sell.inventory", "https://api.ebay.com/oauth/api_scope/sell.account.readonly"];
/** Buyer messages and feedback (Products → Inbox). */
export const EBAY_INBOX_SCOPES = ["https://api.ebay.com/oauth/api_scope/commerce.message", "https://api.ebay.com/oauth/api_scope"];
/** Asked at "Connect with eBay": reading numbers, publishing products, buyer messages and feedback. */
export const EBAY_CONNECT_SCOPES = [...EBAY_SCOPES, ...EBAY_PUBLISH_SCOPES, ...EBAY_INBOX_SCOPES];
const PAGE = 200;
const MAX_PAGES = 100; // 20,000 orders per load

export interface EbayApp {
  appId: string;
  certId: string;
  ruName: string;
}

export interface EbayCreds {
  refreshToken: string;
  marketplace: string;
}

export function parseEbayCreds(secret: string): EbayCreds {
  try {
    const c = JSON.parse(secret) as Partial<EbayCreds>;
    if (c.refreshToken) return { refreshToken: c.refreshToken, marketplace: /^EBAY_[A-Z_]{2,8}$/.test(c.marketplace ?? "") ? c.marketplace! : "EBAY_US" };
  } catch {
    /* fall through */
  }
  throw new ConnectorError("auth_expired", "ebay: stored sign-in is not readable; connect again");
}

/** eBay keys: App ID like "Name-App-PRD-1a2b3c4d5-6e7f8a9b", Cert ID like "PRD-1a2b...", RuName like "Name-Name-App-PRD-abcdef". */
export function ebayKeyProblem(k: { appId: string; certId: string; ruName: string }): string | null {
  if (!/^[A-Za-z0-9._-]{10,100}$/.test(k.appId)) return "Paste the App ID (Client ID) from the eBay developer keys page.";
  if (/-SBX-/.test(k.appId)) return "This is a Sandbox key. Use the Production keyset.";
  if (!/^[A-Za-z0-9._-]{10,100}$/.test(k.certId)) return "Paste the Cert ID (Client Secret) from the eBay developer keys page.";
  if (!/^[A-Za-z0-9._-]{5,120}$/.test(k.ruName) || /^https?:/i.test(k.ruName)) return "Paste the RuName (eBay Redirect URL name), not a web address.";
  return null;
}

async function tokenCall(f: FetchLike, app: EbayApp, params: Record<string, string>): Promise<{ access_token?: string; refresh_token?: string }> {
  let res: Response;
  try {
    res = await f(EBAY_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", authorization: `Basic ${Buffer.from(`${app.appId}:${app.certId}`).toString("base64")}` },
      body: new URLSearchParams(params).toString(),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (err) {
    throw new ConnectorError("timeout", `ebay: token request failed (${(err as Error).name})`);
  }
  const text = await res.text();
  if (res.ok) return JSON.parse(text) as { access_token?: string; refresh_token?: string };
  if (/invalid_grant/.test(text)) throw new ConnectorError("auth_expired", "ebay: the sign-in expired or was revoked; connect again");
  if (/invalid_client/.test(text)) throw new ConnectorError("not_configured", "ebay: the platform's eBay app keys were not accepted (Platform setup → eBay)");
  throw connectorErrorFromHttp(res.status, text, "ebay");
}

export async function ebayExchangeCode(f: FetchLike, app: EbayApp, code: string): Promise<{ accessToken: string; refreshToken: string }> {
  const t = await tokenCall(f, app, { grant_type: "authorization_code", code, redirect_uri: app.ruName });
  if (!t.access_token || !t.refresh_token) throw new ConnectorError("auth_expired", "ebay: no long-lived sign-in returned");
  return { accessToken: t.access_token, refreshToken: t.refresh_token };
}

export async function ebayAccessToken(f: FetchLike, app: EbayApp, refreshToken: string, scopes: string[] = EBAY_SCOPES): Promise<string> {
  const t = await tokenCall(f, app, { grant_type: "refresh_token", refresh_token: refreshToken, scope: scopes.join(" ") });
  if (!t.access_token) throw new ConnectorError("auth_expired", "ebay: no access token returned");
  return t.access_token;
}

/** The platform's own application token (public data such as eBay search; no seller sign-in). */
export async function ebayAppToken(f: FetchLike, app: EbayApp): Promise<string> {
  const t = await tokenCall(f, app, { grant_type: "client_credentials", scope: "https://api.ebay.com/oauth/api_scope" });
  if (!t.access_token) throw new ConnectorError("not_configured", "ebay: no application token returned");
  return t.access_token;
}

/** Platform setup check: eBay gives an application token only for valid App ID + Cert ID. */
export async function checkEbayApp(f: FetchLike, app: EbayApp): Promise<{ ok: boolean; message: string }> {
  try {
    await tokenCall(f, app, { grant_type: "client_credentials", scope: "https://api.ebay.com/oauth/api_scope" });
    return { ok: true, message: "eBay accepted the App ID and Cert ID." };
  } catch (e) {
    const err = e as ConnectorError;
    return { ok: false, message: err.code === "not_configured" ? "eBay did not accept this App ID and Cert ID. Copy them again from the Production keyset." : "eBay did not answer. Please try again." };
  }
}

async function ebayGet(f: FetchLike, url: string, token: string, marketplace?: string): Promise<unknown> {
  let res: Response;
  try {
    res = await f(url, { headers: { authorization: `Bearer ${token}`, accept: "application/json", ...(marketplace ? { "x-ebay-c-marketplace-id": marketplace } : {}) }, signal: AbortSignal.timeout(60_000) });
  } catch (err) {
    throw new ConnectorError("timeout", `ebay: request failed (${(err as Error).name})`);
  }
  const text = await res.text();
  if (res.ok) return text ? JSON.parse(text) : {};
  throw connectorErrorFromHttp(res.status, text, "ebay");
}

/** The signed-in seller (Commerce Identity API): id, user name and home marketplace. */
export async function ebayUser(f: FetchLike, token: string): Promise<{ id: string; name: string; marketplace: string }> {
  const u = (await ebayGet(f, "https://apiz.ebay.com/commerce/identity/v1/user/", token)) as { userId?: string; username?: string; registrationMarketplaceId?: string };
  if (!u.userId) throw new ConnectorError("invalid_request", "ebay: the account has no user id");
  return { id: u.userId, name: u.username ?? "eBay", marketplace: /^EBAY_[A-Z_]{2,8}$/.test(u.registrationMarketplaceId ?? "") ? u.registrationMarketplaceId! : "EBAY_US" };
}

interface EbayAmount {
  value?: string;
  currency?: string;
}
export interface EbayOrder {
  orderId?: string;
  creationDate?: string;
  orderPaymentStatus?: string;
  cancelStatus?: { cancelState?: string };
  orderFulfillmentStatus?: string;
  lineItems?: {
    lineItemId?: string;
    legacyItemId?: string;
    sku?: string;
    title?: string;
    quantity?: number;
    lineItemCost?: EbayAmount;
    discountedLineItemCost?: EbayAmount;
    refunds?: { amount?: EbayAmount }[];
  }[];
  paymentSummary?: { refunds?: { amount?: EbayAmount; refundStatus?: string }[] };
}

/** eBay orders → order lines. Line refunds when eBay gives them, else the order's refunds spread over its lines. */
export function ebayLines(orders: EbayOrder[]): StoreLine[] {
  const out: StoreLine[] = [];
  for (const o of orders) {
    if (!o.orderId || !o.creationDate) continue;
    const cancelled = o.cancelStatus?.cancelState === "CANCELED";
    const lines: StoreLine[] = [];
    let lineRefunds = 0;
    for (const li of o.lineItems ?? []) {
      const cost = li.discountedLineItemCost ?? li.lineItemCost;
      const refunds = (li.refunds ?? []).reduce((s, r) => s + Math.abs(money(r.amount?.value)), 0);
      lineRefunds += refunds;
      lines.push({
        orderId: o.orderId,
        at: o.creationDate,
        sku: (li.sku || li.legacyItemId || "").trim(),
        title: (li.title ?? "").trim(),
        units: Number(li.quantity ?? 0) || 0,
        sales: money(cost?.value),
        refunds,
        currency: cost?.currency ?? null,
        cancelled,
        status: cancelled ? "cancelled" : (o.orderFulfillmentStatus ?? "").toLowerCase().replace(/_/g, " ") || undefined,
      });
    }
    if (!lineRefunds) {
      const orderRefund = (o.paymentSummary?.refunds ?? []).filter((r) => !r.refundStatus || r.refundStatus === "REFUNDED").reduce((s, r) => s + Math.abs(money(r.amount?.value)), 0);
      spreadRefund(lines, orderRefund);
    }
    out.push(...lines);
  }
  return out;
}

/** Traffic report (dimension DAY) → listing impressions and page views per day. */
export function ebayTrafficDays(json: {
  header?: { metrics?: { key?: string }[] };
  records?: { dimensionValues?: { value?: string }[]; metricValues?: { value?: number | string; applicable?: boolean }[] }[];
}): Map<string, { impressions: number; views: number }> {
  const keys = (json.header?.metrics ?? []).map((m) => m.key);
  const iImp = keys.indexOf("LISTING_IMPRESSION_TOTAL");
  const iViews = keys.indexOf("LISTING_VIEWS_TOTAL");
  const out = new Map<string, { impressions: number; views: number }>();
  for (const r of json.records ?? []) {
    const d = r.dimensionValues?.[0]?.value ?? "";
    const m = /^(\d{4})(\d{2})(\d{2})$/.exec(d);
    if (!m) continue;
    const v = (i: number) => (i >= 0 && r.metricValues?.[i]?.applicable !== false ? Number(r.metricValues?.[i]?.value ?? 0) || 0 : 0);
    out.set(`${m[1]}-${m[2]}-${m[3]}`, { impressions: v(iImp), views: v(iViews) });
  }
  return out;
}

export class EbayConnector implements Connector {
  readonly providerId = "ebay" as const;
  readonly origin = "ebay" as const;
  readonly mode = "live" as const;
  readonly requiredScopes = EBAY_SCOPES;
  readonly finalizationDays = 3;
  readonly lookbackDays = 7;

  constructor(private readonly cfg: { app: EbayApp; fetch?: FetchLike }) {}

  async fetchDaily(ctx: FetchContext): Promise<FetchResult> {
    if (!ctx.credentials) throw new ConnectorError("auth_expired", "ebay: connection has no stored sign-in");
    const c = parseEbayCreds(ctx.credentials.refreshToken);
    const f = this.cfg.fetch ?? fetch;
    const token = await ebayAccessToken(f, this.cfg.app, c.refreshToken);
    let apiCalls = 1;
    const start = zonedTimeToUtc(ctx.window.from, "00:00", ctx.companyTimezone).toISOString();
    const end = new Date(zonedTimeToUtc(addDays(ctx.window.to, 1), "00:00", ctx.companyTimezone).getTime() - 1).toISOString();
    const filter = encodeURIComponent(`creationdate:[${start}..${end}]`);
    const orders: EbayOrder[] = [];
    let complete = false;
    for (let page = 0; page < MAX_PAGES; page++) {
      const json = (await ebayGet(f, `${API}/sell/fulfillment/v1/order?filter=${filter}&limit=${PAGE}&offset=${page * PAGE}`, token)) as { orders?: EbayOrder[]; total?: number; next?: string };
      apiCalls++;
      const got = json.orders ?? [];
      orders.push(...got);
      if (!json.next || got.length < PAGE) {
        complete = true;
        break;
      }
    }
    const orderLinesAll = ebayLines(orders);
    await ctx.orderLines?.(orderLinesAll);
    const { records, notes } = storeRecords(orderLinesAll, ctx, { channel: "eBay" });
    if (!complete) notes.push(`More than ${MAX_PAGES * PAGE} orders in this period; the rest were not counted.`);

    // Listing impressions and views per day (eBay keeps about two years; ranges up to 90 days).
    try {
      let from = ctx.window.from;
      while (from <= ctx.window.to) {
        const to = addDays(from, 89) < ctx.window.to ? addDays(from, 89) : ctx.window.to;
        const f8 = (d: string) => d.replace(/-/g, "");
        const q = `dimension=DAY&filter=${encodeURIComponent(`marketplace_ids:{${c.marketplace}},date_range:[${f8(from)}..${f8(to)}]`)}&metric=LISTING_IMPRESSION_TOTAL,LISTING_VIEWS_TOTAL`;
        const json = (await ebayGet(f, `${API}/sell/analytics/v1/traffic_report?${q}`, token)) as Parameters<typeof ebayTrafficDays>[0];
        apiCalls++;
        for (const [date, v] of ebayTrafficDays(json)) {
          if (date < ctx.window.from || date > ctx.window.to || (!v.impressions && !v.views)) continue;
          records.push(listingRow(ctx, date, v));
        }
        from = addDays(to, 1);
      }
    } catch (err) {
      if (err instanceof ConnectorError && err.code === "auth_expired") throw err;
      notes.push(`Listing views did not load: ${(err as Error).message}`);
    }
    return { records, apiCalls, complete, notes };
  }
}

function listingRow(ctx: FetchContext, date: string, v: { impressions: number; views: number }): ProviderDailyRecord {
  return {
    date,
    account_id: ctx.externalAccountId,
    account_name: null,
    campaign_id: "(listings)",
    campaign_name: "eBay listings",
    currency: null,
    timezone: ctx.companyTimezone,
    metrics: { impressions: v.impressions, clicks: v.views, spend: null, sessions: null, conversions: null, conversion_type: null, leads: null, attributed_revenue: null, billed_revenue: null },
    raw: {},
    role: "dashboard",
  };
}

// --- Marketplace account deletion notifications (required by eBay for a production keyset) ---

/** The verification token typed into eBay's portal: derived from the server key, so nothing is stored. */
export function ebayVerificationToken(serverKey: string): string {
  return createHmac("sha256", serverKey).update("ebay-account-deletion").digest("hex"); // 64 chars
}

/** eBay's endpoint check: SHA-256 of challengeCode + verificationToken + endpoint, hex. */
export function ebayChallengeResponse(challengeCode: string, verificationToken: string, endpoint: string): string {
  return createHash("sha256").update(challengeCode).update(verificationToken).update(endpoint).digest("hex");
}

export const ebayDeletionEndpoint = (appUrl: string) => new URL("/api/ebay/account-deletion", appUrl).toString();
export const ebayCallbackUrl = (appUrl: string) => new URL("/api/oauth/ebay/callback", appUrl).toString();
