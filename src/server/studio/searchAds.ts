import "server-only";
import { LOCALES, type Locale } from "@/lib/i18n";
import { zonedTimeToUtc } from "@/lib/dates";
import type { ProviderId } from "@/lib/assistant/providers";
import { AREAS } from "@/lib/studio/platforms";
import type { Targeting } from "@/lib/studio/targeting";
import type { OwnPrice } from "@/lib/studio/clickPrice";
import { parseSearchDraft, searchPrompt, simpleDraft, withOwnPhrases, type DraftFacts, type SearchDraft, type SearchGoal, type SearchLanguage, type SearchPlan } from "@/lib/studio/searchAds";
import type { Queryable } from "../db";
import { askAi } from "../listingAi";
import { loadConfig } from "../config";
import { loadConfigWithKeys } from "../platformKeys";
import { getResourceForCompany, toDatasetRef } from "../registry/registry";
import { getWarehouse } from "../warehouse";
import { usableAccount } from "./accounts";
import type { CampaignItem } from "./data";
import { checkPlaces, type PlacesCheck, ownClickPrice, searchStats, type SearchStats } from "./googleSearch";
import { PlaceError, type PlaceContext } from "./place";
import { googleAdsCfg, microsoftAdsCfg } from "./platformCalls";
import { microsoftSearchStats } from "./microsoftAds";
import { checkMicrosoftPlaces } from "./microsoftPlaces";
import { readSitePage } from "./siteText";
import type { StudioAccountRow } from "./accounts";

// Google Search ads: the draft (the page + searches from Search Console + the person's own AI) and
// saving a checked plan as a campaign. Building on Google is the same background work as other ads.

/** Searches in which the site was already seen (Search Console, last 90 days), most seen first. */
export async function knownQueries(db: Queryable, companyId: string, limit = 40): Promise<string[]> {
  const resource = await getResourceForCompany(db, companyId);
  if (!resource || resource.status !== "ready") return [];
  const runs = (
    await db.query<{ id: string }>(
      `select r.id from public.sync_runs r join public.company_connections c on c.id = r.connection_id
        where c.company_id = $1 and c.provider_id = 'google_search_console' and c.status <> 'disconnected'`,
      [companyId],
    )
  ).rows.map((r) => r.id);
  if (runs.length === 0) return [];
  const day = (ago: number) => new Date(Date.now() - ago * 86400_000).toISOString().slice(0, 10);
  const wh = await getWarehouse(resource.provider, loadConfig());
  const rows = await wh.rawGroupSums(toDatasetRef(resource), { syncRunIds: runs, source: "google_search_console", range: { from: day(90), to: day(0) }, dims: ["query"], sums: ["impressions"], limit: 2000 });
  return rows
    .filter((r) => r.keys[0]?.trim())
    .sort((a, b) => (b.values[0] ?? 0) - (a.values[0] ?? 0))
    .slice(0, limit)
    .map((r) => r.keys[0]!.slice(0, 100));
}

const soon = <T>(p: Promise<T>, ms: number, instead: T): Promise<T> =>
  Promise.race([p.catch(() => instead), new Promise<T>((r) => setTimeout(() => r(instead), ms))]);

export interface DraftInput {
  link: string;
  what: string;
  /** The person\'s own search phrases, cleaned. */
  own: string[];
  /** The ad is for these customers only. */
  audience?: string;
  targeting: Targeting;
  /** A local business: with many cities the words say "near me", not "online". */
  near?: boolean;
  goal: SearchGoal;
  language: SearchLanguage;
  locale: Locale;
  /** null: no AI connected, a plain draft from the typed services. */
  provider: ProviderId | null;
}

export type DraftResult = { ok: true; draft: SearchDraft; pageRead: boolean; phone: string | null } | { ok: false; error: string };

export async function draftSearchAd(db: Queryable, encKey: string, who: { userId: string; company: { id: string; name: string } }, x: DraftInput): Promise<DraftResult> {
  const [page, queries] = await Promise.all([readSitePage(x.link), soon(knownQueries(db, who.company.id), 12_000, [])]);
  if (!page && !x.what && x.own.length === 0) return { ok: false, error: "The page did not open. Check the address, or write what you want to advertise." };
  const t = x.targeting;
  const facts: DraftFacts = {
    company: who.company.name,
    site: x.link,
    what: x.what,
    own: x.own,
    audience: x.audience,
    place: t.area === "custom" ? t.places.slice(0, 5).map((p) => p.q).join("; ") + (t.places.length > 5 ? ` and ${t.places.length - 5} more places` : "") : t.area === "la_radius" || t.area === "los_angeles" ? "Los Angeles, CA" : AREAS[t.area].label,
    // A typed "Glendale, CA" is a city; a state, ZIP code or country is not a word people add to a search.
    // With many cities the words would name only the first ones, so they name none.
    local: t.area === "la_radius" || t.area === "los_angeles" || (t.area === "custom" && t.places.length <= 3 && t.places.some((p) => /^[^,\d]+,/.test(p.q))),
    near: x.near,
    goal: x.goal,
    language: x.language,
    explainIn: x.locale === "ru" ? "Russian" : (LOCALES.find((l) => l.code === x.locale)?.label ?? "English"),
    page,
    queries,
  };
  if (!x.provider) {
    if (!x.what && x.own.length === 0) return { ok: false, error: "Write what you want to advertise: without AI the words are made from it." };
    const draft = simpleDraft(facts);
    return draft ? { ok: true, draft: withOwnPhrases(draft, x.own), pageRead: Boolean(page), phone: page?.phone ?? null } : { ok: false, error: "Write the service shorter, for example: AC repair." };
  }
  const r = await askAi(db, encKey, who.userId, x.provider, searchPrompt(facts));
  if (!r.ok) return { ok: false, error: r.message };
  const draft = parseSearchDraft(r.text);
  return draft ? { ok: true, draft: withOwnPhrases(draft, x.own), pageRead: Boolean(page), phone: page?.phone ?? null } : { ok: false, error: "The AI did not answer in the expected form. Please try again." };
}

export interface SearchCampaignInput {
  account: StudioAccountRow;
  goal: SearchGoal;
  link: string;
  phone: string | null;
  budget: number;
  /** YYYY-MM-DD or "". */
  end: string;
  targeting: Targeting;
  plan: SearchPlan;
}

/** The end of the chosen last day; null: no last day. */
export function lastMoment(day: string, start: Date, tz: string): Date | null {
  if (!day) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new PlaceError("The end date does not look right.");
  const end = zonedTimeToUtc(day, "23:59", tz);
  if (end.getTime() <= start.getTime() + 3600_000) throw new PlaceError("The end date must be after the start date.");
  return end;
}

/** Saves a checked plan; the background work then builds it on Google or Bing, switched off. */
export async function insertSearchCampaign(db: Queryable, ctx: PlaceContext, x: SearchCampaignInput): Promise<string> {
  const rl = await db.query<{ ok: boolean }>("select private.rate_limit_hit($1, 50, 86400) as ok", [`studio-campaign:${ctx.company.id}`]);
  if (!rl.rows[0]?.ok) throw new PlaceError("Too many new campaigns today for this company.");
  const start = new Date(Date.now() + 60_000);
  const end = lastMoment(x.end, start, ctx.company.timezone);
  const currency = typeof x.account.details.currency === "string" ? x.account.details.currency : null;
  const t = x.targeting;
  const r = await db.query<{ id: string }>(
    `insert into public.studio_campaigns (workspace_id, company_id, account_id, name, goal, media_ids, link_url, phone, daily_budget, currency, start_at, end_at, area, targeting, search, created_by)
     values ($1, $2, $3, $4, $5, '{}', $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) returning id`,
    [
      ctx.company.workspace_id, ctx.company.id, x.account.id, `Search · ${x.plan.groups.map((g) => g.name).join(", ")}`.slice(0, 120), x.goal, x.link, x.phone, x.budget, currency,
      start.toISOString(), end?.toISOString() ?? null, JSON.stringify({ id: t.area, radius_miles: t.radiusMiles }), JSON.stringify(t), JSON.stringify(x.plan), ctx.userId,
    ],
  );
  return r.rows[0]!.id;
}

export async function searchCampaignStats(db: Queryable, companyId: string, c: Pick<CampaignItem, "account_id" | "search_ref" | "created_at">): Promise<SearchStats> {
  const cfg = await loadConfigWithKeys();
  const account = await usableAccount(db, cfg, companyId, c.account_id);
  if (account.platform === "microsoft_ads") return microsoftSearchStats(fetch, microsoftAdsCfg(cfg), account, c.search_ref!, new Date(c.created_at).toISOString().slice(0, 10));
  return searchStats(fetch, googleAdsCfg(cfg), account, c.search_ref!);
}

export async function accountClickPrice(db: Queryable, companyId: string, accountId: string): Promise<OwnPrice | null> {
  const cfg = await loadConfigWithKeys();
  return ownClickPrice(fetch, googleAdsCfg(cfg), await usableAccount(db, cfg, companyId, accountId));
}

export async function checkTypedPlaces(db: Queryable, companyId: string, accountId: string, typed: string[], circles = true): Promise<PlacesCheck> {
  const cfg = await loadConfigWithKeys();
  const account = await usableAccount(db, cfg, companyId, accountId);
  return account.platform === "microsoft_ads" ? checkMicrosoftPlaces(fetch, microsoftAdsCfg(cfg), account, typed, circles) : checkPlaces(fetch, googleAdsCfg(cfg), account, typed, circles);
}
