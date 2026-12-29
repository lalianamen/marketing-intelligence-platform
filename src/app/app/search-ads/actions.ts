"use server";

import { redirect } from "next/navigation";
import { getManageContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { getLocale } from "@/server/i18n";
import { loadConfig } from "@/server/config";
import { listingAiProviders } from "@/server/listingAi";
import { listStudioAccounts, type StudioAccountRow } from "@/server/studio/accounts";
import { kickStudio, listCampaigns } from "@/server/studio/data";
import { adLink, adPhone, PlaceError } from "@/server/studio/place";
import { StudioError } from "@/server/studio/http";
import type { OwnPrice } from "@/lib/studio/clickPrice";
import { accountClickPrice, checkTypedPlaces, draftSearchAd, insertSearchCampaign } from "@/server/studio/searchAds";
import type { PlacesCheck } from "@/server/studio/googleSearch";
import { forBing, isSearchGoal, isSearchLanguage, isSearchPlatform, LIMITS, ownPhrases, readPlan, type Problem, type SearchDraft, type SearchGoal, type SearchPlan } from "@/lib/studio/searchAds";
import { fineOf } from "@/lib/studio/searchFine";
import { parseTargeting, targetingFromStored, type Targeting } from "@/lib/studio/targeting";

// Search ads on Google and Bing: the assistant's draft, saving the checked ad (built switched off) and
// repeating a Google ad in Bing.
// Only people who manage the company; every value from the browser is read again here.

export interface WhereForm {
  area: string;
  places: string;
  radius: string;
  hours: boolean;
  days: number[];
  fromHour: number;
  toHour: number;
}

export interface DraftRequest {
  link: string;
  what: string;
  own: string;
  goal: string;
  language: string;
  provider: string;
  where: WhereForm;
}

export interface CreateRequest {
  account: string;
  link: string;
  goal: string;
  phone: string;
  budget: string;
  end: string;
  where: WhereForm;
  plan: unknown;
}

const EXPIRED = "The Google Ads sign-in expired. Connect it again in Connectors.";
type Failed = { ok: false; problem: Problem };
const no = (text: string): Failed => ({ ok: false, problem: { text } });

function readWhere(w: WhereForm): { ok: true; value: Targeting } | { ok: false; error: string } {
  return parseTargeting({
    area: String(w?.area ?? ""), places: String(w?.places ?? "").slice(0, 4000), radius: String(w?.radius ?? ""), ageMin: "", ageMax: "", gender: "", languages: [], devices: "", placementMode: "auto", placements: [],
    scheduleMode: w?.hours ? "hours" : "", days: Array.isArray(w?.days) ? w.days.map(String) : [], fromHour: String(w?.fromHour ?? ""), toHour: String(w?.toHour ?? ""),
  });
}

function readLink(typed: unknown): { link: string } | Failed {
  try {
    const link = adLink(String(typed ?? "").slice(0, 400));
    return link ? { link } : no("Add the website address the ad opens.");
  } catch (err) {
    if (err instanceof PlaceError) return no(err.message);
    throw err;
  }
}

export async function draftSearchAdAction(x: DraftRequest): Promise<{ ok: true; draft: SearchDraft; pageRead: boolean; phone: string | null } | Failed> {
  const ctx = await getManageContext("studio");
  const db = getPool();
  const cfg = loadConfig();
  if (!cfg.tokenEncryptionKey) return no("Ad Studio is not set up on this server");
  const link = readLink(x.link);
  if (!("link" in link)) return link;
  if (!isSearchGoal(x.goal)) return no("Choose what the ad should bring.");
  const where = readWhere(x.where);
  if (!where.ok) return no(where.error);
  const own = ownPhrases(String(x.own ?? "").slice(0, 10_000));
  if (own.phrases.length > LIMITS.own) return { ok: false, problem: { text: "At most {n} phrases of your own.", vars: { n: LIMITS.own } } };
  const rl = await db.query<{ ok: boolean }>("select private.rate_limit_hit($1, 30, 3600) as ok", [`search-draft:${ctx.userId}`]);
  if (!rl.rows[0]?.ok) return no("Too many attempts. Please try again later.");
  const ai = await listingAiProviders(db, ctx.userId);
  const provider = ai.find((p) => p.id === x.provider)?.id ?? ai[0]?.id ?? null;
  const r = await draftSearchAd(db, cfg.tokenEncryptionKey, { userId: ctx.userId, company: ctx.company }, {
    link: link.link, what: String(x.what ?? "").replace(/\s+/g, " ").trim().slice(0, 1000), own: own.phrases, targeting: where.value, goal: x.goal,
    language: provider && isSearchLanguage(x.language) ? x.language : "en", locale: await getLocale(), provider,
  });
  return r.ok ? r : no(r.error);
}

/** The account's own price of a click, for the forecast; null when there is none or Google does not answer. */
export async function ownClickPriceAction(accountId: string): Promise<OwnPrice | null> {
  const ctx = await getManageContext("studio");
  const db = getPool();
  const account = (await listStudioAccounts(db, ctx.company.id)).find((a) => a.id === accountId && a.platform === "google_ads" && a.status === "connected");
  if (!account) return null;
  // Every open of the form asks once; the daily number of requests to Google is limited.
  const rl = await db.query<{ ok: boolean }>("select private.rate_limit_hit($1, 60, 3600) as ok", [`search-price:${ctx.userId}`]);
  if (!rl.rows[0]?.ok) return null;
  try {
    return await accountClickPrice(db, ctx.company.id, account.id);
  } catch (err) {
    if (err instanceof StudioError) return null;
    throw err;
  }
}

/** Which of the typed places Google (or Bing) knows, shown under the list while the person types. null: nothing to say now. */
export async function checkPlacesAction(accountId: string, w: WhereForm): Promise<{ ok: true; check: PlacesCheck } | Failed | null> {
  const ctx = await getManageContext("studio");
  const db = getPool();
  const where = readWhere(w);
  if (!where.ok) return no(where.error);
  const account = (await listStudioAccounts(db, ctx.company.id)).find((a) => a.id === accountId && isSearchPlatform(a.platform) && a.status === "connected");
  if (!account) return null;
  const rl = await db.query<{ ok: boolean }>("select private.rate_limit_hit($1, 120, 3600) as ok", [`search-places:${ctx.userId}`]);
  if (!rl.rows[0]?.ok) return null;
  try {
    return { ok: true, check: await checkTypedPlaces(db, ctx.company.id, account.id, where.value.places.map((p) => p.q)) };
  } catch (err) {
    if (err instanceof StudioError) return null;
    throw err;
  }
}

/** Typed places Google does not know. Google not answering is no reason to stop: the build looks them up again. */
async function unknownPlaces(db: ReturnType<typeof getPool>, companyId: string, accountId: string, where: string[], exclude: string[]): Promise<string[]> {
  try {
    const [a, b] = await Promise.all([where.length ? checkTypedPlaces(db, companyId, accountId, where) : null, exclude.length ? checkTypedPlaces(db, companyId, accountId, exclude, false) : null]);
    return [...(a?.missing ?? []), ...(b?.missing ?? [])];
  } catch (err) {
    if (err instanceof StudioError) return [];
    throw err;
  }
}

export async function createSearchAdAction(x: CreateRequest): Promise<Failed> {
  const ctx = await getManageContext("studio");
  const db = getPool();
  const account = (await listStudioAccounts(db, ctx.company.id)).find((a) => a.id === x.account && isSearchPlatform(a.platform));
  if (!account) return no("Choose the ad account.");
  if (account.status === "expired") return no(EXPIRED);
  if (!isSearchGoal(x.goal)) return no("Choose what the ad should bring.");
  const link = readLink(x.link);
  if (!("link" in link)) return link;
  const phone = adPhone(String(x.phone ?? ""));
  // The call button takes US numbers (see callNumber); anything else would fail later on Google.
  if (phone && !/^\+1\d{10}$/.test(phone)) return no("The phone does not look right. Example: +1 213 555 0100.");
  if (x.goal === "calls" && !phone) return no("Add the phone number people should call, e.g. +1 213 555 0100.");
  const where = readWhere(x.where);
  if (!where.ok) return no(where.error);
  const plan = readPlan(x.plan);
  if (!plan.ok) return plan;
  if (plan.value.maxClick && x.goal === "conversions") plan.value.maxClick = null;
  if (plan.value.fine && x.goal !== "conversions") plan.value.fine.resultPrice = null;
  const ad = account.platform === "microsoft_ads" ? forBing(x.goal, plan.value) : { goal: x.goal, plan: plan.value };
  return save({ company: ctx.company, userId: ctx.userId }, account, { ...ad, link: link.link, phone, budget: x.budget, end: x.end, targeting: where.value });
}

export interface RepeatRequest {
  /** The Microsoft Ads account. */
  account: string;
  /** The Google Search ad to repeat. */
  campaign: string;
  budget: string;
  end: string;
}

/** The same words, texts and places as in a Google Search ad, as a new ad on Bing (switched off). */
export async function repeatInBingAction(x: RepeatRequest): Promise<Failed> {
  const ctx = await getManageContext("studio");
  const db = getPool();
  const account = (await listStudioAccounts(db, ctx.company.id)).find((a) => a.id === x.account && a.platform === "microsoft_ads");
  if (!account) return no("Choose the ad account.");
  if (account.status === "expired") return no(EXPIRED);
  const c = (await listCampaigns(db, ctx.company.id)).find((a) => a.id === x.campaign && a.search && a.platform === "google_ads");
  if (!c?.search || !c.link_url || !isSearchGoal(c.goal)) return no("Choose the ad to repeat.");
  const { goal, plan } = forBing(c.goal, c.search);
  return save({ company: ctx.company, userId: ctx.userId }, account, { goal, plan, link: c.link_url, phone: c.phone, budget: x.budget, end: x.end, targeting: targetingFromStored(c.area, c.targeting) });
}

/** The last checks, the same for a new and a repeated ad. On success opens the page with the new ad on top. */
async function save(
  ctx: { company: Awaited<ReturnType<typeof getManageContext>>["company"]; userId: string },
  account: StudioAccountRow,
  x: { goal: SearchGoal; plan: SearchPlan; link: string; phone: string | null; budget: string; end: string; targeting: Targeting },
): Promise<Failed> {
  const db = getPool();
  const budget = Math.round(Number(String(x.budget ?? "").replace(",", ".")) * 100) / 100;
  if (!(budget >= 1 && budget <= 100000)) return no("Set a daily budget (at least 1).");
  if (x.plan.maxClick && x.plan.maxClick > budget) return no("The price limit is higher than the budget for one day. Raise the budget or lower the limit.");
  const typed = x.targeting.area === "custom" ? x.targeting.places.map((p) => p.q) : [];
  const unknown = await unknownPlaces(db, ctx.company.id, account.id, typed, fineOf(x.plan).exclude);
  if (unknown.length) return { ok: false, problem: { text: "Google does not know these places: {list}. Correct or remove them.", vars: { list: unknown.join("; ") } } };
  try {
    await insertSearchCampaign(db, ctx, { ...x, account, budget, end: String(x.end ?? "") });
  } catch (err) {
    if (err instanceof PlaceError) return no(err.message);
    throw err;
  }
  kickStudio();
  redirect(`/app/search-ads?${account.platform === "microsoft_ads" ? "on=bing&" : ""}created=1`);
}
