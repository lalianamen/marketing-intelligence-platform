import "server-only";
import { publishedOnYouTube, youtubeWait } from "./youtubeVideo";
import type { Queryable } from "../db";
import { zonedTimeToUtc } from "@/lib/dates";
import { googleAdOptions, metaAdProblem, type AdOptions } from "@/lib/studio/adOptions";
import { siteHost } from "@/lib/studio/fileResults";
import { cleanOptions, type PostOptions } from "@/lib/studio/postOptions";
import { targetingProblems, type AdPlatform, type BudgetType, type Targeting } from "@/lib/studio/targeting";
import { X_MAX, xLength } from "@/lib/studio/xText";
import { AD_PLATFORMS, GOALS, goalOpensSite, fileProblem, mediaProblem, PLATFORMS, PUBLISH_PLATFORMS, type CampaignGoal, type StudioPlatform } from "@/lib/studio/platforms";
import { listStudioAccounts, saveAccountDefaults, type StudioAccountRow } from "./accounts";

// Placing one library file: a post on the ticked pages and/or a paid campaign on each ticked ad
// account. Everything is checked first; nothing is saved unless all of it is right.

export class PlaceError extends Error {}

export interface PlaceContext {
  company: { id: string; workspace_id: string; timezone: string };
  userId: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = (msg: string): never => {
  throw new PlaceError(msg);
};

export const uuids = (values: unknown[]) => [...new Set(values.map(String).filter((x) => UUID.test(x)))];

// ---------------------------------------------------------------------------
// Post
// ---------------------------------------------------------------------------

export interface PostInput {
  mediaIds: string[];
  accountIds: string[];
  caption: string;
  title: string;
  /** "now", or a local "YYYY-MM-DDTHH:MM" in the company's time zone. */
  when: string;
  /** Each channel's own settings from its gear (raw form fields). */
  options?: Record<string, Record<string, unknown>>;
  /** Channels whose gear settings should also become their defaults. */
  saveDefaults?: string[];
}

export interface PostPlan {
  mediaIds: string[];
  accounts: StudioAccountRow[];
  options: Record<string, PostOptions>;
  saveDefaults: string[];
  caption: string;
  title: string;
  at: Date;
}

export function whenToDate(when: string, tz: string): Date {
  if (when === "now" || !when) return new Date();
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(when);
  if (!m) return fail("Choose the date and time to publish.");
  try {
    return zonedTimeToUtc(m[1]!, m[2]!, tz);
  } catch {
    return fail("Choose the date and time to publish.");
  }
}

export async function checkPost(db: Queryable, ctx: PlaceContext, input: PostInput, all?: StudioAccountRow[]): Promise<PostPlan> {
  const { mediaIds, accountIds } = input;
  const caption = input.caption.trim().slice(0, 5000);
  const title = input.title.trim().slice(0, 100);
  if (mediaIds.length === 0) fail("Choose at least one picture or video.");
  if (mediaIds.length > 10) fail("At most 10 files in one post.");
  if (accountIds.length === 0) fail("Tick where to publish.");
  const media = (await db.query<{ id: string; kind: "image" | "video"; size_bytes: number; width: number | null; height: number | null; duration_sec: number | null }>(
    `select id, kind, size_bytes, width, height, duration_sec from public.studio_media where company_id = $1 and id = any($2::uuid[]) and status = 'ready'`,
    [ctx.company.id, mediaIds],
  )).rows;
  if (media.length !== mediaIds.length) fail("A chosen file is no longer in the library.");
  const kinds = mediaIds.map((id) => media.find((m) => m.id === id)!.kind);
  const accounts = (all ?? (await listStudioAccounts(db, ctx.company.id))).filter((a) => accountIds.includes(a.id));
  if (accounts.length !== accountIds.length) fail("A chosen account is no longer connected.");
  const options: Record<string, PostOptions> = {};
  for (const a of accounts) {
    if (!(PUBLISH_PLATFORMS as readonly string[]).includes(a.platform)) fail(`${a.name} is an ad account; tick it under Ads.`);
    if (a.status === "expired") fail(`${a.name}: the sign-in expired. Connect it again in Connectors.`);
    const problem = mediaProblem(a.platform, kinds) ?? media.map((m) => fileProblem(a.platform, m)).find(Boolean);
    if (problem) fail(problem);
    const o = cleanOptions(a.platform, input.options?.[a.id] ?? {});
    options[a.id] = o;
    const text = o.caption ?? caption;
    if (a.platform === "x_twitter") {
      if (xLength(text) > X_MAX) fail("X takes up to 280 characters. Write a shorter text for X under its tick.");
    } else if (text.length > PLATFORMS[a.platform].maxCaption) fail(`${PLATFORMS[a.platform].label}: the text is longer than ${PLATFORMS[a.platform].maxCaption} characters.`);
    if (a.platform === "google_business") {
      const post = kinds[0] === "image" && o.googleWhere !== "gallery";
      if (post && o.googleWhere === "post" && !text.trim()) fail("Google Business Profile: a post needs a text.");
      if (post && o.googleButton && !["NONE", "CALL"].includes(o.googleButton) && !siteHost(o.googleLink)) fail("Google Business Profile: add the address the button opens.");
    }
    if (a.platform === "youtube" && !(o.title ?? title)) fail("YouTube needs a title.");
  }
  const at = whenToDate(input.when, ctx.company.timezone);
  if (at.getTime() > Date.now() + 180 * 86400_000) fail("Choose a time within the next 6 months.");
  return { mediaIds, accounts, caption, title, at, options, saveDefaults: (input.saveDefaults ?? []).filter((id) => accounts.some((a) => a.id === id)) };
}

export async function insertPost(db: Queryable, ctx: PlaceContext, plan: PostPlan): Promise<string> {
  const rl = await db.query<{ ok: boolean }>("select private.rate_limit_hit($1, 200, 86400) as ok", [`studio-post:${ctx.company.id}`]);
  if (!rl.rows[0]?.ok) fail("Too many posts today for this company.");
  const post = await db.query<{ id: string }>(
    `insert into public.studio_posts (workspace_id, company_id, media_ids, caption, title, scheduled_at, created_by)
     values ($1, $2, $3, $4, $5, $6, $7) returning id`,
    [ctx.company.workspace_id, ctx.company.id, plan.mediaIds, plan.caption, plan.title, plan.at.toISOString(), ctx.userId],
  );
  for (const a of plan.accounts) {
    await db.query(`insert into public.studio_post_targets (post_id, company_id, account_id, next_attempt_at, options) values ($1, $2, $3, $4, $5)`, [
      post.rows[0]!.id,
      ctx.company.id,
      a.id,
      plan.at.toISOString(),
      JSON.stringify(plan.options[a.id] ?? {}),
    ]);
    if (plan.saveDefaults.includes(a.id)) {
      // Defaults keep the channel's settings, not this post's own text.
      const keep: Record<string, unknown> = { ...(plan.options[a.id] ?? {}) };
      delete keep.caption;
      delete keep.title;
      await saveAccountDefaults(db, ctx.company.id, a.id, "post", keep);
    }
  }
  return post.rows[0]!.id;
}

// ---------------------------------------------------------------------------
// Campaign
// ---------------------------------------------------------------------------

export interface CampaignInput {
  accountId: string;
  mediaId: string;
  goal: string;
  logoId: string;
  name: string;
  headline: string;
  text: string;
  link: string;
  phone: string;
  budget: string;
  budgetType: BudgetType;
  /** Already read from the form with parseTargeting (the same for every ticked ad account). */
  targeting: Targeting;
  /** Settings only Meta has. */
  options: AdOptions;
  start: string;
  end: string;
}

export interface CampaignPlan {
  account: StudioAccountRow;
  values: unknown[];
}

/** The typed page address as https, or null when empty. */
export function adLink(typed: string): string | null {
  const s = typed.trim();
  if (!s) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error();
    return u.toString().replace(/^http:/, "https:");
  } catch {
    return fail("The website address does not look right.");
  }
}

/** The typed phone in international form (US when no country code), or null when empty. */
export function adPhone(typed: string): string | null {
  const raw = typed.replace(/[^\d+]/g, "");
  return raw ? (raw.startsWith("+") ? raw : `+1${raw.replace(/^1/, "")}`) : null;
}

export async function checkCampaign(db: Queryable, ctx: PlaceContext, input: CampaignInput, all?: StudioAccountRow[]): Promise<CampaignPlan> {
  const account = (all ?? (await listStudioAccounts(db, ctx.company.id))).find((a) => a.id === input.accountId);
  if (!account || !(AD_PLATFORMS as readonly string[]).includes(account.platform)) fail("Choose the ad account.");
  const a = account!;
  const label = PLATFORMS[a.platform as StudioPlatform].label;
  if (a.status === "expired") fail(`${a.name}: the sign-in expired. Connect it again in Connectors.`);
  const goal = input.goal as CampaignGoal;
  if (!(goal in GOALS)) fail("Choose what the ad should bring.");
  if (goal === "calls" && a.platform !== "meta_ads") fail(`${label}: phone-call ads are available on Meta only. Untick it or choose another goal.`);
  const media = (await db.query<{ id: string; kind: "image" | "video" }>(
    `select id, kind from public.studio_media where company_id = $1 and id = $2 and status = 'ready'`,
    [ctx.company.id, UUID.test(input.mediaId) ? input.mediaId : null],
  )).rows[0];
  if (!media) fail("Choose the picture or video for the ad.");
  const problem = mediaProblem(a.platform, [media!.kind]);
  if (problem) fail(problem);
  const problems = targetingProblems(a.platform as AdPlatform, label, input.targeting, input.budgetType, media!.kind, goal);
  if (problems.length) fail(problems[0]!);
  if (a.platform === "meta_ads") {
    const refused = metaAdProblem(goal, input.options, input.targeting, { hasInstagram: Boolean(a.details.instagram_id), leads: a.details.leads === true });
    if (refused) fail(refused);
  }
  if (a.platform === "google_ads" && !UUID.test(input.logoId)) fail("Google Ads needs a square logo picture.");
  const logo = UUID.test(input.logoId)
    ? (await db.query<{ id: string }>(`select id from public.studio_media where company_id = $1 and id = $2 and kind = 'image' and status = 'ready'`, [ctx.company.id, input.logoId])).rows[0]
    : undefined;
  if (UUID.test(input.logoId) && !logo) fail("The logo picture is no longer in the library.");

  const name = input.name.trim().slice(0, 150) || `Ad ${new Date().toISOString().slice(0, 10)}`;
  const headline = input.headline.trim().slice(0, 200);
  const text = input.text.trim().slice(0, 2000);
  if (text.length > PLATFORMS[a.platform as StudioPlatform].maxCaption) fail(`${label}: the ad text is longer than ${PLATFORMS[a.platform as StudioPlatform].maxCaption} characters.`);
  const link = adLink(input.link);
  if (goalOpensSite(goal) && !link) fail("Add the website address the ad opens.");
  const phone = adPhone(input.phone);
  if (goal === "calls" && !(phone && /^\+[0-9]{8,15}$/.test(phone))) fail("Add the phone number people should call, e.g. +1 213 555 0100.");
  const budget = Number(input.budget.replace(",", "."));
  if (!(budget >= 1 && budget <= 100000)) fail(input.budgetType === "total" ? "Set the budget for the whole period (at least 1)." : "Set a daily budget (at least 1).");

  const DAY = /^\d{4}-\d{2}-\d{2}$/;
  if (!DAY.test(input.start)) fail("Choose the start date.");
  const startAt = zonedTimeToUtc(input.start, "00:00", ctx.company.timezone);
  const start = startAt.getTime() < Date.now() + 5 * 60_000 ? new Date(Date.now() + 10 * 60_000) : startAt;
  let end: Date | null = null;
  if (input.end) {
    if (!DAY.test(input.end)) fail("The end date does not look right.");
    end = zonedTimeToUtc(input.end, "23:59", ctx.company.timezone);
    if (end.getTime() <= start.getTime() + 3600_000) fail("The end date must be after the start date.");
  }
  if (input.budgetType === "total" && !end) fail("A budget for the whole period needs an end date.");
  const t = input.targeting;
  return {
    account: a,
    values: [
      ctx.company.workspace_id, ctx.company.id, a.id, name, goal, [media!.id], logo?.id ?? null, headline, text, link, goal === "calls" ? phone : null,
      Math.round(budget * 100) / 100, typeof a.details.currency === "string" ? a.details.currency : null, start.toISOString(), end?.toISOString() ?? null,
      JSON.stringify({ id: t.area, radius_miles: t.radiusMiles }), ctx.userId, JSON.stringify(t), input.budgetType, JSON.stringify(a.platform === "meta_ads" ? input.options : a.platform === "google_ads" ? googleAdOptions(input.options) : {}),
    ],
  };
}

/** Google shows a video only from YouTube: it is already there, on its way, or being published in the same go. */
export async function checkGoogleVideo(db: Queryable, ctx: PlaceContext, mediaId: string, post: PostPlan | null): Promise<void> {
  const file = (await db.query<{ kind: string }>(`select kind from public.studio_media where company_id = $1 and id = $2`, [ctx.company.id, mediaId])).rows[0];
  if (file?.kind !== "video") return;
  const now = post?.accounts.filter((a) => a.platform === "youtube") ?? [];
  if (now.some((a) => post!.options[a.id]?.privacy !== "private")) return;
  if ((await publishedOnYouTube(db, ctx.company.id, [mediaId]))[mediaId] || (await youtubeWait(db, ctx.company.id, mediaId)) !== null) return;
  if (now.length) fail("Google cannot show a private video. In the YouTube settings choose Public or Unlisted.");
  fail("This video is not on your YouTube channel yet. Tick YouTube too: the video goes there first, then the ad is built by itself.");
}

/** publish: the person confirmed the amount, so the ad is switched on by itself once it is built. */
export async function insertCampaign(db: Queryable, ctx: PlaceContext, plan: CampaignPlan, publish = false): Promise<string> {
  const rl = await db.query<{ ok: boolean }>("select private.rate_limit_hit($1, 50, 86400) as ok", [`studio-campaign:${ctx.company.id}`]);
  if (!rl.rows[0]?.ok) fail("Too many new campaigns today for this company.");
  const r = await db.query<{ id: string }>(
    `insert into public.studio_campaigns (workspace_id, company_id, account_id, name, goal, media_ids, logo_media_id, headline, primary_text, link_url, phone,
                                          daily_budget, currency, start_at, end_at, area, created_by, targeting, budget_type, options, publish_when_ready)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21) returning id`,
    [...plan.values, publish],
  );
  return r.rows[0]!.id;
}
