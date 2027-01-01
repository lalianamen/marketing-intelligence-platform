import "server-only";
import { PAGE_VIEW, sanitizeStages, type FunnelStage } from "../../lib/funnel";
import { localDate } from "../../lib/dates";
import { adviceFor, broughtNobody, readDecisions, sortAdvice, wordResults, type AdPath, type Advice, type Decision, type WordRow } from "../../lib/studio/adPath";
import { placementKey, possibleTags } from "../../lib/studio/fileResults";
import type { StudioPlatform } from "../../lib/studio/platforms";
import type { ServerConfig } from "../config";
import { type ClientFactory, PAID_EVENTS, SIGNUP_EVENTS } from "../connectors/appDatabase";
import { postJson, refreshAccessToken } from "../connectors/google";
import { decryptSecret, redact } from "../crypto";
import type { Queryable } from "../db";
import { usableAccount } from "./accounts";
import { askPlatform, type Days, loadSiteResults, nextCache, quickFetch, type NumbersById, type ResultsCache, type SiteResults } from "./fileResults";
import { googleAdWords, type AdWords } from "./googleWords";
import { StudioError, type FetchLike } from "./http";
import { microsoftSearchStats } from "./microsoftAds";
import { googleAdsCfg, microsoftAdsCfg } from "./platformCalls";

// The road of every ad (spent → came → signed up → paid) and the advice that follows from it.
// Needs no browser request, so the weekly summary can call it too. Every source is asked once for all
// ads and remembered for ten minutes; a source that does not answer leaves null and a sentence.

const MAX_ADS = 50;

interface Row {
  id: string;
  name: string;
  status: string;
  daily_budget: string;
  budget_type: string;
  currency: string | null;
  created_at: Date;
  ref: string | null;
  tracked: boolean;
  words_from: string | null;
  advice: unknown;
  search: boolean;
  account_id: string;
  account_name: string;
  platform: StudioPlatform;
}

export interface AdAdvice {
  paths: AdPath[];
  /** All ads together, the most important first. */
  advice: Advice[];
  /** Per ad: the searches and phrases that cost money. */
  words: Record<string, { since: string; rows: WordRow[] }>;
  /** Per ad: what the person has decided. */
  decisions: Record<string, Decision[]>;
  /** Ads whose link has no label: people from them cannot be told apart. */
  untracked: string[];
  problems: { who: string; why: string }[];
}

/** GA4: actions per tag and phrase (utm_content × utm_term). */
export async function ga4WordLeads(f: FetchLike, google: { clientId: string; clientSecret: string }, refreshToken: string, property: string, tags: string[], days: Days): Promise<Record<string, Record<string, number>>> {
  if (!/^\d{1,20}$/.test(property)) throw new Error("ga4: property id must be numeric");
  const token = await refreshAccessToken({ ...google, fetch: f }, refreshToken);
  const { json } = await postJson(
    f,
    `https://analyticsdata.googleapis.com/v1beta/properties/${property}:runReport`,
    { authorization: `Bearer ${token}` },
    {
      dateRanges: [{ startDate: days.from, endDate: days.to }],
      dimensions: [{ name: "sessionManualAdContent" }, { name: "sessionManualTerm" }],
      metrics: [{ name: "keyEvents" }],
      dimensionFilter: { filter: { fieldName: "sessionManualAdContent", inListFilter: { values: tags } } },
      limit: 10_000,
    },
    "ga4",
    { attempts: 1 },
  );
  const out: Record<string, Record<string, number>> = {};
  for (const r of (json as { rows?: { dimensionValues: { value: string }[]; metricValues: { value: string }[] }[] }).rows ?? []) {
    const [tag = "", term = ""] = r.dimensionValues.map((v) => v.value);
    (out[tag] ??= {})[term] = Number(r.metricValues[0]?.value) || 0;
  }
  return out;
}

/** Funnel stages between the visit, the sign-up and the payment: those three have their own places. */
export function middleStages(all: FunnelStage[]): (FunnelStage & { after: boolean })[] {
  const own = (s: FunnelStage, events: string[]) => s.events.some((e) => events.includes(e));
  const signup = all.findIndex((s) => own(s, SIGNUP_EVENTS));
  return all.map((s, i) => ({ ...s, after: signup >= 0 && i > signup })).filter((s) => !own(s, [PAGE_VIEW, ...SIGNUP_EVENTS, ...PAID_EVENTS]));
}

export async function loadAdAdvice(
  db: Queryable,
  cfg: ServerConfig,
  companyId: string,
  range?: Days,
  opts: { fetch?: FetchLike; cache?: ResultsCache; factory?: ClientFactory; now?: Date } = {},
): Promise<AdAdvice> {
  const f = opts.fetch ?? quickFetch;
  const cache = opts.cache ?? nextCache;
  const out: AdAdvice = { paths: [], advice: [], words: {}, decisions: {}, untracked: [], problems: [] };
  const tz = (await db.query<{ timezone: string }>(`select timezone from public.companies where id = $1`, [companyId])).rows[0]?.timezone;
  if (!tz) return out;
  const rows = (
    await db.query<Row>(
      `select c.id, c.name, c.status, c.daily_budget, c.budget_type, coalesce(c.currency, a.details->>'currency') as currency, c.created_at,
              coalesce(c.state->>'campaign_id', c.state->>'campaign') as ref, coalesce((c.state->>'tracked')::boolean, false) as tracked,
              c.state->>'words_from' as words_from, c.state->'advice' as advice, c.search is not null as search, a.id as account_id, a.name as account_name, a.platform
         from public.studio_campaigns c join public.studio_accounts a on a.id = c.account_id
        where c.company_id = $1 and c.status in ('active', 'paused', 'ended') and coalesce(c.state->>'campaign_id', c.state->>'campaign') is not null
        order by c.status = 'active' desc, c.created_at desc limit ${MAX_ADS}`,
      [companyId],
    )
  ).rows;
  if (rows.length === 0) return out;

  const failed = (who: string, err: unknown) => {
    const why = String((err as Error)?.message ?? "").slice(0, 200);
    if (!(err instanceof StudioError)) console.error(JSON.stringify({ level: "warn", msg: "studio.ad_path_failed", who, error: redact(why) }));
    if (!out.problems.some((p) => p.who === who)) out.problems.push({ who, why: err instanceof StudioError ? why : "" });
  };
  const today = localDate(opts.now ?? new Date(), tz);
  const born = (r: Row) => localDate(new Date(r.created_at), tz);
  const who = (r: Row) => `${r.platform === "google_ads" ? "Google Ads" : r.platform === "microsoft_ads" ? "Microsoft Ads" : r.platform === "meta_ads" ? "Meta" : "TikTok"} · ${r.account_name}`;
  const accountOf = new Map<string, ReturnType<typeof usableAccount>>();
  const account = (id: string) => {
    if (!accountOf.has(id)) accountOf.set(id, usableAccount(db, cfg, companyId, id));
    return accountOf.get(id)!;
  };
  const period = range ? [range.from, range.to] : ["all"];

  // 1. Money and clicks, from the ad platforms.
  const cost = new Map<string, { spend: number | null; clicks: number | null }>();
  const byAccount = new Map<string, Row[]>();
  for (const r of rows) byAccount.set(r.account_id, [...(byAccount.get(r.account_id) ?? []), r]);
  const askCost = [...byAccount].map(async ([id, list]) => {
    try {
      if (list[0]!.platform === "microsoft_ads") {
        // One report per ad: only the ones that can still change are worth the wait.
        for (const r of list.filter((x) => x.status === "active").slice(0, 3)) {
          const s = await cache(["path", companyId, id, r.ref!, ...period], async () => microsoftSearchStats(f, microsoftAdsCfg(cfg), await account(id), r.ref!, range?.from ?? born(r), range?.to ?? today));
          cost.set(r.id, { spend: s.spend, clicks: s.clicks });
        }
        return;
      }
      const refs = [...new Set(list.map((r) => r.ref!))];
      const numbers: NumbersById = await cache(["path", companyId, id, ...refs, ...period], async () => askPlatform(cfg, f, await account(id), refs, range));
      for (const r of list) {
        const mine = numbers[r.ref!];
        const sum = (k: "spend" | "clicks") => (mine?.length ? mine.reduce((n, x) => n + (x[k] ?? 0), 0) : null);
        cost.set(r.id, { spend: sum("spend"), clicks: sum("clicks") });
      }
    } catch (err) {
      failed(who(list[0]!), err);
    }
  });

  // 2. People, from GA4 and the company's own app.
  const conns = (
    await db.query<{ id: string; provider_id: string; external_account_id: string | null; settings: { funnel_stages?: unknown } | null; ciphertext: string }>(
      `select distinct on (c.provider_id) c.id, c.provider_id, c.external_account_id, c.settings, s.ciphertext
         from public.company_connections c join public.connection_secrets s on s.connection_id = c.id
        where c.company_id = $1 and c.provider_id in ('ga4', 'app_database') and c.mode = 'live' and c.status in ('connected', 'error')
        order by c.provider_id, c.created_at`,
      [companyId],
    )
  ).rows;
  const app = conns.find((c) => c.provider_id === "app_database");
  const ga4 = conns.find((c) => c.provider_id === "ga4");
  const stages = app ? middleStages(sanitizeStages(app.settings?.funnel_stages)) : [];
  const tracked = rows.filter((r) => r.tracked).map((r) => ({ key: placementKey(r.id), tags: possibleTags(r.platform, placementKey(r.id)), since: born(r) }));
  let site: SiteResults = { visits: null, sales: null, from: "none" };
  const askSite = async () => {
    site = await loadSiteResults(db, cfg, companyId, tracked, { fetch: f, cache, failed, days: range, stages: stages.map(({ label, events }) => ({ label, events })), timezone: tz, factory: opts.factory });
  };
  await Promise.all([...askCost, askSite().catch((err) => failed("Google Analytics", err))]);

  const paths = new Map<string, AdPath>();
  for (const r of rows) {
    const tags = possibleTags(r.platform, placementKey(r.id));
    // The source answered and does not know this tag: that is a real zero.
    const sum = (from: SiteResults["visits"], k: "visits" | "leads" | "sales" | "revenue") => (r.tracked && from ? tags.reduce((n, tag) => n + (from.byTag[tag]?.[k] ?? 0), 0) : null);
    paths.set(r.id, {
      campaign: r.id, name: r.name, platform: r.platform, currency: r.currency, spend: cost.get(r.id)?.spend ?? null, clicks: cost.get(r.id)?.clicks ?? null,
      visits: sum(site.visits, "visits"),
      steps: r.tracked && site.from === "payments" && site.sales ? stages.map((s, i) => ({ label: s.label, after: s.after, count: tags.reduce((n, tag) => n + (site.sales!.byTag[tag]?.steps?.[i] ?? 0), 0) })) : [],
      signups: sum(site.sales, "leads"), from: site.from, buyers: sum(site.sales, "sales"), revenue: sum(site.sales, "revenue"), revenueCurrency: site.sales?.currency ?? null,
    });
    out.decisions[r.id] = readDecisions(r.advice);
    if (!r.tracked) out.untracked.push(r.id);
  }
  out.paths = rows.map((r) => paths.get(r.id)!);

  // 3. Words, only for Google Search ads that are on.
  const wordsOf = async (r: Row): Promise<void> => {
    const path = paths.get(r.id)!;
    const nobody = broughtNobody(path);
    // With sign-ups the words can be judged only for the days when the links carry the phrase.
    // Until the first such day the searches are still listed, without a verdict.
    const to = range?.to ?? today;
    const counted = !nobody && r.words_from && r.words_from <= to ? r.words_from : null;
    const days = { from: [range?.from ?? born(r), ...(counted ? [counted] : [])].sort().pop()!, to };
    let got: AdWords = { words: [], phrasesOn: 0 };
    let leads: Record<string, number> | null = null;
    if (r.search && r.platform === "google_ads" && r.status === "active" && days.from <= days.to) {
      try {
        got = await cache(["words", companyId, r.id, days.from, days.to], async () => googleAdWords(f, googleAdsCfg(cfg), await account(r.account_id), r.ref!, days));
      } catch (err) {
        failed(who(r), err);
      }
      if (got.words.length && counted && r.tracked && ga4 && cfg.google.clientId && cfg.google.clientSecret && cfg.tokenEncryptionKey) {
        const tag = possibleTags(r.platform, placementKey(r.id))[0]!;
        try {
          leads =
            (await cache(["word-leads", companyId, ga4.id, tag, days.from, days.to], () =>
              ga4WordLeads(f, { clientId: cfg.google.clientId!, clientSecret: cfg.google.clientSecret! }, decryptSecret(ga4.ciphertext, cfg.tokenEncryptionKey!, ga4.id), ga4.external_account_id ?? "", [tag], days),
            ))[tag] ?? null;
        } catch (err) {
          failed("Google Analytics", err);
        }
      }
    }
    const words = wordResults(got.words, path, leads);
    if (words.length) out.words[r.id] = { since: days.from, rows: words };
    out.advice.push(
      ...adviceFor({
        path, status: r.status, budget: Number(r.daily_budget), budgetType: r.budget_type === "total" ? "total" : "daily", search: r.search, since: days.from, words, phrasesOn: got.phrasesOn,
        wordsFrom: r.words_from, canCountWords: Boolean(ga4) && r.tracked, decisions: out.decisions[r.id]!,
      }),
    );
  };
  await Promise.all(rows.map(wordsOf));
  out.advice = sortAdvice(out.advice);
  return out;
}
