import "server-only";
import { unstable_cache } from "next/cache";
import type { Queryable } from "../db";
import type { ServerConfig } from "../config";
import type { FunnelStage } from "../../lib/funnel";
import { decryptSecret } from "../crypto";
import { type ClientFactory, decodeSecret, loadTaggedResults } from "../connectors/appDatabase";
import { type FetchLike, postJson, refreshAccessToken } from "../connectors/google";
import { byChannel, addUp, type Channel, type ChannelResult, emptyResult, type FileResults, type LibraryResults, parseTag, placementKey, possibleTags, type SalesSource } from "../../lib/studio/fileResults";
import { PLATFORMS, type StudioPlatform } from "../../lib/studio/platforms";
import { usableAccount } from "./accounts";
import { googleCampaignNumbers, youtubeViews } from "./google";
import { businessMediaViews } from "./googleBusiness";
import { StudioError } from "./http";
import { facebookPostNumbers, instagramPostNumbers, metaCampaignNumbers } from "./meta";
import { googleAdsCfg, metaApp } from "./platformCalls";
import { tiktokCampaignNumbers } from "./tiktokAds";
import { xPostNumbers } from "./x";
import type { StudioAccountRef } from "./types";

// What every file of the library has brought. Views, clicks and spend come from the platforms;
// visits from GA4; sales and money from the company's own app (Supabase) when it is connected,
// otherwise from GA4. Each source is asked once for all files and remembered for ten minutes; a
// source that does not answer leaves a dash and a sentence, never a zero.

/** Views and clicks of one ad or post on one network. */
export interface PlatformNumbers {
  channel: Channel;
  views: number | null;
  clicks: number | null;
  spend: number | null;
}
/** Platform's own id of the ad or post → its numbers. */
export type NumbersById = Record<string, PlatformNumbers[]>;

export interface SiteNumbers {
  visits: number | null;
  leads: number;
  sales: number;
  revenue: number;
  /** People per funnel stage of the company's own app, when asked. */
  steps?: number[];
}
interface SiteAnswer {
  currency: string | null;
  byTag: Record<string, SiteNumbers>;
}

/** YYYY-MM-DD, both included. */
export interface Days {
  from: string;
  to: string;
}

export type ResultsCache = <T>(key: string[], load: () => Promise<T>) => Promise<T>;

const KEEP_S = 600;
const ASK_MS = 15_000;
/** Posts asked one by one: only the newest ones of each page. */
const MAX_POSTS = 60;

export const nextCache: ResultsCache = (key, load) => unstable_cache(load, ["studio-results", ...key], { revalidate: KEEP_S })();
export const quickFetch: FetchLike = (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(ASK_MS) });

interface Placement {
  key: string;
  paid: boolean;
  account_id: string;
  account_name: string;
  platform: StudioPlatform;
  currency: string | null;
  media_ids: string[];
  ref: string;
  tracked: boolean;
  since: string;
}

async function loadPlacements(db: Queryable, companyId: string): Promise<Placement[]> {
  const r = await db.query<Omit<Placement, "key"> & { id: string }>(
    `select t.id, false as paid, a.id as account_id, a.name as account_name, a.platform, null as currency, p.media_ids, t.external_id as ref,
            coalesce((t.state->>'tracked')::boolean, false) as tracked, coalesce(t.published_at, p.scheduled_at)::date::text as since
       from public.studio_post_targets t join public.studio_posts p on p.id = t.post_id join public.studio_accounts a on a.id = t.account_id
      where t.company_id = $1 and t.status = 'published' and t.external_id is not null
     union all
     select c.id, true, a.id, a.name, a.platform, coalesce(c.currency, a.details->>'currency'), c.media_ids,
            coalesce(c.state->>'campaign_id', c.state->>'campaign'), coalesce((c.state->>'tracked')::boolean, false), c.created_at::date::text
       from public.studio_campaigns c join public.studio_accounts a on a.id = c.account_id
      where c.company_id = $1 and c.search is null and c.status in ('paused', 'active', 'ended') and coalesce(c.state->>'campaign_id', c.state->>'campaign') is not null
      order by since desc limit 1000`,
    [companyId],
  );
  return r.rows.map(({ id, ...p }) => ({ ...p, key: placementKey(id) }));
}

export function askPlatform(cfg: ServerConfig, f: FetchLike, account: StudioAccountRef, refs: string[], days?: Days): Promise<NumbersById> {
  switch (account.platform) {
    case "meta_ads":
      return metaCampaignNumbers(f, metaApp(cfg), account, refs, days);
    case "facebook_page":
      return facebookPostNumbers(f, metaApp(cfg), account, refs.slice(0, MAX_POSTS));
    case "instagram":
      return instagramPostNumbers(f, metaApp(cfg), account, refs.slice(0, MAX_POSTS));
    case "youtube":
      return youtubeViews(f, account.token, refs);
    case "google_business":
      return businessMediaViews(f, account.token, refs.slice(0, MAX_POSTS));
    case "x_twitter":
      return xPostNumbers(f, account, refs);
    case "tiktok_ads":
      return tiktokCampaignNumbers(f, account, refs, days);
    case "google_ads":
      return googleCampaignNumbers(f, googleAdsCfg(cfg), account, refs, days);
    case "microsoft_ads":
      // Search ads have no file, so they are never asked about here.
      return Promise.resolve({});
    case "tiktok":
      // The TikTok sign-in we ask for lets us post, not read a video's numbers.
      return Promise.resolve({});
  }
}

const CHANNEL_OF: Record<StudioPlatform, Channel> = { facebook_page: "facebook", instagram: "instagram", meta_ads: "meta", tiktok: "tiktok", tiktok_ads: "tiktok", youtube: "youtube", google_ads: "google", google_business: "google_business", x_twitter: "x", microsoft_ads: "microsoft" };

interface SourceConn {
  id: string;
  provider_id: "ga4" | "app_database";
  external_account_id: string | null;
  ciphertext: string;
}

/** GA4: visits, actions, purchases and revenue per tag (utm_content). */
export async function ga4TagResults(f: FetchLike, google: { clientId: string; clientSecret: string }, refreshToken: string, property: string, tags: string[], since: string, until = "today"): Promise<SiteAnswer> {
  if (!/^\d{1,20}$/.test(property)) throw new Error("ga4: property id must be numeric");
  const token = await refreshAccessToken({ ...google, fetch: f }, refreshToken);
  const { json } = await postJson(
    f,
    `https://analyticsdata.googleapis.com/v1beta/properties/${property}:runReport`,
    { authorization: `Bearer ${token}` },
    {
      dateRanges: [{ startDate: since, endDate: until }],
      dimensions: [{ name: "sessionManualAdContent" }],
      metrics: ["sessions", "keyEvents", "transactions", "totalRevenue"].map((name) => ({ name })),
      dimensionFilter: { filter: { fieldName: "sessionManualAdContent", inListFilter: { values: tags } } },
      limit: 10_000,
    },
    "ga4",
    { attempts: 1 },
  );
  const body = json as { rows?: { dimensionValues: { value: string }[]; metricValues: { value: string }[] }[]; metadata?: { currencyCode?: string } };
  const byTag: SiteAnswer["byTag"] = {};
  for (const r of body.rows ?? []) {
    const [visits = 0, leads = 0, sales = 0, revenue = 0] = r.metricValues.map((m) => Number(m.value) || 0);
    byTag[r.dimensionValues[0]?.value ?? ""] = { visits, leads, sales, revenue };
  }
  return { currency: body.metadata?.currencyCode ?? null, byTag };
}

/** Puts the platforms' numbers and the website's numbers together, file by file. Pure. */
export function joinResults(
  placements: Pick<Placement, "key" | "paid" | "platform" | "currency" | "media_ids" | "ref" | "tracked" | "account_id">[],
  numbers: Map<string, NumbersById>,
  site: { visits: SiteAnswer["byTag"] | null; sales: SiteAnswer["byTag"] | null },
): Record<string, FileResults> {
  const tags = new Map<string, { channel: Channel; visits: SiteNumbers | undefined; sales: SiteNumbers | undefined }[]>();
  for (const tag of new Set([...Object.keys(site.visits ?? {}), ...Object.keys(site.sales ?? {})])) {
    const p = parseTag(tag);
    if (p) tags.set(p.key, [...(tags.get(p.key) ?? []), { channel: p.channel, visits: site.visits?.[tag], sales: site.sales?.[tag] }]);
  }
  const files: Record<string, { rows: ChannelResult[]; shared: boolean; untracked: boolean }> = {};
  for (const p of placements) {
    const rows = new Map<Channel, ChannelResult>();
    const row = (ch: Channel) => {
      if (!rows.has(ch)) rows.set(ch, emptyResult(ch, p.paid));
      return rows.get(ch)!;
    };
    for (const n of numbers.get(p.account_id)?.[p.ref] ?? []) {
      const r = row(n.channel);
      if (n.views !== null) r.views = (r.views ?? 0) + n.views;
      if (n.clicks !== null) r.clicks = (r.clicks ?? 0) + n.clicks;
      if (n.spend !== null) {
        r.spend = (r.spend ?? 0) + n.spend;
        r.spendCurrency = p.currency;
      }
    }
    if (p.tracked) for (const tg of tags.get(p.key) ?? []) row(tg.channel);
    if (rows.size === 0) row(CHANNEL_OF[p.platform]);
    if (p.tracked) {
      for (const r of rows.values()) {
        const mine = (tags.get(p.key) ?? []).filter((tg) => tg.channel === r.channel);
        // The website answered and does not know this tag: that is a real zero.
        if (site.visits) r.visits = mine.reduce((s, m) => s + (m.visits?.visits ?? 0), 0);
        if (site.sales) {
          r.leads = mine.reduce((s, m) => s + (m.sales?.leads ?? 0), 0);
          r.sales = mine.reduce((s, m) => s + (m.sales?.sales ?? 0), 0);
          r.revenue = mine.reduce((s, m) => s + (m.sales?.revenue ?? 0), 0);
        }
      }
    }
    for (const id of new Set(p.media_ids)) {
      const file = (files[id] ??= { rows: [], shared: false, untracked: false });
      file.rows.push(...rows.values());
      if (p.media_ids.length > 1) file.shared = true;
      if (!p.tracked) file.untracked = true;
    }
  }
  return Object.fromEntries(Object.entries(files).map(([id, f]) => [id, { channels: byChannel(f.rows), total: addUp(f.rows), shared: f.shared, untracked: f.untracked }]));
}

export interface SiteResults {
  visits: SiteAnswer | null;
  sales: SiteAnswer | null;
  from: SalesSource;
}

/** What tagged links brought to the website: visits from GA4, sales from the company's own app or GA4. */
export async function loadSiteResults(
  db: Queryable,
  cfg: ServerConfig,
  companyId: string,
  tracked: { key: string; tags: string[]; since: string }[],
  opts: { fetch?: FetchLike; cache?: ResultsCache; failed: (who: string, err: unknown) => void; days?: Days; stages?: FunnelStage[]; timezone?: string; factory?: ClientFactory },
): Promise<SiteResults> {
  const f = opts.fetch ?? quickFetch;
  const cache = opts.cache ?? nextCache;
  const failed = opts.failed;
  const site: SiteResults = { visits: null, sales: null, from: "none" };
  const key = cfg.tokenEncryptionKey;
  if (!key || tracked.length === 0) return site;
  const conns = (
    await db.query<SourceConn>(
      `select distinct on (c.provider_id) c.id, c.provider_id, c.external_account_id, s.ciphertext
         from public.company_connections c join public.connection_secrets s on s.connection_id = c.id
        where c.company_id = $1 and c.provider_id in ('ga4', 'app_database') and c.mode = 'live' and c.status in ('connected', 'error')
        order by c.provider_id, c.created_at`,
      [companyId],
    )
  ).rows;
  const keys = tracked.map((p) => p.key);
  const how = opts.days || opts.stages ? [JSON.stringify([opts.days ?? null, opts.stages ?? null])] : [];
  const ga4 = conns.find((c) => c.provider_id === "ga4");
  const app = conns.find((c) => c.provider_id === "app_database");
  const [fromGa4, fromApp] = await Promise.all([
    ga4 && cfg.google.clientId && cfg.google.clientSecret
      ? cache([companyId, ga4.id, ...keys, ...how], () =>
          ga4TagResults(
            f,
            { clientId: cfg.google.clientId!, clientSecret: cfg.google.clientSecret! },
            decryptSecret(ga4.ciphertext, key, ga4.id),
            ga4.external_account_id ?? "",
            tracked.flatMap((p) => p.tags),
            opts.days?.from ?? tracked.reduce((a, p) => (p.since < a ? p.since : a), tracked[0]!.since),
            opts.days?.to,
          ),
        ).catch((err) => (failed("Google Analytics", err), null))
      : null,
    app ? cache([companyId, app.id, ...keys, ...how], () => loadTaggedResults(decodeSecret(decryptSecret(app.ciphertext, key, app.id)), keys, opts.factory, { days: opts.days, stages: opts.stages, timezone: opts.timezone })).catch((err) => (failed("Supabase", err), null)) : null,
  ]);
  site.visits = fromGa4;
  // The app's own payments are the real money: when that database is connected but silent, we say
  // so instead of quietly showing GA4's smaller number.
  site.sales = app ? fromApp : fromGa4;
  site.from = app ? "payments" : ga4 ? "ga4" : "none";
  return site;
}

export async function loadLibraryResults(
  db: Queryable,
  cfg: ServerConfig,
  companyId: string,
  opts: { fetch?: FetchLike; cache?: ResultsCache } = {},
): Promise<LibraryResults> {
  const f = opts.fetch ?? quickFetch;
  const cache = opts.cache ?? nextCache;
  const placements = await loadPlacements(db, companyId);
  const problems: LibraryResults["problems"] = [];
  const failed = (who: string, err: unknown) => {
    const why = String((err as Error)?.message ?? "").slice(0, 200);
    if (!(err instanceof StudioError)) console.error(JSON.stringify({ level: "warn", msg: "studio.results_failed", who, error: why }));
    problems.push({ who, why });
  };
  if (placements.length === 0) return { files: {}, salesFrom: "none", revenueCurrency: null, problems };

  const accounts = new Map<string, Placement[]>();
  for (const p of placements) accounts.set(p.account_id, [...(accounts.get(p.account_id) ?? []), p]);
  const numbers = new Map<string, NumbersById>();
  const askAccounts = [...accounts].map(async ([id, list]) => {
    const refs = [...new Set(list.map((p) => p.ref))];
    try {
      numbers.set(id, await cache([companyId, id, ...refs], async () => askPlatform(cfg, f, await usableAccount(db, cfg, companyId, id), refs)));
    } catch (err) {
      failed(`${PLATFORMS[list[0]!.platform].label} · ${list[0]!.account_name}`, err);
    }
  });

  const tracked = placements.filter((p) => p.tracked).map((p) => ({ key: p.key, tags: possibleTags(p.platform, p.key), since: p.since }));
  let site: SiteResults = { visits: null, sales: null, from: "none" };
  const askSite = async () => {
    site = await loadSiteResults(db, cfg, companyId, tracked, { fetch: f, cache, failed });
  };
  await Promise.all([...askAccounts, askSite().catch((err) => failed("Google Analytics", err))]);

  return {
    files: joinResults(placements, numbers, { visits: site.visits?.byTag ?? null, sales: site.sales?.byTag ?? null }),
    salesFrom: site.from,
    revenueCurrency: site.sales?.currency ?? null,
    problems,
  };
}

/** Does this company's own app store where people came from? Then its links also carry src. */
export async function hasAppDatabase(db: Queryable, companyId: string): Promise<boolean> {
  const r = await db.query(`select 1 from public.company_connections where company_id = $1 and provider_id = 'app_database' and mode = 'live' and status in ('connected', 'error') limit 1`, [companyId]);
  return Boolean(r.rowCount);
}
