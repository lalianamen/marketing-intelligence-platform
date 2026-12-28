import { addDays, localDate } from "../../lib/dates";
import { X_METRICS } from "../../lib/xCatalog";
import type { FetchLike } from "./google";
import { type Connector, ConnectorError, connectorErrorFromHttp, type FetchContext, type FetchResult, type ProviderDailyRecord } from "./types";

// X (Twitter) LIVE connector: numbers of the account's own posts per day, read only.
// - GET /2/users/{id}/tweets: the posts published up to two weeks before the window (a post on X lives
//   for days, and every post X returns is charged, so older ones are not asked).
// - GET /2/tweets/analytics, granularity=daily: their numbers per day (UTC).
// - GET /2/users/me: followers now.
// ctx.credentials carries a ready access token: the sign-in itself is kept once, with the Media
// library's account, because X replaces the refresh token on every use (see runSync.ts).
// Status: unit-tested against mocked HTTP; NOT verified live.

const API = "https://api.x.com/2";
const POST_LIFE_DAYS = 14;
const MAX_POSTS = 200;

type Json = Record<string, unknown>;
type Row = Record<string, number | null>;

export class XConnector implements Connector {
  readonly providerId = "x_twitter" as const;
  readonly origin = "x_twitter" as const;
  readonly mode = "live" as const;
  readonly requiredScopes = ["tweet.read", "users.read"] as const;
  readonly finalizationDays = 3;
  readonly lookbackDays = 3;

  constructor(private readonly cfg: { fetch?: FetchLike } = {}) {}

  async fetchDaily(ctx: FetchContext): Promise<FetchResult> {
    if (!ctx.credentials) throw new ConnectorError("auth_expired", "x: connection has no stored sign-in");
    const id = ctx.externalAccountId;
    if (!/^\d{1,19}$/.test(id)) throw new ConnectorError("invalid_request", "x: unexpected account id");
    const f = this.cfg.fetch ?? fetch;
    const headers = { authorization: `Bearer ${ctx.credentials.refreshToken}` };
    let apiCalls = 0;
    const get = async (path: string, params: Record<string, string>): Promise<Json> => {
      apiCalls++;
      let res: Response;
      try {
        res = await f(`${API}${path}?${new URLSearchParams(params)}`, { headers, signal: AbortSignal.timeout(60_000) });
      } catch (err) {
        throw new ConnectorError((err as Error).name === "TimeoutError" ? "timeout" : "unavailable", `x: could not reach X (${(err as Error).name})`);
      }
      const text = await res.text();
      if (res.status === 402) throw new ConnectorError("permission_denied", "x: the platform's X balance is empty; the platform owner tops it up at console.x.com");
      if (!res.ok) throw connectorErrorFromHttp(res.status, text, "x");
      try {
        return JSON.parse(text) as Json;
      } catch {
        throw new ConnectorError("unavailable", "x: unexpected answer");
      }
    };

    const notes: string[] = [];
    const { from, to } = ctx.window;
    const startTime = `${from}T00:00:00Z`;
    // X refuses an end in the future (and the last seconds before now).
    const dayEnd = Date.parse(`${addDays(to, 1)}T00:00:00Z`);
    const end = new Date(Math.min(dayEnd, ctx.now.getTime() - 60_000)).toISOString().replace(/\.\d{3}Z$/, "Z");
    if (end <= startTime) return { records: [], apiCalls, complete: true, notes };

    const me = ((await get("/users/me", { "user.fields": "public_metrics" })).data ?? {}) as { id?: string; username?: string; public_metrics?: { followers_count?: number } };
    if (me.id !== id) throw new ConnectorError("auth_expired", "x: the sign-in belongs to another X account; connect X again");
    const name = me.username ? `@${me.username}` : `X ${id}`;

    const posts: string[] = [];
    let page: string | undefined;
    do {
      const j = await get(`/users/${id}/tweets`, {
        start_time: `${addDays(from, -POST_LIFE_DAYS)}T00:00:00Z`, end_time: end, max_results: "100", exclude: "retweets", ...(page ? { pagination_token: page } : {}),
      });
      posts.push(...((j.data as { id: string }[] | undefined) ?? []).map((p) => p.id));
      page = (j.meta as { next_token?: string } | undefined)?.next_token;
    } while (page && posts.length < MAX_POSTS);
    if (page) notes.push(`Only the ${MAX_POSTS} newest posts of these days are counted: X charges for each one.`);

    const days = new Map<string, Row>();
    const empty: Row = { ...Object.fromEntries(Object.keys(X_METRICS).map((c) => [c, null])), followers: null };
    for (let i = 0; i < posts.length; i += 100) {
      let data: Json;
      try {
        data = await get("/tweets/analytics", { ids: posts.slice(i, i + 100).join(","), start_time: startTime, end_time: end, granularity: "daily", "analytics.fields": ["timestamped_metrics", ...Object.values(X_METRICS).flat()].join(",") });
      } catch (err) {
        // How far back X goes is not documented: refused old days stay empty, the rest keeps loading.
        if (err instanceof ConnectorError && err.code === "invalid_request" && to < addDays(localDate(ctx.now, "UTC"), -30)) {
          notes.push("X does not give numbers for days this old.");
          break;
        }
        throw err;
      }
      for (const post of (data.data as { timestamped_metrics?: { timestamp?: string; metrics?: Record<string, number | null> }[] }[] | undefined) ?? []) {
        for (const p of post.timestamped_metrics ?? []) {
          const date = String(p.timestamp ?? "").slice(0, 10);
          if (date < from || date > to) continue;
          const row = days.get(date) ?? { ...empty };
          for (const [col, fields] of Object.entries(X_METRICS)) {
            for (const field of fields) {
              const v = p.metrics?.[field];
              if (typeof v === "number") row[col] = (row[col] ?? 0) + v;
            }
          }
          days.set(date, row);
        }
      }
    }

    // The follower count is "now": only a load that reaches yesterday or today may keep it.
    const followers = me.public_metrics?.followers_count;
    if (typeof followers === "number" && to >= addDays(localDate(ctx.now, "UTC"), -2)) days.set(to, { ...(days.get(to) ?? empty), followers });

    const records = [...days.keys()].sort().map((date): ProviderDailyRecord => {
      const row = days.get(date)!;
      return {
        date, account_id: id, account_name: name, campaign_id: id, campaign_name: name, currency: null, timezone: "UTC",
        metrics: { impressions: row.views ?? null, clicks: row.link_clicks ?? null, spend: null, sessions: null, conversions: null, conversion_type: null, leads: null, attributed_revenue: null, billed_revenue: null },
        raw: { date, campaign_id: id, campaign_name: name, ...row },
      };
    });
    return { records, apiCalls, complete: true, notes };
  }
}
