import { addDays, enumerateDates, localDate, zonedTimeToUtc } from "../../lib/dates";
import { IG_METRICS, PAGE_METRICS } from "../../lib/metaOrganicCatalog";
import type { FetchLike } from "./google";
import { metaGet, type MetaAppConfig, metaUrl } from "./meta";
import { type Connector, ConnectorError, type FetchContext, type FetchResult, type ProviderDailyRecord } from "./types";

// Facebook Page and Instagram LIVE connectors (organic numbers, read only).
// Same sign-in as Meta Ads ("Connect with Facebook"); the stored secret is the Page's own access
// token, which also reads the Instagram account linked to that Page.
// - Page: GET /{page}/insights, period=day, at most 90 days per request.
// - Instagram: GET /{ig}/insights, period=day, metric_type=total_value: a total for the asked
//   window, so each day is its own request. New / lost followers need a separate breakdown request.
// Meta counts these days in Pacific Time. Meta retires metrics often and one unknown name fails the
// whole request: then each metric is asked by itself, the refused ones stay empty and a note says so.
// Status: unit-tested against mocked HTTP; NOT verified live.

export const META_DAY_TZ = "America/Los_Angeles";
const PAGE_CHUNK_DAYS = 88;
const PARALLEL_DAYS = 4;

type Json = Record<string, unknown>;
type Row = Record<string, number | null>;

const unix = (date: string) => Math.floor(zonedTimeToUtc(date, "00:00", META_DAY_TZ).getTime() / 1000);

/** A number, or the sum of an object like {like: 3, love: 1}; anything else is "no data". */
function num(v: unknown): number | null {
  if (typeof v === "number") return v;
  if (v && typeof v === "object") return Object.values(v).reduce<number>((s, x) => s + (Number(x) || 0), 0);
  return null;
}

/**
 * Asks for all metrics at once; when Meta refuses the request itself, asks one by one and
 * remembers in `refused` which names it no longer accepts.
 */
async function askMetrics(names: string[], refused: Set<string>, ask: (list: string[]) => Promise<Json[]>): Promise<Json[]> {
  const list = names.filter((n) => !refused.has(n));
  if (!list.length) return [];
  try {
    return await ask(list);
  } catch (err) {
    if (!(err instanceof ConnectorError) || err.code !== "invalid_request") throw err;
    const out: Json[] = [];
    const failed: string[] = [];
    for (const n of list) {
      try {
        out.push(...(await ask([n])));
      } catch (e) {
        if (!(e instanceof ConnectorError) || e.code !== "invalid_request") throw e;
        failed.push(n);
      }
    }
    // Nothing worked: the problem is the request, not one retired metric.
    if (failed.length === list.length) throw err;
    failed.forEach((n) => refused.add(n));
    return out;
  }
}

abstract class MetaOrganicConnector {
  readonly mode = "live" as const;
  readonly finalizationDays = 3;
  readonly lookbackDays = 3;

  constructor(protected readonly cfg: MetaAppConfig & { fetch?: FetchLike }) {}

  protected open(ctx: FetchContext) {
    if (!ctx.credentials) throw new ConnectorError("auth_expired", "meta: connection has no stored sign-in");
    if (!/^\d{1,30}$/.test(ctx.externalAccountId)) throw new ConnectorError("invalid_request", "meta: unexpected account id");
    const f = this.cfg.fetch ?? fetch;
    const token = ctx.credentials.refreshToken;
    const calls = { n: 0 };
    const get = (path: string, params: Record<string, string>) => {
      calls.n++;
      return metaGet(f, metaUrl(this.cfg, path, token, params));
    };
    return { id: ctx.externalAccountId, get, calls };
  }

  protected record(id: string, name: string, date: string, row: Row): ProviderDailyRecord {
    return {
      date,
      account_id: id,
      account_name: name,
      campaign_id: id,
      campaign_name: name,
      currency: null,
      timezone: META_DAY_TZ,
      metrics: {
        impressions: row.views ?? null,
        clicks: row.contact_clicks ?? null,
        spend: null,
        sessions: null,
        conversions: null,
        conversion_type: null,
        leads: null,
        attributed_revenue: null,
        billed_revenue: null,
      },
      raw: { date, campaign_id: id, campaign_name: name, ...row },
    };
  }
}

const refusedNote = (refused: Set<string>) => (refused.size ? [`Meta no longer gives these numbers: ${[...refused].join(", ")}.`] : []);

export class FacebookPageConnector extends MetaOrganicConnector implements Connector {
  readonly providerId = "facebook_page" as const;
  readonly origin = "facebook_page" as const;
  readonly requiredScopes = ["read_insights", "pages_read_engagement"] as const;

  async fetchDaily(ctx: FetchContext): Promise<FetchResult> {
    const { id, get, calls } = this.open(ctx);
    const info = await get(`/${id}`, { fields: "name" });
    const name = typeof info.name === "string" ? info.name : `Page ${id}`;
    const refused = new Set<string>();
    const days = new Map<string, Row>();
    const columnOf = new Map(Object.entries(PAGE_METRICS).map(([col, m]) => [m, col]));
    for (let from = ctx.window.from; from <= ctx.window.to; from = addDays(from, PAGE_CHUNK_DAYS)) {
      const last = addDays(from, PAGE_CHUNK_DAYS - 1);
      const to = last < ctx.window.to ? last : ctx.window.to;
      const data = await askMetrics(Object.values(PAGE_METRICS), refused, async (list) => {
        const json = await get(`/${id}/insights`, { metric: list.join(","), period: "day", since: String(unix(from)), until: String(unix(addDays(to, 1))) });
        return (json.data as Json[] | undefined) ?? [];
      });
      for (const m of data) {
        const col = columnOf.get(String(m.name));
        if (!col || (m.period !== undefined && m.period !== "day")) continue;
        for (const v of (m.values as { value?: unknown; end_time?: string }[] | undefined) ?? []) {
          // end_time is the midnight that closes the day: half a day earlier is the day itself.
          const end = Date.parse(String(v.end_time ?? "").replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
          if (Number.isNaN(end)) continue;
          const date = localDate(new Date(end - 12 * 3_600_000), META_DAY_TZ);
          if (date < from || date > to) continue;
          days.set(date, { ...days.get(date), [col]: num(v.value) });
        }
      }
    }
    const empty: Row = Object.fromEntries(Object.keys(PAGE_METRICS).map((c) => [c, null]));
    const records = [...days.keys()].sort().map((d) => this.record(id, name, d, { ...empty, ...days.get(d) }));
    return { records, apiCalls: calls.n, complete: true, notes: refusedNote(refused) };
  }
}

export class InstagramConnector extends MetaOrganicConnector implements Connector {
  readonly providerId = "instagram" as const;
  readonly origin = "instagram" as const;
  readonly requiredScopes = ["instagram_basic", "instagram_manage_insights", "pages_read_engagement"] as const;

  async fetchDaily(ctx: FetchContext): Promise<FetchResult> {
    const { id, get, calls } = this.open(ctx);
    const info = await get(`/${id}`, { fields: "username,name,followers_count" });
    const name = typeof info.username === "string" ? `@${info.username}` : `Instagram ${id}`;
    const followers = typeof info.followers_count === "number" ? info.followers_count : null;
    // Meta gives new / lost followers only from 100 followers up.
    const askFollows = followers === null || followers >= 100;
    const refused = new Set<string>();
    const columnOf = new Map(Object.entries(IG_METRICS).map(([col, m]) => [m, col]));

    const dates = enumerateDates(ctx.window.from, ctx.window.to);
    const lastDate = dates[dates.length - 1];
    // The follower count is "now": only a load that reaches yesterday or today may keep it.
    const isRecent = Boolean(lastDate && lastDate >= addDays(localDate(ctx.now, META_DAY_TZ), -1));

    const loadDay = async (date: string): Promise<ProviderDailyRecord | null> => {
      const range = { period: "day", metric_type: "total_value", since: String(unix(date)), until: String(unix(addDays(date, 1)) - 1) };
      const row: Row = { ...Object.fromEntries(Object.keys(IG_METRICS).map((c) => [c, null])), new_followers: null, lost_followers: null, followers: null };
      let any = false;
      const data = await askMetrics(Object.values(IG_METRICS), refused, async (list) => {
        const json = await get(`/${id}/insights`, { ...range, metric: list.join(",") });
        return (json.data as Json[] | undefined) ?? [];
      });
      for (const m of data) {
        const col = columnOf.get(String(m.name));
        const value = num((m.total_value as { value?: unknown } | undefined)?.value);
        if (!col || value === null) continue;
        row[col] = value;
        any = true;
      }
      if (askFollows) {
        const got = await askMetrics(["follows_and_unfollows"], refused, async (list) => {
          const json = await get(`/${id}/insights`, { ...range, metric: list.join(","), breakdown: "follow_type" });
          return (json.data as Json[] | undefined) ?? [];
        }).catch((err) => {
          // Only this extra number is lost; the day itself stays.
          if (!(err instanceof ConnectorError) || err.code !== "invalid_request") throw err;
          refused.add("follows_and_unfollows");
          return [] as Json[];
        });
        const breakdowns = (got[0]?.total_value as { breakdowns?: { results?: { dimension_values?: string[]; value?: number }[] }[] } | undefined)?.breakdowns;
        for (const r of breakdowns?.[0]?.results ?? []) {
          if (r.dimension_values?.includes("FOLLOWER")) row.new_followers = Number(r.value) || 0;
          if (r.dimension_values?.includes("NON_FOLLOWER")) row.lost_followers = Number(r.value) || 0;
        }
      }
      if (date === lastDate && isRecent && followers !== null) {
        row.followers = followers;
        any = true;
      }
      return any ? this.record(id, name, date, row) : null;
    };

    // The first day alone finds out which metrics Meta refuses; the rest go a few at a time.
    const records: (ProviderDailyRecord | null)[] = [];
    if (dates.length) records.push(await loadDay(dates[0]!));
    for (let i = 1; i < dates.length; i += PARALLEL_DAYS) records.push(...(await Promise.all(dates.slice(i, i + PARALLEL_DAYS).map(loadDay))));
    return { records: records.filter((r): r is ProviderDailyRecord => r !== null), apiCalls: calls.n, complete: true, notes: refusedNote(refused) };
  }
}
