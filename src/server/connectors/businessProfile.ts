import { GBP_COLUMN, GBP_DAILY_METRICS, type GbpDailyMetric } from "../../lib/gbpCatalog";
import { type FetchLike, refreshAccessToken } from "./google";
import { type Connector, ConnectorError, connectorErrorFromHttp, type FetchContext, type FetchResult, type ProviderDailyRecord } from "./types";

// GOOGLE BUSINESS PROFILE LIVE connector (Google sign-in, scope business.manage).
// - Daily numbers: Business Profile Performance API, fetchMultiDailyMetricsTimeSeries
//   (views on Maps / Search by device, calls, website clicks, directions, messages, bookings).
// - Reviews: Business Profile reviews list (v4). Only each review's star rating and date are
//   read, never the reviewer's name or the text. A failure here keeps the daily numbers (note).
// One connection = one location ("accounts/{a}/locations/{l}"; the account part is needed for
// reviews). Google only answers apps it has approved for the Business Profile APIs: until then
// the API calls fail with "not enabled" / quota 0 (see docs/CONNECTORS.md, Google Business Profile).
// Status: unit-tested against mocked HTTP; NOT verified live.

export const GBP_SCOPE = "https://www.googleapis.com/auth/business.manage";
const PERF = "https://businessprofileperformance.googleapis.com/v1";
const ACCOUNTS = "https://mybusinessaccountmanagement.googleapis.com/v1/accounts";
const INFO = "https://mybusinessbusinessinformation.googleapis.com/v1";
const REVIEWS = "https://mybusiness.googleapis.com/v4";
const MAX_REVIEW_PAGES = 20;
const LOCATION_RE = /^accounts\/(\d{1,30})\/locations\/(\d{1,30})$/;

export function parseGbpLocation(id: string): { account: string; location: string } | null {
  const m = LOCATION_RE.exec(id);
  return m ? { account: m[1]!, location: m[2]! } : null;
}

/** GET with plain errors; "API not enabled / not approved" becomes not_configured. */
export async function gbpGet(f: FetchLike, url: string, token: string): Promise<unknown> {
  let res: Response;
  try {
    res = await f(url, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30_000) });
  } catch (err) {
    throw new ConnectorError("timeout", `business profile: request failed (${(err as Error).name})`);
  }
  const body = await res.text();
  if (res.ok) return body ? JSON.parse(body) : {};
  if (/SERVICE_DISABLED|has not been used in project|is disabled|RATE_LIMIT_EXCEEDED.*quota.*\b0\b|Quota exceeded.*limit '0'/is.test(body)) {
    throw new ConnectorError("not_configured", "business profile: Google has not approved or enabled the Business Profile APIs for this app yet");
  }
  throw connectorErrorFromHttp(res.status, body, "business profile");
}

function rangeParams(from: string, to: string): string {
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  return `dailyRange.startDate.year=${fy}&dailyRange.startDate.month=${fm}&dailyRange.startDate.day=${fd}&dailyRange.endDate.year=${ty}&dailyRange.endDate.month=${tm}&dailyRange.endDate.day=${td}`;
}

interface PerfResponse {
  multiDailyMetricTimeSeries?: {
    dailyMetricTimeSeries?: { dailyMetric?: string; timeSeries?: { datedValues?: { date?: { year?: number; month?: number; day?: number }; value?: string }[] } }[];
  }[];
}

interface ReviewsResponse {
  reviews?: { starRating?: string; createTime?: string }[];
  averageRating?: number;
  totalReviewCount?: number;
  nextPageToken?: string;
}

const STARS: Record<string, number> = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };
const pad = (n: number) => String(n).padStart(2, "0");

/** Daily numbers per date from the performance response (a missing value means zero). */
export function dailyValues(json: PerfResponse): Map<string, Record<string, number>> {
  const out = new Map<string, Record<string, number>>();
  for (const multi of json.multiDailyMetricTimeSeries ?? []) {
    for (const s of multi.dailyMetricTimeSeries ?? []) {
      const col = GBP_COLUMN[s.dailyMetric as GbpDailyMetric];
      if (!col) continue;
      for (const v of s.timeSeries?.datedValues ?? []) {
        const d = v.date;
        if (!d?.year || !d.month || !d.day) continue;
        const date = `${d.year}-${pad(d.month)}-${pad(d.day)}`;
        const row = out.get(date) ?? {};
        row[col] = (row[col] ?? 0) + Number(v.value ?? 0);
        out.set(date, row);
      }
    }
  }
  return out;
}

/** New reviews per day (by the day they were written, in the given time zone) and their stars. */
export function reviewsPerDay(reviews: ReviewsResponse["reviews"], timezone: string, from: string, to: string): Map<string, { count: number; stars: number }> {
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" });
  const out = new Map<string, { count: number; stars: number }>();
  for (const r of reviews ?? []) {
    if (!r.createTime) continue;
    const t = new Date(r.createTime);
    if (Number.isNaN(t.getTime())) continue;
    const date = fmt.format(t);
    if (date < from || date > to) continue;
    const d = out.get(date) ?? { count: 0, stars: 0 };
    d.count++;
    d.stars += STARS[r.starRating ?? ""] ?? 0;
    out.set(date, d);
  }
  return out;
}

export class BusinessProfileConnector implements Connector {
  readonly providerId = "google_business_profile" as const;
  readonly origin = "google_business_profile" as const;
  readonly mode = "live" as const;
  readonly requiredScopes = [GBP_SCOPE] as const;
  // Google fills the daily numbers in over a few days.
  readonly finalizationDays = 7;
  readonly lookbackDays = 7;

  constructor(private readonly cfg: { clientId: string; clientSecret: string; fetch?: FetchLike }) {}

  async fetchDaily(ctx: FetchContext): Promise<FetchResult> {
    if (!ctx.credentials) throw new ConnectorError("auth_expired", "business profile: connection has no stored authorization");
    const loc = parseGbpLocation(ctx.externalAccountId);
    if (!loc) throw new ConnectorError("invalid_request", "business profile: unexpected location id");
    const f = this.cfg.fetch ?? fetch;
    const token = await refreshAccessToken(this.cfg, ctx.credentials.refreshToken);
    let apiCalls = 1;
    const notes: string[] = [];

    const metrics = GBP_DAILY_METRICS.map((m) => `dailyMetrics=${m}`).join("&");
    const perf = (await gbpGet(f, `${PERF}/locations/${loc.location}:fetchMultiDailyMetricsTimeSeries?${metrics}&${rangeParams(ctx.window.from, ctx.window.to)}`, token)) as PerfResponse;
    apiCalls++;
    const days = dailyValues(perf);

    // Reviews, newest first, until older than the window (only stars and dates are used).
    let reviews = new Map<string, { count: number; stars: number }>();
    let summary: { rating: number | null; total: number | null } = { rating: null, total: null };
    try {
      const list: NonNullable<ReviewsResponse["reviews"]> = [];
      let pageToken = "";
      for (let page = 0; page < MAX_REVIEW_PAGES; page++) {
        const url = `${REVIEWS}/accounts/${loc.account}/locations/${loc.location}/reviews?pageSize=50&orderBy=${encodeURIComponent("updateTime desc")}${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`;
        const json = (await gbpGet(f, url, token)) as ReviewsResponse;
        apiCalls++;
        if (page === 0) summary = { rating: json.averageRating ?? null, total: json.totalReviewCount ?? null };
        const got = json.reviews ?? [];
        list.push(...got.map((r) => ({ starRating: r.starRating, createTime: r.createTime })));
        const oldest = got[got.length - 1]?.createTime ?? "";
        if (!json.nextPageToken || !got.length || oldest.slice(0, 10) < ctx.window.from) break;
        pageToken = json.nextPageToken;
      }
      reviews = reviewsPerDay(list, ctx.companyTimezone, ctx.window.from, ctx.window.to);
    } catch (err) {
      if (err instanceof ConnectorError && err.code === "auth_expired") throw err;
      notes.push(`Reviews did not load: ${(err as Error).message}`);
    }

    const records: ProviderDailyRecord[] = [];
    const dates = [...new Set([...days.keys(), ...reviews.keys()])].filter((d) => d >= ctx.window.from && d <= ctx.window.to).sort();
    const last = dates[dates.length - 1];
    for (const date of dates) {
      const v = days.get(date) ?? {};
      const n = (c: string) => v[c] ?? 0;
      const views = n("views_maps_phone") + n("views_maps_computer") + n("views_search_phone") + n("views_search_computer");
      const r = reviews.get(date);
      const raw: Record<string, string | number | null> = {
        date,
        campaign_id: loc.location,
        campaign_name: "Google Business Profile",
        views,
        ...Object.fromEntries(Object.values(GBP_COLUMN).map((c) => [c, n(c)])),
        new_reviews: r?.count ?? 0,
        new_review_stars: r?.count ? Math.round((r.stars / r.count) * 100) / 100 : null,
        rating: date === last ? summary.rating : null,
        total_reviews: date === last ? summary.total : null,
      };
      records.push({
        date,
        account_id: ctx.externalAccountId,
        account_name: null,
        campaign_id: loc.location,
        campaign_name: "Google Business Profile",
        currency: null,
        timezone: ctx.companyTimezone,
        metrics: {
          impressions: views,
          clicks: n("website_clicks"),
          spend: null,
          sessions: null,
          conversions: null,
          conversion_type: null,
          // A lead here = someone reached out: a call, a message or a booking.
          leads: n("calls") + n("message_clicks") + n("bookings"),
          attributed_revenue: null,
          billed_revenue: null,
        },
        raw,
      });
    }
    return { records, apiCalls, complete: true, notes };
  }
}

/** Locations the signed-in Google user manages, for the "choose an account" step. */
export async function listBusinessLocations(accessToken: string, fetchImpl?: FetchLike): Promise<{ id: string; name: string; group: string | null }[]> {
  const f = fetchImpl ?? fetch;
  const out: { id: string; name: string; group: string | null }[] = [];
  const accounts = ((await gbpGet(f, `${ACCOUNTS}?pageSize=20`, accessToken)) as { accounts?: { name?: string; accountName?: string }[] }).accounts ?? [];
  for (const a of accounts.slice(0, 20)) {
    if (!a.name || !/^accounts\/\d+$/.test(a.name)) continue;
    let pageToken = "";
    for (let page = 0; page < 10; page++) {
      const url = `${INFO}/${a.name}/locations?readMask=name,title,storefrontAddress&pageSize=100${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`;
      const json = (await gbpGet(f, url, accessToken)) as { locations?: { name?: string; title?: string; storefrontAddress?: { locality?: string } }[]; nextPageToken?: string };
      for (const l of json.locations ?? []) {
        const id = /^locations\/(\d+)$/.exec(l.name ?? "")?.[1];
        if (!id) continue;
        const city = l.storefrontAddress?.locality;
        out.push({ id: `${a.name}/locations/${id}`, name: `${l.title ?? "Location"}${city ? ` (${city})` : ""}`, group: a.accountName ?? null });
      }
      if (!json.nextPageToken) break;
      pageToken = json.nextPageToken;
    }
  }
  return out;
}
