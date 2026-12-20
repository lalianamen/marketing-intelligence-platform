import { type FetchLike } from "./google";
import { addDays } from "../../lib/dates";
import { YELP_AD_METRICS, YELP_BUSINESS_METRICS, YELP_REPORT_METRICS } from "../../lib/yelpCatalog";
import { type Connector, ConnectorError, type FetchContext, type FetchResult, type ProviderDailyRecord } from "./types";

// Yelp LIVE connector — Yelp Reporting API v3 (daily reports).
// Auth: the business's Yelp Fusion API key (Bearer), which Yelp must switch on for
// Reporting (a Partner API: Yelp advertisers above a spend level, or partners) — see
// docs/CONNECTORS.md (Yelp). Stored encrypted like an OAuth refresh token.
// One connection = one Yelp business (its encrypted business ID).
// Reports are prepared in the background (usually ~30 minutes): a load asks for the
// report, remembers its ID on the connection and looks again later (report_pending);
// the load that finds it ready writes the data. Limits (Yelp): start up to 730 days
// back, at most 89 days per report, 500 businesses per report. Numbers are final once
// published (business ~1 PM, ads ~10 AM Pacific the next day).
// No scraping and no review texts: only the numbers Yelp's report gives.

const API = "https://api.yelp.com/v3";
const MAX_RANGE_DAYS = 89; // end − start, Yelp's limit
const MAX_LOOKBACK_DAYS = 730;
const RECHECK_SECONDS = 5 * 60;
/** A report that is still not ready after this long is asked for again. */
const GIVE_UP_MS = 6 * 3600_000;

export const YELP_PAGE_CAMPAIGN = "yelp_page";

type YelpErrorBody = { error?: { code?: string; description?: string } };

function parseError(body: string): { code: string; description: string } {
  try {
    const e = (JSON.parse(body) as YelpErrorBody).error ?? {};
    return { code: String(e.code ?? ""), description: String(e.description ?? "").slice(0, 200) };
  } catch {
    return { code: "", description: body.slice(0, 120) };
  }
}

/** Turns a Yelp error answer into a ConnectorError with a plain message. */
export function yelpError(status: number, body: string): ConnectorError {
  const { code, description } = parseError(body);
  if (status === 401 || code === "TOKEN_INVALID" || code === "TOKEN_MISSING")
    return new ConnectorError("auth_expired", "yelp: Yelp did not accept the API key (it is wrong, expired or was replaced)");
  if (code === "UNAUTHORIZED_API_KEY")
    return new ConnectorError("permission_denied", "yelp: this API key is not allowed to use Yelp Reporting yet; ask your Yelp representative to switch it on for your Client ID");
  if (code === "PARTNER_ENDPOINT_DISABLED")
    return new ConnectorError("permission_denied", "yelp: Yelp has not switched on Reporting for this API key; send your Client ID to your Yelp representative");
  if (status === 403 || code === "AUTHORIZATION_ERROR") return new ConnectorError("permission_denied", `yelp: no access to this business's reports (${code || status})`);
  if (status === 429) return new ConnectorError("rate_limited", "yelp: Yelp's request limit was reached; trying again later");
  if (status >= 500) return new ConnectorError("unavailable", `yelp: Yelp is temporarily unavailable (${status})`);
  return new ConnectorError("invalid_request", `yelp: request rejected (${status}${code ? ` ${code}` : ""}${description ? `: ${description}` : ""})`);
}

async function call(f: FetchLike, key: string, method: "GET" | "POST", path: string, body?: unknown): Promise<{ status: number; text: string }> {
  let res: Response;
  try {
    res = await f(`${API}${path}`, {
      method,
      headers: { authorization: `Bearer ${key}`, accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(60_000),
    });
  } catch (err) {
    throw new ConnectorError("timeout", `yelp: ${(err as Error).name}`);
  }
  return { status: res.status, text: await res.text() };
}

function json(text: string, status: number): Record<string, unknown> {
  try {
    return text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    throw new ConnectorError("invalid_request", `yelp: unexpected answer (${status}, not JSON)`);
  }
}

/** Asks Yelp for a daily report; returns its ID. */
export async function requestYelpReport(f: FetchLike, key: string, businessId: string, from: string, to: string, metrics: string[] = YELP_REPORT_METRICS): Promise<string> {
  const r = await call(f, key, "POST", "/reporting/businesses/daily", { start: from, end: to, ids: [businessId], metrics });
  if (r.status >= 300) throw yelpError(r.status, r.text);
  const id = json(r.text, r.status).id;
  if (typeof id !== "string" || !id) throw new ConnectorError("invalid_request", "yelp: report request answered without a report ID");
  return id;
}

export type YelpReport = { ready: false; failed: boolean } | { ready: true; data: Record<string, unknown> };

/** Looks at a report: ready (with data), still being prepared, or failed. */
export async function getYelpReport(f: FetchLike, key: string, reportId: string): Promise<YelpReport> {
  const r = await call(f, key, "GET", `/reporting/businesses/daily/${encodeURIComponent(reportId)}`);
  if (r.status === 202) return { ready: false, failed: parseError(r.text).code === "JOB_FAILED" };
  if (r.status === 400 && parseError(r.text).code === "INVALID_REPORT_ID") return { ready: false, failed: true };
  if (r.status >= 300) throw yelpError(r.status, r.text);
  return { ready: true, data: json(r.text, r.status) };
}

export interface YelpBusiness {
  id: string;
  name: string;
  city: string | null;
}

/**
 * The business behind a Yelp page link, an alias or an ID (Yelp Places "business details").
 * Returns null when the key may not use that endpoint (Reporting-only keys).
 */
export async function lookupYelpBusiness(f: FetchLike, key: string, idOrAlias: string): Promise<YelpBusiness | null> {
  const r = await call(f, key, "GET", `/businesses/${encodeURIComponent(idOrAlias)}`);
  if (r.status === 404) throw new ConnectorError("invalid_request", "yelp: no Yelp business with this link or ID");
  if (r.status === 401 && parseError(r.text).code !== "UNAUTHORIZED_API_KEY") throw yelpError(r.status, r.text);
  if (r.status >= 300) return null;
  const b = json(r.text, r.status);
  if (typeof b.id !== "string") return null;
  const loc = b.location as { city?: string } | undefined;
  return { id: b.id, name: String(b.name ?? "Yelp").slice(0, 150), city: loc?.city ? String(loc.city).slice(0, 60) : null };
}

/** Yelp page link (yelp.com/biz/…, biz.yelp.com/…) or a bare alias / ID → the alias or ID. */
export function yelpIdFromInput(input: string): string | null {
  const s = input.trim();
  if (!s) return null;
  if (/^[A-Za-z0-9_-]{8,120}$/.test(s)) return s;
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    return null;
  }
  if (!/(^|\.)yelp\.[a-z.]+$/i.test(u.hostname)) return null;
  const q = u.searchParams.get("biz_id") ?? u.searchParams.get("business_id");
  if (q && /^[A-Za-z0-9_-]{8,120}$/.test(q)) return q;
  const parts = u.pathname.split("/").filter(Boolean).map((p) => decodeURIComponent(p));
  const biz = parts.indexOf("biz");
  if (biz >= 0 && parts[biz + 1]) return parts[biz + 1]!.replace(/[^A-Za-z0-9_\-\u00C0-\uFFFF]/g, "").slice(0, 120) || null;
  // biz.yelp.com pages carry the encrypted business ID as a path piece (22 characters).
  return parts.find((p) => /^[A-Za-z0-9_-]{22}$/.test(p)) ?? null;
}

/** Splits a window into pieces Yelp accepts (≤ 89 days each, not older than 730 days). */
export function yelpChunks(window: { from: string; to: string }, today: string): { from: string; to: string }[] {
  const oldest = addDays(today, -MAX_LOOKBACK_DAYS + 1);
  let from = window.from < oldest ? oldest : window.from;
  const out: { from: string; to: string }[] = [];
  while (from <= window.to) {
    const end = addDays(from, MAX_RANGE_DAYS - 1);
    const to = end < window.to ? end : window.to;
    out.push({ from, to });
    from = addDays(to, 1);
  }
  return out;
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "object") {
    const o = v as { cost?: unknown; value?: unknown; amount?: unknown };
    return num(o.cost ?? o.value ?? o.amount);
  }
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const moneyOf = (v: unknown): { amount: number | null; currency: string | null } => {
  if (v && typeof v === "object") {
    const o = v as { cost?: unknown; currency?: unknown };
    const c = num(o.cost);
    return { amount: c === null ? null : c / 100, currency: typeof o.currency === "string" ? o.currency.toUpperCase().slice(0, 3) : null };
  }
  const c = num(v);
  return { amount: c === null ? null : c / 100, currency: null };
};

const EMPTY = { impressions: null, clicks: null, spend: null, sessions: null, conversions: null, conversion_type: null, leads: null, attributed_revenue: null, billed_revenue: null };
const AD_NAMES = YELP_AD_METRICS.map((m) => m.name);
const PAGE_NAMES = YELP_BUSINESS_METRICS.map((m) => m.name);
const SUMMABLE_AD = AD_NAMES.filter((n) => !["ad_click_through_rate", "average_cost_per_click", "ad_driven_biz_page_views_percentage"].includes(n));

/**
 * Report data → table + dashboard rows. Per day: a "Yelp page" row (page numbers and the
 * day's ad totals; its leads feed the dashboard) and one row per ad campaign (spend,
 * impressions, clicks feed the dashboard). Nothing is counted twice.
 */
export function yelpRecords(data: Record<string, unknown>, ctx: { businessId: string; businessName: string | null; timezone: string }): ProviderDailyRecord[] {
  const out: ProviderDailyRecord[] = [];
  const list = Array.isArray(data.data) ? (data.data as Record<string, unknown>[]) : [];
  for (const biz of list) {
    if (biz.business_id && String(biz.business_id) !== ctx.businessId) continue;
    for (const day of (Array.isArray(biz.metrics) ? biz.metrics : []) as Record<string, unknown>[]) {
      const date = String(day.date ?? "");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
      const programs = (Array.isArray(day.programs) ? day.programs : []) as Record<string, unknown>[];
      // Some accounts may get ad numbers at the day level instead of per program.
      if (!programs.length && AD_NAMES.some((n) => n in day)) programs.push({ ...day, campaign_id: day.campaign_id ?? "yelp_ads", campaign_name: day.campaign_name ?? "Yelp Ads" });
      const totals: Record<string, number> = {};
      let currency: string | null = null;
      for (const p of programs) {
        const money = moneyOf(p.ad_cost);
        currency = money.currency ?? currency;
        const raw: Record<string, string | number | null> = {
          date,
          campaign_id: String(p.campaign_id ?? p.program_id ?? p.program_type ?? "yelp_ads"),
          campaign_name: String(p.campaign_name ?? p.program_type ?? "Yelp Ads").slice(0, 200),
          program_type: p.program_type ? String(p.program_type) : null,
          currency: money.currency,
        };
        for (const n of AD_NAMES) {
          const v = n === "ad_cost" ? money.amount : n === "average_cost_per_click" ? moneyOf(p[n]).amount : num(p[n]);
          if (v === null) continue;
          raw[n] = v;
          if (SUMMABLE_AD.includes(n)) totals[n] = (totals[n] ?? 0) + v;
        }
        out.push({
          date,
          account_id: ctx.businessId,
          account_name: ctx.businessName,
          campaign_id: String(raw.campaign_id),
          campaign_name: String(raw.campaign_name),
          currency: money.currency,
          timezone: ctx.timezone,
          metrics: { ...EMPTY, spend: money.amount ?? 0, impressions: num(p.billed_impressions) ?? 0, clicks: num(p.billed_clicks) ?? 0 },
          raw,
          rawKey: String(raw.campaign_id),
        });
      }
      const page: Record<string, string | number | null> = { date, campaign_id: YELP_PAGE_CAMPAIGN, campaign_name: "Yelp page", program_type: null, currency };
      for (const n of PAGE_NAMES) {
        const v = n === "total_revenue_from_tasks_completed" && day[n] && typeof day[n] === "object" ? moneyOf(day[n]).amount : num(day[n] ?? (n === "num_total_page_views" ? day.num_page_views : undefined));
        if (v !== null) page[n] = v;
      }
      for (const [k, v] of Object.entries(totals)) page[k] = Math.round(v * 100) / 100;
      out.push({
        date,
        account_id: ctx.businessId,
        account_name: ctx.businessName,
        campaign_id: YELP_PAGE_CAMPAIGN,
        campaign_name: "Yelp page",
        currency,
        timezone: ctx.timezone,
        metrics: { ...EMPTY, leads: num(day.total_leads) },
        raw: page,
        rawKey: YELP_PAGE_CAMPAIGN,
      });
    }
  }
  return out;
}

type Pending = Record<string, { id: string; at: string }>;

export class YelpConnector implements Connector {
  readonly providerId = "yelp_ads" as const;
  readonly origin = "yelp_ads" as const;
  readonly mode = "live" as const;
  readonly requiredScopes = [] as const;
  /** Yelp's numbers are final once published (the next day). */
  readonly finalizationDays = 2;
  readonly lookbackDays = 2;

  constructor(private readonly cfg: { fetch?: FetchLike } = {}) {}

  async fetchDaily(ctx: FetchContext): Promise<FetchResult> {
    if (!ctx.credentials) throw new ConnectorError("auth_expired", "yelp: connection has no stored API key");
    const businessId = ctx.externalAccountId;
    if (!/^[A-Za-z0-9_-]{8,120}$/.test(businessId)) throw new ConnectorError("invalid_request", "yelp: unexpected Yelp business ID");
    const f = this.cfg.fetch ?? fetch;
    const key = ctx.credentials.refreshToken;
    const state = (await ctx.state?.get()) ?? {};
    const pending: Pending = { ...((state.yelp_reports as Pending | undefined) ?? {}) };
    const today = ctx.now.toISOString().slice(0, 10);
    const chunks = yelpChunks(ctx.window, today);
    let apiCalls = 0;
    const ready: Record<string, unknown>[] = [];
    let waiting = 0;
    for (const c of chunks) {
      const k = `${businessId}|${c.from}|${c.to}`;
      const p = pending[k];
      if (p && ctx.now.getTime() - Date.parse(p.at) < GIVE_UP_MS) {
        const r = await getYelpReport(f, key, p.id);
        apiCalls++;
        if (r.ready) {
          // Kept in memory until every piece of the window is ready (a ready report can be read again).
          ready.push(r.data);
          continue;
        }
        if (!r.failed) {
          waiting++;
          continue;
        }
      }
      pending[k] = { id: await requestYelpReport(f, key, businessId, c.from, c.to), at: ctx.now.toISOString() };
      apiCalls++;
      waiting++;
    }
    // Forget reports of other windows that are long gone.
    for (const [k, p] of Object.entries(pending)) if (ctx.now.getTime() - Date.parse(p.at) > 2 * GIVE_UP_MS) delete pending[k];
    if (!waiting) for (const c of chunks) delete pending[`${businessId}|${c.from}|${c.to}`];
    await ctx.state?.set({ ...state, yelp_reports: pending });
    if (waiting) {
      throw new ConnectorError("report_pending", `yelp: Yelp is preparing the report (${waiting} of ${chunks.length}); looking again in a few minutes`, RECHECK_SECONDS);
    }

    const notes: string[] = [];
    const records: ProviderDailyRecord[] = [];
    for (const data of ready) {
      const errs = data.errors as { inactive_ids?: string[]; invalid_ids?: string[]; unauthorized_ids?: string[] } | undefined;
      if (errs?.unauthorized_ids?.includes(businessId)) throw new ConnectorError("permission_denied", "yelp: this API key may not read this business's reports");
      if (errs?.invalid_ids?.includes(businessId)) throw new ConnectorError("invalid_request", "yelp: Yelp does not know this business ID");
      if (errs?.inactive_ids?.includes(businessId)) notes.push("Yelp marks this business as inactive (closed or removed).");
      records.push(...yelpRecords(data, { businessId, businessName: null, timezone: "America/Los_Angeles" }));
    }
    if (chunks.length && chunks[0]!.from > ctx.window.from) notes.push(`Yelp keeps daily numbers for 730 days; days before ${chunks[0]!.from} are not available.`);
    return { records, apiCalls, complete: true, notes };
  }
}
