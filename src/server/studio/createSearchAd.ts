import "server-only";
import { getPool } from "@/server/db";
import { listStudioAccounts, type StudioAccountRow } from "./accounts";
import { StudioError } from "./http";
import { adLink, adPhone, PlaceError, type PlaceContext } from "./place";
import { checkTypedPlaces, insertSearchCampaign } from "./searchAds";
import { forBing, isSearchGoal, isSearchPlatform, readPlan, type Problem, type SearchGoal, type SearchPlan } from "@/lib/studio/searchAds";
import { fineOf } from "@/lib/studio/searchFine";
import { parseTargeting, type Targeting } from "@/lib/studio/targeting";

// Reading and checking a search ad's form and saving it switched off: one way in for every page that
// makes search ads. Nothing here talks to the browser.

type Who = PlaceContext;
/** The new ad's row; the caller starts the background work (kickStudio). */
export interface Created {
  ok: true;
  platform: string;
  id: string;
}

export interface WhereForm {
  area: string;
  places: string;
  radius: string;
  hours: boolean;
  days: number[];
  fromHour: number;
  toHour: number;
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

export const EXPIRED = "The Google Ads sign-in expired. Connect it again in Connectors.";
export type Failed = { ok: false; problem: Problem };
export const no = (text: string): Failed => ({ ok: false, problem: { text } });

export function readWhere(w: WhereForm): { ok: true; value: Targeting } | { ok: false; error: string } {
  return parseTargeting({
    area: String(w?.area ?? ""), places: String(w?.places ?? "").slice(0, 4000), radius: String(w?.radius ?? ""), ageMin: "", ageMax: "", gender: "", languages: [], devices: "", placementMode: "auto", placements: [],
    scheduleMode: w?.hours ? "hours" : "", days: Array.isArray(w?.days) ? w.days.map(String) : [], fromHour: String(w?.fromHour ?? ""), toHour: String(w?.toHour ?? ""),
  });
}

export function readLink(typed: unknown): { link: string } | Failed {
  try {
    const link = adLink(String(typed ?? "").slice(0, 400));
    return link ? { link } : no("Add the website address the ad opens.");
  } catch (err) {
    if (err instanceof PlaceError) return no(err.message);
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

/** A form that was read and checked. */
export interface ReadAd {
  goal: SearchGoal;
  plan: SearchPlan;
  link: string;
  phone: string | null;
  targeting: Targeting;
}

/** What the form says, read again and checked, for this ad account. */
export function readSearchAd(platform: string, x: CreateRequest): { ok: true; value: ReadAd } | Failed {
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
  const ad = platform === "microsoft_ads" ? forBing(x.goal, plan.value) : { goal: x.goal, plan: plan.value };
  return { ok: true, value: { goal: ad.goal, plan: ad.plan, link: link.link, phone, targeting: where.value } };
}

/** The ad account of the form, when a search ad can be made in it now. */
export async function searchAccount(companyId: string, id: string): Promise<{ ok: true; account: StudioAccountRow } | Failed> {
  const account = (await listStudioAccounts(getPool(), companyId)).find((a) => a.id === id && isSearchPlatform(a.platform));
  if (!account) return no("Choose the ad account.");
  return account.status === "expired" ? no(EXPIRED) : { ok: true, account };
}

/** The form of a new search ad: read again, checked and saved switched off. Also used by "Who do you want to reach?". */
export async function createSearchAd(ctx: Who, x: CreateRequest): Promise<Created | Failed> {
  const a = await searchAccount(ctx.company.id, x.account);
  if (!a.ok) return a;
  const ad = readSearchAd(a.account.platform, x);
  if (!ad.ok) return ad;
  return saveSearchAd(ctx, a.account, { ...ad.value, budget: x.budget, end: x.end });
}

/** Budget and places, the same for a new, a repeated and a changed ad. */
export async function lastChecks(ctx: Who, account: StudioAccountRow, x: { plan: SearchPlan; budget: string; targeting: Targeting }): Promise<{ ok: true; budget: number } | Failed> {
  const budget = Math.round(Number(String(x.budget ?? "").replace(",", ".")) * 100) / 100;
  if (!(budget >= 1 && budget <= 100000)) return no("Set a daily budget (at least 1).");
  if (x.plan.maxClick && x.plan.maxClick > budget) return no("The price limit is higher than the budget for one day. Raise the budget or lower the limit.");
  const typed = x.targeting.area === "custom" ? x.targeting.places.map((p) => p.q) : [];
  const unknown = await unknownPlaces(getPool(), ctx.company.id, account.id, typed, fineOf(x.plan).exclude);
  if (unknown.length) return { ok: false, problem: { text: "Google does not know these places: {list}. Correct or remove them.", vars: { list: unknown.join("; ") }, unknown } };
  return { ok: true, budget };
}

/** The last checks and the new ad's row. */
export async function saveSearchAd(ctx: Who, account: StudioAccountRow, x: ReadAd & { budget: string; end: string }): Promise<Created | Failed> {
  const last = await lastChecks(ctx, account, x);
  if (!last.ok) return last;
  try {
    return { ok: true, platform: account.platform, id: await insertSearchCampaign(getPool(), ctx, { ...x, account, budget: last.budget, end: String(x.end ?? "") }) };
  } catch (err) {
    if (err instanceof PlaceError) return no(err.message);
    throw err;
  }
}
