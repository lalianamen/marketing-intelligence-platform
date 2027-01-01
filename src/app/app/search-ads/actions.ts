"use server";

import { redirect } from "next/navigation";
import { getManageContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { getLocale } from "@/server/i18n";
import { loadConfig } from "@/server/config";
import { listingAiProviders } from "@/server/listingAi";
import { listStudioAccounts } from "@/server/studio/accounts";
import { kickStudio, listCampaigns } from "@/server/studio/data";
import { createSearchAd, EXPIRED, no, readLink, readSearchAd, readWhere, saveSearchAd, searchAccount, type Created, type CreateRequest, type Failed, type WhereForm } from "@/server/studio/createSearchAd";
import { changeSearchAd, type ChangeRequest } from "@/server/studio/changeSearchAd";
import { checkSearchAd, type AdCheck } from "@/server/studio/adCheck";
import { StudioError } from "@/server/studio/http";
import type { OwnPrice } from "@/lib/studio/clickPrice";
import { accountClickPrice, checkTypedPlaces, draftSearchAd } from "@/server/studio/searchAds";
import type { PlacesCheck } from "@/server/studio/googleSearch";
import { forBing, isSearchGoal, isSearchLanguage, isSearchPlatform, LIMITS, ownPhrases, type SearchDraft } from "@/lib/studio/searchAds";
import { targetingFromStored } from "@/lib/studio/targeting";

// Search ads on Google and Bing: the assistant's draft, saving the checked ad (built switched off) and
// repeating a Google ad in Bing.
// Only people who manage the company; every value from the browser is read again here.

export type { WhereForm };

export interface DraftRequest {
  link: string;
  what: string;
  own: string;
  goal: string;
  language: string;
  provider: string;
  where: WhereForm;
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

export async function createSearchAdAction(x: CreateRequest): Promise<Failed> {
  const ctx = await getManageContext("studio");
  return open(await createSearchAd({ company: ctx.company, userId: ctx.userId }, x));
}

/** Changes an ad that already exists. On success opens the page with a word on what was done. */
export async function changeSearchAdAction(x: ChangeRequest): Promise<Failed> {
  const ctx = await getManageContext("studio");
  const r = await changeSearchAd({ company: ctx.company, userId: ctx.userId }, x);
  if (!r.ok) return r;
  if (r.done === "building") kickStudio();
  redirect(`/app/search-ads?${r.platform === "microsoft_ads" ? "on=bing&" : ""}${r.done === "building" ? "created=1" : `changed=${r.done === "none" ? "0" : "1"}`}`);
}

/** Before an ad is made or changed: do the words, the places and the page fit each other? Advice, never a stop. */
export async function checkSearchAdAction(x: CreateRequest & { provider: string }): Promise<{ ok: true; check: AdCheck } | Failed> {
  const ctx = await getManageContext("studio");
  const db = getPool();
  const cfg = loadConfig();
  if (!cfg.tokenEncryptionKey) return no("Ad Studio is not set up on this server");
  const account = await searchAccount(ctx.company.id, x.account);
  if (!account.ok) return account;
  const ad = readSearchAd(account.account.platform, x);
  if (!ad.ok) return ad;
  const rl = await db.query<{ ok: boolean }>("select private.rate_limit_hit($1, 40, 3600) as ok", [`search-check:${ctx.userId}`]);
  const ai = rl.rows[0]?.ok ? await listingAiProviders(db, ctx.userId) : [];
  return { ok: true, check: await checkSearchAd(db, cfg.tokenEncryptionKey, { userId: ctx.userId, company: ctx.company }, { ad: ad.value, provider: ai.find((p) => p.id === x.provider)?.id ?? ai[0]?.id ?? null, locale: await getLocale() }) };
}

/** A saved ad: starts building it and opens the page with it on top. */
function open(r: Created | Failed): Failed {
  if (!r.ok) return r;
  kickStudio();
  redirect(`/app/search-ads?${r.platform === "microsoft_ads" ? "on=bing&" : ""}created=1`);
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
  return open(await saveSearchAd({ company: ctx.company, userId: ctx.userId }, account, { goal, plan, link: c.link_url, phone: c.phone, budget: x.budget, end: x.end, targeting: targetingFromStored(c.area, c.targeting) }));
}
