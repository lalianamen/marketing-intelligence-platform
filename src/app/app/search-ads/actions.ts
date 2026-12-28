"use server";

import { redirect } from "next/navigation";
import { getManageContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { getLocale } from "@/server/i18n";
import { loadConfig } from "@/server/config";
import { listingAiProviders } from "@/server/listingAi";
import { listStudioAccounts } from "@/server/studio/accounts";
import { kickStudio } from "@/server/studio/data";
import { adLink, adPhone, PlaceError } from "@/server/studio/place";
import { draftSearchAd, insertSearchCampaign } from "@/server/studio/searchAds";
import { isSearchGoal, isSearchLanguage, readPlan, type Problem, type SearchDraft } from "@/lib/studio/searchAds";
import { parseTargeting, type Targeting } from "@/lib/studio/targeting";

// Google Search ads: the assistant's draft, and saving the checked ad (built on Google switched off).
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
  const rl = await db.query<{ ok: boolean }>("select private.rate_limit_hit($1, 30, 3600) as ok", [`search-draft:${ctx.userId}`]);
  if (!rl.rows[0]?.ok) return no("Too many attempts. Please try again later.");
  const ai = await listingAiProviders(db, ctx.userId);
  const provider = ai.find((p) => p.id === x.provider)?.id ?? ai[0]?.id ?? null;
  const r = await draftSearchAd(db, cfg.tokenEncryptionKey, { userId: ctx.userId, company: ctx.company }, {
    link: link.link, what: String(x.what ?? "").replace(/\s+/g, " ").trim().slice(0, 500), targeting: where.value, goal: x.goal,
    language: provider && isSearchLanguage(x.language) ? x.language : "en", locale: await getLocale(), provider,
  });
  return r.ok ? r : no(r.error);
}

export async function createSearchAdAction(x: CreateRequest): Promise<Failed> {
  const ctx = await getManageContext("studio");
  const db = getPool();
  const account = (await listStudioAccounts(db, ctx.company.id)).find((a) => a.id === x.account && a.platform === "google_ads");
  if (!account) return no("Choose the ad account.");
  if (account.status === "expired") return no("The Google Ads sign-in expired. Connect it again in Connectors.");
  if (!isSearchGoal(x.goal)) return no("Choose what the ad should bring.");
  const link = readLink(x.link);
  if (!("link" in link)) return link;
  const phone = adPhone(String(x.phone ?? ""));
  // The call button takes US numbers (see callNumber); anything else would fail later on Google.
  if (phone && !/^\+1\d{10}$/.test(phone)) return no("The phone does not look right. Example: +1 213 555 0100.");
  if (x.goal === "calls" && !phone) return no("Add the phone number people should call, e.g. +1 213 555 0100.");
  const budget = Math.round(Number(String(x.budget ?? "").replace(",", ".")) * 100) / 100;
  if (!(budget >= 1 && budget <= 100000)) return no("Set a daily budget (at least 1).");
  const where = readWhere(x.where);
  if (!where.ok) return no(where.error);
  const plan = readPlan(x.plan);
  if (!plan.ok) return plan;
  if (plan.value.maxClick && x.goal === "conversions") plan.value.maxClick = null;
  if (plan.value.maxClick && plan.value.maxClick > budget) return no("The price limit is higher than the budget for one day. Raise the budget or lower the limit.");
  try {
    await insertSearchCampaign(db, { company: ctx.company, userId: ctx.userId }, { account, goal: x.goal, link: link.link, phone, budget, end: String(x.end ?? ""), targeting: where.value, plan: plan.value });
  } catch (err) {
    if (err instanceof PlaceError) return no(err.message);
    throw err;
  }
  kickStudio();
  redirect("/app/search-ads?created=1");
}
