import "server-only";
import { localDate } from "@/lib/dates";
import { isSearchGoal, type SearchGoal } from "@/lib/studio/searchAds";
import { fineOf } from "@/lib/studio/searchFine";
import { fillForm, withoutSwitchedOff, type FilledForm } from "@/lib/studio/searchForm";
import { tagUrl } from "@/lib/studio/fileResults";
import { targetingFromStored } from "@/lib/studio/targeting";
import { getPool } from "../db";
import { loadConfigWithKeys } from "../platformKeys";
import { markAccountExpired, usableAccount } from "./accounts";
import { lastChecks, no, readSearchAd, searchAccount, type CreateRequest, type Failed } from "./createSearchAd";
import { listCampaigns, type CampaignItem } from "./data";
import { hasAppDatabase } from "./fileResults";
import { adsIds, checkAdsAccount, googlePlaceIds, googleTargetIds } from "./google";
import { changeOperations, livePlan, liveStamp, readLiveAd, sendChange, whereOf, type LiveSearchAd } from "./googleSearchEdit";
import { StudioError } from "./http";
import { PlaceError, type PlaceContext } from "./place";
import { googleAdsCfg } from "./platformCalls";
import { lastMoment } from "./searchAds";
import type { CampaignJob } from "./types";

// "Change" and "Make a copy" for a search ad. A built Google ad is changed in Google at once, in place.
// An ad that failed to build has nothing on the platform yet: its row is corrected and it is built again.
// A built Bing ad can only be copied: Microsoft takes no all-or-nothing change.

export interface OpenedAd {
  ok: true;
  id: string;
  account: string;
  platform: string;
  form: FilledForm;
  /** Must come back with the change: what the form showed of the ad in Google. */
  stamp: string;
  /** Copy: the numbers and words are the ones saved here, Google did not answer. */
  stale: boolean;
}

/** Can this ad be changed in place (or corrected, if it was never built)? */
export const canChange = (c: Pick<CampaignItem, "platform" | "status" | "search" | "search_ref">) =>
  Boolean(c.search) && (c.status === "failed" ? !c.search_ref : c.platform === "google_ads" && Boolean(c.search_ref) && ["active", "paused", "ended"].includes(c.status));

const GONE = "This ad is no longer in Google Ads. Make a copy to start it again.";

async function load(companyId: string, id: string): Promise<(CampaignItem & { state: Record<string, unknown> }) | null> {
  const c = (await listCampaigns(getPool(), companyId)).find((x) => x.id === id && x.search);
  if (!c) return null;
  const r = await getPool().query<{ state: Record<string, unknown> }>("select state from public.studio_campaigns where id = $1 and company_id = $2", [id, companyId]);
  return r.rows[0] ? { ...c, state: r.rows[0].state ?? {} } : null;
}

const stored = (c: CampaignItem) => ({ goal: (isSearchGoal(c.goal) ? c.goal : "traffic") as SearchGoal, link: c.link_url ?? "", phone: c.phone, targeting: targetingFromStored(c.area, c.targeting) });

async function google(companyId: string, accountId: string) {
  const cfg = await loadConfigWithKeys();
  try {
    return { ads: googleAdsCfg(cfg), account: await usableAccount(getPool(), cfg, companyId, accountId) };
  } catch (err) {
    if (err instanceof StudioError && err.kind === "auth") await markAccountExpired(getPool(), accountId, err.message);
    throw err;
  }
}

export async function openSearchAd(company: { id: string; timezone: string }, id: string, mode: "edit" | "copy"): Promise<OpenedAd | Failed> {
  const c = await load(company.id, id);
  if (!c?.search || (mode === "edit" && !canChange(c))) return no("This ad cannot be changed here.");
  const s = stored(c);
  const today = localDate(new Date(), company.timezone);
  const savedEnd = c.end_at ? localDate(new Date(c.end_at), company.timezone) : "";
  const future = (d: string) => (d >= today ? d : "");
  let live: LiveSearchAd | null = null;
  let stale = false;
  if (c.platform === "google_ads" && c.search_ref) {
    try {
      const g = await google(company.id, c.account_id);
      live = await readLiveAd(fetch, g.ads, g.account, c.search_ref);
      if (!live && mode === "edit") return no(GONE);
    } catch (err) {
      if (!(err instanceof StudioError)) throw err;
      if (mode === "edit") return no(err.message);
      stale = true;
    }
  }
  const now = live && live.groups.length > 0 ? livePlan(live, c.search) : null;
  const plan = now?.plan ?? c.search;
  return {
    ok: true, id: c.id, account: c.account_id, platform: c.platform, stale, stamp: live ? liveStamp(live) : "",
    form: fillForm({
      ...s,
      plan: mode === "copy" ? withoutSwitchedOff(plan, c.state.advice) : plan,
      phone: live ? (live.phone?.number ?? null) : s.phone,
      budget: live?.budget.amount || Number(c.daily_budget),
      end: future(live ? (live.end ?? "") : savedEnd),
      refs: mode === "edit" ? now?.refs : undefined,
    }),
  };
}

export interface ChangeRequest extends CreateRequest {
  campaign: string;
  stamp: string;
}

/** building: the corrected ad has to be built (kickStudio); none: nothing was different. */
export async function changeSearchAd(ctx: PlaceContext, x: ChangeRequest): Promise<{ ok: true; platform: string; done: "changed" | "building" | "none" } | Failed> {
  const db = getPool();
  const c = await load(ctx.company.id, String(x.campaign ?? ""));
  if (!c?.search || !canChange(c)) return no("This ad cannot be changed here.");
  const a = await searchAccount(ctx.company.id, c.account_id);
  if (!a.ok) return a;
  const read = readSearchAd(c.platform, x);
  if (!read.ok) return read;
  const ad = read.value;
  const last = await lastChecks(ctx, a.account, { ...ad, budget: x.budget });
  if (!last.ok) return last;
  const day = String(x.end ?? "");
  let end: Date | null;
  try {
    end = lastMoment(day, new Date(), ctx.company.timezone);
  } catch (err) {
    if (err instanceof PlaceError) return no(err.message);
    throw err;
  }
  const row = [c.id, ctx.company.id, ad.goal, ad.link, ad.phone, last.budget, end?.toISOString() ?? null, JSON.stringify({ id: ad.targeting.area, radius_miles: ad.targeting.radiusMiles }), JSON.stringify(ad.targeting), JSON.stringify(ad.plan)];
  const columns = "goal = $3, link_url = $4, phone = $5, daily_budget = $6, end_at = $7, area = $8, targeting = $9, search = $10, error = null, updated_at = now()";
  const log = () =>
    db.query(
      `insert into public.audit_logs (workspace_id, company_id, actor_user_id, action, target_type, target_id, metadata) values ($1, $2, $3, 'studio.campaign_changed', 'studio_campaign', $4, '{}')`,
      [ctx.company.workspace_id, ctx.company.id, ctx.userId, c.id],
    );

  if (c.status === "failed") {
    // Never built: the corrected ad simply goes to be built again, as a new one starting now.
    const r = await db.query(
      `update public.studio_campaigns set ${columns}, name = $11, start_at = now() + interval '1 minute', status = 'creating', attempts = 0, next_attempt_at = now(), lease_until = null
        where id = $1 and company_id = $2 and status = 'failed' and not (state ? 'building')`,
      [...row, `Search · ${ad.plan.groups.map((g) => g.name).join(", ")}`.slice(0, 120)],
    );
    if (!r.rowCount) return no("This ad cannot be changed here.");
    await log();
    return { ok: true, platform: c.platform, done: "building" };
  }

  let changed: boolean;
  let tagged: string | null;
  try {
    const g = await google(ctx.company.id, c.account_id);
    const live = await readLiveAd(fetch, g.ads, g.account, c.search_ref!);
    if (!live) return no(GONE);
    if (liveStamp(live) !== x.stamp) return no("The ad was changed in Google Ads while this page was open. Open “Change” again to see it as it is now.");
    const s = stored(c);
    const was = livePlan(live, c.search);
    const { cid, login } = adsIds(g.account.external_id);
    const fine = fineOf(ad.plan);
    const place = JSON.stringify(whereOf(s.targeting)) !== JSON.stringify(whereOf(ad.targeting));
    const sent = (x.plan as { groups?: { ref?: unknown }[] } | null)?.groups ?? [];
    const refs = ad.plan.groups.map((_, i) => (was.refs.includes(String(sent[i]?.ref)) ? String(sent[i]!.ref) : null));
    if (new Set(refs.filter(Boolean)).size !== refs.filter(Boolean).length) return no("Something went wrong. Please try again.");
    // Asks for counted actions only when the ad newly goes for sign-ups; always tells the last day in Google's time zone.
    const job = { account: g.account, campaign: { search: ad.plan, goal: ad.goal === s.goal ? "traffic" : ad.goal, startAt: new Date(), endAt: end, budgetType: "daily", dailyBudget: last.budget } } as unknown as CampaignJob;
    const [dates, ids, exclude] = await Promise.all([
      checkAdsAccount(fetch, g.ads, job, cid, login),
      place ? googleTargetIds(fetch, g.ads, g.account.token, cid, { ...ad.targeting, languages: [] }, login) : { places: [], circles: [], languages: [] },
      JSON.stringify(fineOf(c.search).exclude) !== JSON.stringify(fine.exclude) ? googlePlaceIds(fetch, g.ads, g.account.token, cid, fine.exclude, login) : [],
    ]);
    tagged = tagUrl(ad.link, c.platform, c.id, { paid: true, src: await hasAppDatabase(db, ctx.company.id) });
    const ops = changeOperations(g.account.external_id, live, {
      was: { ...s, plan: was.plan }, next: { ...ad, budget: last.budget }, refs,
      // The same day in the form stays the same day in Google.
      end: day && day === live.end ? live.end : dates.end,
      finalUrl: tagged ?? ad.link, ids: { ...ids, exclude },
    });
    changed = ops.length > 0;
    if (changed) await sendChange(fetch, g.ads, g.account, ops);
  } catch (err) {
    if (err instanceof StudioError) return no(err.message);
    throw err;
  }
  // An ad past its last day was switched off; with a new day it waits for "Switch on".
  await db.query(
    `update public.studio_campaigns set ${columns}, status = case when status = 'ended' then 'paused' else status end, state = case when $11::boolean then state || jsonb_build_object('tracked', $12::boolean) else state end
      where id = $1 and company_id = $2`,
    [...row, ad.link !== c.link_url, Boolean(tagged)],
  );
  if (changed) await log();
  return { ok: true, platform: c.platform, done: changed ? "changed" : "none" };
}
