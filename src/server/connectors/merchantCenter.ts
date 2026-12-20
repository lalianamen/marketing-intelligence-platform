import { type FetchLike, refreshAccessToken } from "./google";
import { type Connector, ConnectorError, connectorErrorFromHttp, type FetchContext, type FetchResult, type ProviderDailyRecord } from "./types";

// GOOGLE MERCHANT CENTER LIVE connector (Google sign-in, scope "content").
// Merchant API Reports (reports:search, product_performance_view): per day and product, how often
// it was shown and clicked on Google, free listings (ORGANIC) and Shopping ads (ADS) separately.
// Dashboard rows carry free listings only (Shopping ads clicks are already in Google Ads).
// Google answers only Cloud projects registered with the Merchant API once
// (developerRegistration:registerGcp, done from Platform setup); otherwise AUTH_GCP_NOT_REGISTERED.
// Status: unit-tested against mocked HTTP; NOT verified live.

export const MERCHANT_SCOPE = "https://www.googleapis.com/auth/content";
const API = "https://merchantapi.googleapis.com";
const MAX_PAGES = 200; // 1,000 rows a page
const NOT_REGISTERED = "merchant center: the platform is not registered with Google's Merchant API yet (Platform setup → Google Merchant Center)";

export const MERCHANT_CHANNEL = { ORGANIC: "Google (free listings)", ADS: "Google Shopping ads" } as const;

export async function merchantCall(f: FetchLike, url: string, token: string, body?: unknown): Promise<unknown> {
  let res: Response;
  try {
    res = await f(url, {
      method: body === undefined ? "GET" : "POST",
      headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    });
  } catch (err) {
    throw new ConnectorError("timeout", `merchant center: request failed (${(err as Error).name})`);
  }
  const text = await res.text();
  if (res.ok) return text ? JSON.parse(text) : {};
  if (/GCP_NOT_REGISTERED|not registered/i.test(text)) throw new ConnectorError("not_configured", NOT_REGISTERED);
  if (/SERVICE_DISABLED|has not been used in project|is disabled/.test(text)) {
    const project = /projects?[ /=]+(\d{6,})/.exec(text)?.[1];
    throw new ConnectorError("not_configured", `merchant center: the Merchant API is not enabled in the app's Google Cloud project${project ? ` (project number ${project})` : ""}`);
  }
  throw connectorErrorFromHttp(res.status, text, "merchant center");
}

interface PerfRow {
  productPerformanceView?: {
    date?: { year?: number; month?: number; day?: number };
    marketingMethod?: string;
    offerId?: string;
    title?: string;
    clicks?: string | number;
    impressions?: string | number;
    conversions?: string | number;
    conversionValue?: { amountMicros?: string | number; currencyCode?: string };
  };
}

export interface MerchantDayProduct {
  date: string;
  method: "ORGANIC" | "ADS";
  offerId: string;
  title: string;
  clicks: number;
  impressions: number;
  conversions: number;
  value: number;
  currency: string | null;
}

const pad = (n: number) => String(n).padStart(2, "0");
const num = (v: unknown) => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

/** Rows of reports:search → one entry per day, kind and product (several currencies are added up). */
export function parseMerchantRows(results: PerfRow[]): MerchantDayProduct[] {
  const out = new Map<string, MerchantDayProduct>();
  for (const r of results) {
    const v = r.productPerformanceView;
    const d = v?.date;
    if (!v || !d?.year || !d.month || !d.day) continue;
    const date = `${d.year}-${pad(d.month)}-${pad(d.day)}`;
    const method = v.marketingMethod === "ADS" ? "ADS" : "ORGANIC";
    const offerId = (v.offerId ?? "").trim();
    const title = (v.title ?? "").trim() || offerId;
    if (!offerId && !title) continue;
    const key = `${date}|${method}|${offerId.toLowerCase()}`;
    const e = out.get(key) ?? { date, method, offerId, title, clicks: 0, impressions: 0, conversions: 0, value: 0, currency: null };
    e.clicks += num(v.clicks);
    e.impressions += num(v.impressions);
    e.conversions += num(v.conversions);
    e.value += num(v.conversionValue?.amountMicros) / 1e6;
    e.currency = e.currency ?? v.conversionValue?.currencyCode ?? null;
    out.set(key, e);
  }
  return [...out.values()];
}

export function merchantQuery(from: string, to: string): string {
  return `SELECT date, marketing_method, offer_id, title, clicks, impressions, conversions, conversion_value FROM product_performance_view WHERE date BETWEEN '${from}' AND '${to}'`;
}

const NO_METRICS = { impressions: null, clicks: null, spend: null, sessions: null, conversions: null, conversion_type: null, leads: null, attributed_revenue: null, billed_revenue: null };
const round2 = (n: number) => Math.round(n * 100) / 100;

export function merchantRecords(rows: MerchantDayProduct[], ctx: Pick<FetchContext, "externalAccountId" | "companyTimezone">): ProviderDailyRecord[] {
  const base = { account_id: ctx.externalAccountId, account_name: null, currency: null, timezone: ctx.companyTimezone };
  const days = new Map<string, { clicks: number; impressions: number }>();
  const records: ProviderDailyRecord[] = [];
  for (const r of rows) {
    if (r.method === "ORGANIC") {
      const d = days.get(r.date) ?? { clicks: 0, impressions: 0 };
      d.clicks += r.clicks;
      d.impressions += r.impressions;
      days.set(r.date, d);
    }
    records.push({
      ...base,
      date: r.date,
      campaign_id: `${r.method.toLowerCase()}:${(r.offerId || r.title).toLowerCase()}`.slice(0, 200),
      campaign_name: r.title,
      metrics: NO_METRICS,
      raw: {
        date: r.date,
        channel: MERCHANT_CHANNEL[r.method],
        sku: r.offerId,
        product: r.title,
        impressions: r.impressions,
        clicks: r.clicks,
        google_conversions: round2(r.conversions),
        google_conversion_value: round2(r.value),
        currency: r.currency,
      },
      role: "table",
    });
  }
  for (const [date, d] of [...days.entries()].sort()) {
    records.push({
      ...base,
      date,
      campaign_id: "(free listings)",
      campaign_name: MERCHANT_CHANNEL.ORGANIC,
      metrics: { ...NO_METRICS, impressions: d.impressions, clicks: d.clicks },
      raw: {},
      role: "dashboard",
    });
  }
  return records;
}

export class MerchantCenterConnector implements Connector {
  readonly providerId = "google_merchant_center" as const;
  readonly origin = "google_merchant_center" as const;
  readonly mode = "live" as const;
  readonly requiredScopes = [MERCHANT_SCOPE] as const;
  readonly finalizationDays = 3;
  readonly lookbackDays = 3;

  constructor(private readonly cfg: { clientId: string; clientSecret: string; fetch?: FetchLike }) {}

  async fetchDaily(ctx: FetchContext): Promise<FetchResult> {
    if (!ctx.credentials) throw new ConnectorError("auth_expired", "merchant center: connection has no stored authorization");
    if (!/^\d{1,20}$/.test(ctx.externalAccountId)) throw new ConnectorError("invalid_request", "merchant center: unexpected account id");
    const f = this.cfg.fetch ?? fetch;
    const token = await refreshAccessToken(this.cfg, ctx.credentials.refreshToken);
    let apiCalls = 1;
    const results: PerfRow[] = [];
    let pageToken = "";
    let complete = false;
    for (let page = 0; page < MAX_PAGES; page++) {
      const json = (await merchantCall(f, `${API}/reports/v1/accounts/${ctx.externalAccountId}/reports:search`, token, {
        query: merchantQuery(ctx.window.from, ctx.window.to),
        pageSize: 1000,
        ...(pageToken ? { pageToken } : {}),
      })) as { results?: PerfRow[]; nextPageToken?: string };
      apiCalls++;
      results.push(...(json.results ?? []));
      if (!json.nextPageToken) {
        complete = true;
        break;
      }
      pageToken = json.nextPageToken;
    }
    const rows = parseMerchantRows(results).filter((r) => r.date >= ctx.window.from && r.date <= ctx.window.to);
    return { records: merchantRecords(rows, ctx), apiCalls, complete, notes: complete ? [] : ["Merchant Center has more rows than one load reads; load a shorter period."] };
  }
}

/** Merchant Center accounts the signed-in Google user can open, for the "choose an account" step. */
export async function listMerchantAccounts(accessToken: string, fetchImpl?: FetchLike): Promise<{ id: string; name: string; group: string | null }[]> {
  const f = fetchImpl ?? fetch;
  const out: { id: string; name: string; group: string | null }[] = [];
  let pageToken = "";
  for (let page = 0; page < 20; page++) {
    const json = (await merchantCall(f, `${API}/accounts/v1/accounts?pageSize=250${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`, accessToken)) as {
      accounts?: { accountId?: string; name?: string; accountName?: string }[];
      nextPageToken?: string;
    };
    for (const a of json.accounts ?? []) {
      const id = a.accountId ?? /^accounts\/(\d+)$/.exec(a.name ?? "")?.[1];
      if (id && /^\d{1,20}$/.test(id)) out.push({ id, name: a.accountName || `Merchant Center ${id}`, group: null });
    }
    if (!json.nextPageToken) break;
    pageToken = json.nextPageToken;
  }
  return out;
}

/** One-time registration of the platform's Cloud project with the Merchant API (Platform setup). */
export async function registerMerchantProject(accessToken: string, accountId: string, fetchImpl?: FetchLike): Promise<{ ok: boolean; message: string }> {
  const f = fetchImpl ?? fetch;
  let res: Response;
  try {
    res = await f(`${API}/accounts/v1/accounts/${accountId}/developerRegistration:registerGcp`, {
      method: "POST",
      headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
      body: "{}",
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    return { ok: false, message: "Google did not answer. Please try again." };
  }
  const text = await res.text();
  if (res.ok) return { ok: true, message: "The platform is registered with Google's Merchant API. Companies can now connect Merchant Center." };
  if (/SERVICE_DISABLED|has not been used in project|is disabled/.test(text)) return { ok: false, message: "Turn on the Merchant API in the platform's Google Cloud project first (step 2), wait a few minutes and press the button again." };
  if (res.status === 403 || /PERMISSION_DENIED/.test(text)) return { ok: false, message: "This Google account is not an administrator of that Merchant Center account. Sign in with the account's administrator." };
  if (res.status === 404 || /NOT_FOUND/.test(text)) return { ok: false, message: "Merchant Center did not find this account ID. Copy it from the top right corner of Merchant Center." };
  if (/verified|website/i.test(text)) return { ok: false, message: "Google needs a Merchant Center account with a verified website for this. Verify the website in Merchant Center (Settings → Business info → Website) and try again." };
  return { ok: false, message: `Google refused the registration (${res.status}). Please try again.` };
}
