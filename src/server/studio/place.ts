import "server-only";
import type { Queryable } from "../db";
import { zonedTimeToUtc } from "@/lib/dates";
import { AD_PLATFORMS, GOALS, isAreaId, mediaProblem, PLATFORMS, PUBLISH_PLATFORMS, type CampaignGoal, type StudioPlatform } from "@/lib/studio/platforms";
import { listStudioAccounts, type StudioAccountRow } from "./accounts";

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
}

export interface PostPlan {
  mediaIds: string[];
  accounts: StudioAccountRow[];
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
  const media = (await db.query<{ id: string; kind: "image" | "video" }>(
    `select id, kind from public.studio_media where company_id = $1 and id = any($2::uuid[]) and status = 'ready'`,
    [ctx.company.id, mediaIds],
  )).rows;
  if (media.length !== mediaIds.length) fail("A chosen file is no longer in the library.");
  const kinds = mediaIds.map((id) => media.find((m) => m.id === id)!.kind);
  const accounts = (all ?? (await listStudioAccounts(db, ctx.company.id))).filter((a) => accountIds.includes(a.id));
  if (accounts.length !== accountIds.length) fail("A chosen account is no longer connected.");
  for (const a of accounts) {
    if (!(PUBLISH_PLATFORMS as readonly string[]).includes(a.platform)) fail(`${a.name} is an ad account; tick it under Ads.`);
    if (a.status === "expired") fail(`${a.name}: the sign-in expired. Connect it again in Connectors.`);
    const problem = mediaProblem(a.platform, kinds);
    if (problem) fail(problem);
    if (caption.length > PLATFORMS[a.platform].maxCaption) fail(`${PLATFORMS[a.platform].label}: the text is longer than ${PLATFORMS[a.platform].maxCaption} characters.`);
    if (a.platform === "youtube" && !title) fail("YouTube needs a title.");
  }
  const at = whenToDate(input.when, ctx.company.timezone);
  if (at.getTime() > Date.now() + 180 * 86400_000) fail("Choose a time within the next 6 months.");
  return { mediaIds, accounts, caption, title, at };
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
    await db.query(`insert into public.studio_post_targets (post_id, company_id, account_id, next_attempt_at) values ($1, $2, $3, $4)`, [
      post.rows[0]!.id,
      ctx.company.id,
      a.id,
      plan.at.toISOString(),
    ]);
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
  area: string;
  radius: string;
  start: string;
  end: string;
}

export interface CampaignPlan {
  account: StudioAccountRow;
  values: unknown[];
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
  if (a.platform === "google_ads" && !UUID.test(input.logoId)) fail("Google Ads needs a square logo picture.");
  const logo = UUID.test(input.logoId)
    ? (await db.query<{ id: string }>(`select id from public.studio_media where company_id = $1 and id = $2 and kind = 'image' and status = 'ready'`, [ctx.company.id, input.logoId])).rows[0]
    : undefined;
  if (UUID.test(input.logoId) && !logo) fail("The logo picture is no longer in the library.");

  const name = input.name.trim().slice(0, 150) || `Ad ${new Date().toISOString().slice(0, 10)}`;
  const headline = input.headline.trim().slice(0, 200);
  const text = input.text.trim().slice(0, 2000);
  if (text.length > PLATFORMS[a.platform as StudioPlatform].maxCaption) fail(`${label}: the ad text is longer than ${PLATFORMS[a.platform as StudioPlatform].maxCaption} characters.`);
  let link: string | null = input.link.trim() || null;
  if (link && !/^https?:\/\//i.test(link)) link = `https://${link}`;
  if (link) {
    try {
      const u = new URL(link);
      if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error();
      link = u.toString().replace(/^http:/, "https:");
    } catch {
      fail("The website address does not look right.");
    }
  }
  if (goal !== "calls" && !link) fail("Add the website address the ad opens.");
  const phoneRaw = input.phone.replace(/[^\d+]/g, "");
  const phone = phoneRaw ? (phoneRaw.startsWith("+") ? phoneRaw : `+1${phoneRaw.replace(/^1/, "")}`) : null;
  if (goal === "calls" && !(phone && /^\+[0-9]{8,15}$/.test(phone))) fail("Add the phone number people should call, e.g. +1 213 555 0100.");
  const budget = Number(input.budget.replace(",", "."));
  if (!(budget >= 1 && budget <= 100000)) fail("Set a daily budget (at least 1).");
  if (!isAreaId(input.area)) fail("Choose where to show the ad.");
  const radius = Math.min(50, Math.max(1, Math.round(Number(input.radius || 15) || 15)));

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
  return {
    account: a,
    values: [
      ctx.company.workspace_id, ctx.company.id, a.id, name, goal, [media!.id], logo?.id ?? null, headline, text, link, goal === "calls" ? phone : null,
      Math.round(budget * 100) / 100, typeof a.details.currency === "string" ? a.details.currency : null, start.toISOString(), end?.toISOString() ?? null,
      JSON.stringify({ id: input.area, radius_miles: radius }), ctx.userId,
    ],
  };
}

export async function insertCampaign(db: Queryable, ctx: PlaceContext, plan: CampaignPlan): Promise<void> {
  const rl = await db.query<{ ok: boolean }>("select private.rate_limit_hit($1, 50, 86400) as ok", [`studio-campaign:${ctx.company.id}`]);
  if (!rl.rows[0]?.ok) fail("Too many new campaigns today for this company.");
  await db.query(
    `insert into public.studio_campaigns (workspace_id, company_id, account_id, name, goal, media_ids, logo_media_id, headline, primary_text, link_url, phone,
                                          daily_budget, currency, start_at, end_at, area, created_by)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
    plan.values,
  );
}
