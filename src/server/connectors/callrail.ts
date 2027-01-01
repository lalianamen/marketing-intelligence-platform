import type { FetchLike } from "./google";
import { type Connector, ConnectorError, connectorErrorFromHttp, type FetchContext, type FetchResult, type ProviderDailyRecord } from "./types";

// CALLRAIL LIVE connector — CallRail API v3 with the account's API key
// (header Authorization: Token token="…"). One connection = one CallRail account, or one
// company inside it ("ACC…" or "ACC…/COM…"). Calls are listed for the load window in the
// company's time zone and counted per day and source. Only counts and durations are kept:
// never the caller's name, phone number, city or recording (server/leadSources.ts reads those for the list of requests).
// Status: unit-tested against mocked HTTP; NOT verified live.

const API = "https://api.callrail.com/v3";
const PER_PAGE = 250;
const MAX_PAGES = 200; // 50,000 calls per load
const ID_RE = /^([A-Za-z0-9]{3,64})(?:\/([A-Za-z0-9]{3,64}))?$/;

export function parseCallRailId(id: string): { account: string; company: string | null } | null {
  const m = ID_RE.exec(id);
  return m ? { account: m[1]!, company: m[2] ?? null } : null;
}

export async function callRailGet(f: FetchLike, key: string, path: string): Promise<unknown> {
  let res: Response;
  try {
    res = await f(`${API}${path}`, { headers: { authorization: `Token token="${key}"` }, signal: AbortSignal.timeout(30_000) });
  } catch (err) {
    throw new ConnectorError("timeout", `callrail: request failed (${(err as Error).name})`);
  }
  const body = await res.text();
  if (res.ok) return body ? JSON.parse(body) : {};
  throw connectorErrorFromHttp(res.status, body, "callrail");
}

/** Accounts and companies the key can read (for connecting). */
export async function listCallRailTargets(f: FetchLike, key: string): Promise<{ id: string; name: string }[]> {
  const accounts = ((await callRailGet(f, key, "/a.json?per_page=100")) as { accounts?: { id?: string | number; name?: string }[] }).accounts ?? [];
  const out: { id: string; name: string }[] = [];
  for (const a of accounts.slice(0, 20)) {
    if (a.id === undefined) continue;
    const acc = String(a.id);
    const companies = ((await callRailGet(f, key, `/a/${encodeURIComponent(acc)}/companies.json?per_page=250&status=active`)) as { companies?: { id?: string; name?: string }[] }).companies ?? [];
    if (companies.length <= 1) out.push({ id: acc, name: companies[0]?.name ?? a.name ?? "CallRail" });
    else for (const c of companies) if (c.id) out.push({ id: `${acc}/${c.id}`, name: `${c.name ?? c.id} (${a.name ?? acc})` });
  }
  return out;
}

interface Call {
  start_time?: string;
  answered?: boolean;
  voicemail?: boolean;
  duration?: number | null;
  direction?: string;
  source?: string | null;
  source_name?: string | null;
  first_call?: boolean;
  /** Where the caller's phone number is registered (CallRail default fields). */
  customer_city?: string | null;
  customer_state?: string | null;
  customer_country?: string | null;
}

/** Day × caller's city × source: calls and missed calls (for the zones map). No number, no name. */
export function countCallsByPlace(calls: Call[], from: string, to: string): { date: string; country: string; region: string; city: string; source: string; calls: number; missed: number }[] {
  const out = new Map<string, { date: string; country: string; region: string; city: string; source: string; calls: number; missed: number }>();
  for (const c of calls) {
    if (c.direction && c.direction !== "inbound") continue;
    const date = (c.start_time ?? "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < from || date > to) continue;
    const city = (c.customer_city ?? "").trim().slice(0, 80);
    const region = (c.customer_state ?? "").trim().slice(0, 40);
    if (!city && !region) continue;
    const cc = (c.customer_country ?? "").trim().toUpperCase();
    const country = !cc || cc === "US" || cc === "USA" ? "United States" : cc === "CA" || cc === "CAN" ? "Canada" : cc.slice(0, 40);
    const source = (c.source || c.source_name || "Unknown").slice(0, 120);
    const key = [date, country, region, city.toLowerCase(), source.toLowerCase()].join("|");
    const d = out.get(key) ?? { date, country, region, city, source, calls: 0, missed: 0 };
    d.calls++;
    if (!c.answered) d.missed++;
    out.set(key, d);
  }
  return [...out.values()];
}

/** Day × source counts. Outbound calls are not leads and are skipped. */
export function countCalls(calls: Call[], from: string, to: string): Map<string, { source: string; calls: number; answered: number; missed: number; voicemails: number; first: number; firstKnown: boolean; seconds: number; date: string }> {
  const out = new Map<string, { source: string; calls: number; answered: number; missed: number; voicemails: number; first: number; firstKnown: boolean; seconds: number; date: string }>();
  for (const c of calls) {
    if (c.direction && c.direction !== "inbound") continue;
    const date = (c.start_time ?? "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < from || date > to) continue;
    const source = (c.source || c.source_name || "Unknown").slice(0, 120);
    const key = `${date}|${source.toLowerCase()}`;
    const d = out.get(key) ?? { source, calls: 0, answered: 0, missed: 0, voicemails: 0, first: 0, firstKnown: false, seconds: 0, date };
    d.calls++;
    if (c.answered) d.answered++;
    else d.missed++;
    if (c.voicemail) d.voicemails++;
    if (typeof c.first_call === "boolean") {
      d.firstKnown = true;
      if (c.first_call) d.first++;
    }
    d.seconds += Number(c.duration ?? 0) || 0;
    out.set(key, d);
  }
  return out;
}

export class CallRailConnector implements Connector {
  readonly providerId = "callrail" as const;
  readonly origin = "callrail" as const;
  readonly mode = "live" as const;
  readonly requiredScopes = [] as const;
  readonly finalizationDays = 1;
  readonly lookbackDays = 2;

  constructor(private readonly cfg: { fetch?: FetchLike } = {}) {}

  async fetchDaily(ctx: FetchContext): Promise<FetchResult> {
    if (!ctx.credentials) throw new ConnectorError("auth_expired", "callrail: connection has no stored API key");
    const id = parseCallRailId(ctx.externalAccountId);
    if (!id) throw new ConnectorError("invalid_request", "callrail: unexpected account id");
    const f = this.cfg.fetch ?? fetch;
    const key = ctx.credentials.refreshToken;
    const base = new URLSearchParams({ start_date: ctx.window.from, end_date: ctx.window.to, time_zone: ctx.companyTimezone, per_page: String(PER_PAGE) });
    if (id.company) base.set("company_id", id.company);
    let withFields = true;
    let apiCalls = 0;
    const calls: Call[] = [];
    let complete = false;
    for (let page = 1; page <= MAX_PAGES; page++) {
      const q = new URLSearchParams(base);
      q.set("page", String(page));
      if (withFields) q.set("fields", "source,source_name,first_call");
      let json: { calls?: Call[]; total_pages?: number };
      try {
        json = (await callRailGet(f, key, `/a/${encodeURIComponent(id.account)}/calls.json?${q.toString()}`)) as typeof json;
      } catch (err) {
        // An account that does not offer one of the extra fields: ask again with the standard ones.
        if (withFields && page === 1 && err instanceof ConnectorError && err.code === "invalid_request") {
          withFields = false;
          page--;
          apiCalls++;
          continue;
        }
        throw err;
      }
      apiCalls++;
      calls.push(...(json.calls ?? []));
      if (!json.total_pages || page >= json.total_pages || !(json.calls ?? []).length) {
        complete = true;
        break;
      }
    }
    const notes: string[] = withFields ? [] : ["CallRail did not return call sources; calls are counted without them."];
    if (!complete) notes.push(`More than ${MAX_PAGES * PER_PAGE} calls in this period; the rest were not counted.`);
    const records: ProviderDailyRecord[] = [];
    for (const d of countCalls(calls, ctx.window.from, ctx.window.to).values()) {
      records.push({
        date: d.date,
        account_id: ctx.externalAccountId,
        account_name: null,
        campaign_id: d.source.toLowerCase(),
        campaign_name: d.source,
        currency: null,
        timezone: ctx.companyTimezone,
        metrics: { impressions: null, clicks: null, spend: null, sessions: null, conversions: null, conversion_type: null, leads: d.calls, attributed_revenue: null, billed_revenue: null },
        raw: {
          date: d.date,
          campaign_id: d.source.toLowerCase(),
          campaign_name: d.source,
          calls: d.calls,
          answered: d.answered,
          missed: d.missed,
          voicemails: d.voicemails,
          first_time_callers: d.firstKnown ? d.first : null,
          talk_seconds: d.seconds,
          average_seconds: d.calls ? Math.round(d.seconds / d.calls) : null,
        },
      });
    }
    // The zones map's own small set: calls by the caller's city. Not counted on the dashboard.
    for (const g of countCallsByPlace(calls, ctx.window.from, ctx.window.to)) {
      records.push({
        date: g.date,
        account_id: ctx.externalAccountId,
        account_name: null,
        campaign_id: g.source.toLowerCase(),
        campaign_name: g.source,
        currency: null,
        timezone: ctx.companyTimezone,
        metrics: { impressions: null, clicks: null, spend: null, sessions: null, conversions: null, conversion_type: null, leads: null, attributed_revenue: null, billed_revenue: null },
        raw: { date: g.date, country: g.country, region: g.region, city: g.city, campaign_name: g.source, calls: g.calls, missed: g.missed },
        role: "table",
        rawSource: "callrail_geo",
        rawKey: `geo\u001f${g.country}\u001f${g.region}\u001f${g.city.toLowerCase()}`,
      });
    }
    return { records, apiCalls, complete, notes };
  }
}
