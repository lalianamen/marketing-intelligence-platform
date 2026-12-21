import type { FetchLike } from "./google";
import { addDays, zonedTimeToUtc } from "../../lib/dates";
import { type Connector, ConnectorError, connectorErrorFromHttp, type FetchContext, type FetchResult } from "./types";
import { spreadRefund, type StoreLine, storeRecords } from "./store";

// ETSY LIVE connector — the shop owner signs in with Etsy (OAuth 2 + PKCE, the platform's own
// Etsy app from Platform setup: keystring and shared secret).
// Orders: Open API v3 shop receipts (getShopReceipts) with their transactions (SKU, title,
// quantity, price) and refunds. No buyer details are read or stored.
// Etsy access tokens last 1 hour, refresh tokens 90 days: each load refreshes and stores the
// refresh token Etsy hands back, so the connection keeps working while it loads regularly.
// Etsy gives every new app "personal access" (the developer's own shops); other shops need
// Etsy's commercial access review (docs/CONNECTORS.md).
// Status: unit-tested against mocked HTTP; NOT verified live.

export const ETSY_AUTH_URL = "https://www.etsy.com/oauth/connect";
export const ETSY_TOKEN_URL = "https://api.etsy.com/v3/public/oauth/token";
const API = "https://api.etsy.com/v3/application";
export const ETSY_SCOPES = ["transactions_r", "shops_r"];
/** Publishing from the catalog. */
export const ETSY_PUBLISH_SCOPES = ["listings_r", "listings_w"];
/** Asked at "Connect with Etsy": reading orders + publishing products. */
export const ETSY_CONNECT_SCOPES = [...ETSY_SCOPES, ...ETSY_PUBLISH_SCOPES];
const PAGE = 100;
const MAX_PAGES = 200; // 20,000 orders per load

export interface EtsyApp {
  keystring: string;
  secret: string;
}

export function etsyKeyProblem(k: EtsyApp): string | null {
  if (!/^[a-z0-9]{10,64}$/i.test(k.keystring)) return "Paste the Keystring from your Etsy app (Your apps → See API key details).";
  if (!/^[a-z0-9]{6,64}$/i.test(k.secret)) return "Paste the Shared secret from your Etsy app.";
  return null;
}

const apiKey = (app: EtsyApp) => `${app.keystring}:${app.secret}`;

async function tokenCall(f: FetchLike, params: Record<string, string>): Promise<{ access_token?: string; refresh_token?: string }> {
  let res: Response;
  try {
    res = await f(ETSY_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams(params).toString(),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (err) {
    throw new ConnectorError("timeout", `etsy: token request failed (${(err as Error).name})`);
  }
  const text = await res.text();
  if (res.ok) return JSON.parse(text) as { access_token?: string; refresh_token?: string };
  if (/invalid_grant/.test(text)) throw new ConnectorError("auth_expired", "etsy: the sign-in expired or was revoked; connect again");
  if (/invalid_client/.test(text)) throw new ConnectorError("not_configured", "etsy: the platform's Etsy app keys were not accepted (Platform setup → Etsy)");
  throw connectorErrorFromHttp(res.status, text, "etsy");
}

export async function etsyExchangeCode(f: FetchLike, app: EtsyApp, args: { code: string; verifier: string; redirectUri: string }): Promise<{ accessToken: string; refreshToken: string }> {
  const t = await tokenCall(f, { grant_type: "authorization_code", client_id: app.keystring, redirect_uri: args.redirectUri, code: args.code, code_verifier: args.verifier });
  if (!t.access_token || !t.refresh_token) throw new ConnectorError("auth_expired", "etsy: no long-lived sign-in returned");
  return { accessToken: t.access_token, refreshToken: t.refresh_token };
}

export async function etsyRefresh(f: FetchLike, app: EtsyApp, refreshToken: string): Promise<{ accessToken: string; refreshToken: string }> {
  const t = await tokenCall(f, { grant_type: "refresh_token", client_id: app.keystring, refresh_token: refreshToken });
  if (!t.access_token) throw new ConnectorError("auth_expired", "etsy: no access token returned");
  return { accessToken: t.access_token, refreshToken: t.refresh_token || refreshToken };
}

/** Etsy access tokens start with the user's numeric id: "12345678.abc…". */
export function etsyUserId(accessToken: string): string | null {
  const m = /^(\d{1,20})\./.exec(accessToken);
  return m ? m[1]! : null;
}

async function etsyGet(f: FetchLike, app: EtsyApp, url: string, token?: string): Promise<unknown> {
  let res: Response;
  try {
    res = await f(url, { headers: { "x-api-key": apiKey(app), accept: "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, signal: AbortSignal.timeout(60_000) });
  } catch (err) {
    throw new ConnectorError("timeout", `etsy: request failed (${(err as Error).name})`);
  }
  const text = await res.text();
  if (res.ok) return text ? JSON.parse(text) : {};
  throw connectorErrorFromHttp(res.status, text, "etsy");
}

export interface EtsyReview {
  listing_id?: number;
  transaction_id?: number;
  rating?: number;
  review?: string | null;
  create_timestamp?: number;
  created_timestamp?: number;
}

/** The shop's reviews (public: only the app key is needed), newest first. */
export async function etsyShopReviews(f: FetchLike, app: EtsyApp, shopId: string, limit = 100): Promise<EtsyReview[]> {
  const j = (await etsyGet(f, app, `https://api.etsy.com/v3/application/shops/${encodeURIComponent(shopId)}/reviews?limit=${limit}`)) as { results?: EtsyReview[] };
  return j.results ?? [];
}

/** Platform setup check: Etsy answers its ping only for a valid keystring + shared secret. */
export async function checkEtsyApp(f: FetchLike, app: EtsyApp): Promise<{ ok: boolean; message: string }> {
  try {
    await etsyGet(f, app, `${API}/openapi-ping`);
    return { ok: true, message: "Etsy accepted the keystring and shared secret." };
  } catch (e) {
    const err = e as ConnectorError;
    if (err.code === "timeout" || err.code === "unavailable") return { ok: false, message: "Etsy did not answer. Please try again." };
    return { ok: false, message: "Etsy did not accept this keystring and shared secret. Copy them again from Your apps on etsy.com/developers." };
  }
}

/** The signed-in person's shop (one per Etsy account). */
export async function etsyShop(f: FetchLike, app: EtsyApp, accessToken: string): Promise<{ id: string; name: string; currency: string | null } | null> {
  const userId = etsyUserId(accessToken);
  if (!userId) return null;
  try {
    const s = (await etsyGet(f, app, `${API}/users/${userId}/shops`, accessToken)) as { shop_id?: number; shop_name?: string; currency_code?: string; results?: { shop_id?: number; shop_name?: string; currency_code?: string }[] };
    const shop = s.shop_id ? s : s.results?.[0];
    return shop?.shop_id ? { id: String(shop.shop_id), name: shop.shop_name ?? "Etsy shop", currency: shop.currency_code ?? null } : null;
  } catch (e) {
    if ((e as ConnectorError).code === "invalid_request") return null; // 404: no shop
    throw e;
  }
}

interface EtsyMoney {
  amount?: number;
  divisor?: number;
  currency_code?: string;
}
export interface EtsyReceipt {
  receipt_id?: number;
  status?: string;
  created_timestamp?: number;
  create_timestamp?: number;
  transactions?: { transaction_id?: number; listing_id?: number; title?: string; sku?: string; quantity?: number; price?: EtsyMoney }[];
  refunds?: { amount?: EtsyMoney }[];
  is_shipped?: boolean;
  shipments?: { carrier_name?: string; tracking_code?: string }[];
}

const amount = (m?: EtsyMoney) => (m && typeof m.amount === "number" && m.divisor ? m.amount / m.divisor : 0);

/** Receipts → order lines (price is per unit). Refunds are spread over the order's lines. */
export function etsyLines(receipts: EtsyReceipt[]): StoreLine[] {
  const out: StoreLine[] = [];
  for (const r of receipts) {
    const ts = r.created_timestamp ?? r.create_timestamp;
    if (!r.receipt_id || !ts) continue;
    const cancelled = /cancel/i.test(r.status ?? "");
    const lines: StoreLine[] = (r.transactions ?? []).map((t) => {
      const units = Number(t.quantity ?? 0) || 0;
      return {
        orderId: String(r.receipt_id),
        at: ts * 1000,
        sku: (t.sku || (t.listing_id ? String(t.listing_id) : "")).trim(),
        title: (t.title ?? "").trim(),
        units,
        sales: Math.round(amount(t.price) * units * 100) / 100,
        refunds: 0,
        currency: t.price?.currency_code ?? null,
        cancelled,
        status: cancelled ? "cancelled" : r.is_shipped ? "shipped" : (r.status ?? "").toLowerCase() || undefined,
        tracking: (() => { const sh = (r.shipments ?? []).find((x) => x.tracking_code); return sh ? [sh.carrier_name, sh.tracking_code].filter(Boolean).join(" ") : undefined; })(),
      };
    });
    spreadRefund(lines, (r.refunds ?? []).reduce((s, x) => s + Math.abs(amount(x.amount)), 0));
    out.push(...lines);
  }
  return out;
}

export class EtsyConnector implements Connector {
  readonly providerId = "etsy" as const;
  readonly origin = "etsy" as const;
  readonly mode = "live" as const;
  readonly requiredScopes = ETSY_SCOPES;
  readonly finalizationDays = 3;
  readonly lookbackDays = 7;

  constructor(private readonly cfg: { app: EtsyApp; fetch?: FetchLike }) {}

  async fetchDaily(ctx: FetchContext): Promise<FetchResult> {
    if (!ctx.credentials) throw new ConnectorError("auth_expired", "etsy: connection has no stored sign-in");
    if (!/^\d{1,20}$/.test(ctx.externalAccountId)) throw new ConnectorError("invalid_request", "etsy: unexpected shop id");
    const f = this.cfg.fetch ?? fetch;
    const tok = await etsyRefresh(f, this.cfg.app, ctx.credentials.refreshToken);
    if (tok.refreshToken !== ctx.credentials.refreshToken) await ctx.saveCredentials?.(tok.refreshToken);
    let apiCalls = 1;
    const min = Math.floor(zonedTimeToUtc(ctx.window.from, "00:00", ctx.companyTimezone).getTime() / 1000);
    const max = Math.floor(zonedTimeToUtc(addDays(ctx.window.to, 1), "00:00", ctx.companyTimezone).getTime() / 1000) - 1;
    const receipts: EtsyReceipt[] = [];
    let complete = false;
    for (let page = 0; page < MAX_PAGES; page++) {
      const json = (await etsyGet(f, this.cfg.app, `${API}/shops/${ctx.externalAccountId}/receipts?min_created=${min}&max_created=${max}&limit=${PAGE}&offset=${page * PAGE}`, tok.accessToken)) as { count?: number; results?: EtsyReceipt[] };
      apiCalls++;
      const got = json.results ?? [];
      receipts.push(...got);
      if (got.length < PAGE || receipts.length >= (json.count ?? 0)) {
        complete = true;
        break;
      }
    }
    const orderLinesAll = etsyLines(receipts);
    await ctx.orderLines?.(orderLinesAll);
    const { records, notes } = storeRecords(orderLinesAll, ctx, { channel: "Etsy" });
    if (!complete) notes.push(`More than ${MAX_PAGES * PAGE} orders in this period; the rest were not counted.`);
    return { records, apiCalls, complete, notes };
  }
}

/** Etsy sends the shop owner back here; the same address goes into the Etsy app's callback URLs. */
export const etsyRedirectUri = (appUrl: string) => new URL("/api/oauth/etsy/callback", appUrl).toString();
