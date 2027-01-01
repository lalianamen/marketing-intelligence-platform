import "server-only";
import { publishedOnYouTube, youtubeWait } from "./youtubeVideo";
import type { Queryable } from "../db";
import { getPool } from "../db";
import { type ServerConfig } from "../config";
import { loadConfigWithKeys } from "../platformKeys";
import { redact } from "../crypto";
import { formPrivacyUrl, leadSettings } from "../leads";
import type { CampaignGoal } from "../../lib/studio/platforms";
import { adOptionsFromStored } from "../../lib/studio/adOptions";
import type { SearchPlan } from "../../lib/studio/searchAds";
import { siteHost, tagCaption, tagUrl } from "../../lib/studio/fileResults";
import { goalOpensSite, PLATFORMS } from "../../lib/studio/platforms";
import { cleanOptions } from "../../lib/studio/postOptions";
import { targetingFromStored, type BudgetType, type Targeting } from "../../lib/studio/targeting";
import { markAccountExpired, usableAccount } from "./accounts";
import { fileLink } from "./fileLink";
import { hasAppDatabase } from "./fileResults";
import { StudioError } from "./http";
import { campaignStep, publishStep, switchCampaign } from "./platformCalls";
import { download } from "./storage";
import type { StepResult, StudioMedia } from "./types";

// Ad Studio's background work: posts that are due, campaigns being built, campaigns past their
// end date. Called right after a person acts (in the background of that request) and by the database
// when it sees due work (private.wake_studio, every minute). Each item is leased, so two runs never do the same work.

const MAX_ATTEMPTS = 8;
const LEASE = "6 minutes";

interface MediaRow {
  id: string;
  kind: "image" | "video";
  mime: string;
  size_bytes: number;
  file_name: string;
  storage_path: string;
  width: number | null;
  height: number | null;
}

export async function loadStudioMedia(db: Queryable, cfg: ServerConfig, companyId: string, ids: string[]): Promise<StudioMedia[]> {
  if (ids.length === 0) return [];
  const r = await db.query<MediaRow>(
    `select id, kind, mime, size_bytes, file_name, storage_path, width, height from public.studio_media
      where company_id = $1 and id = any($2::uuid[]) and status = 'ready'`,
    [companyId, ids],
  );
  const byId = new Map(r.rows.map((m) => [m.id, m]));
  return ids
    .map((id) => byId.get(id))
    .filter((m): m is MediaRow => Boolean(m))
    .map((m) => ({ ...m, url: fileLink(cfg.appUrl, cfg.tokenEncryptionKey!, m) }));
}

export async function readStudioFile(m: StudioMedia, range?: { start: number; end: number }): Promise<Buffer> {
  const res = await download(m.storage_path, range);
  return Buffer.from(await res.arrayBuffer());
}

/** What to do after an error: try again later, or stop with a sentence for the person. */
function afterError(err: unknown, attempts: number): { retry: boolean; message: string; auth: boolean; state?: Record<string, unknown> } {
  if (err instanceof StudioError) {
    return { retry: err.retryable && attempts < MAX_ATTEMPTS, message: err.message, auth: err.kind === "auth", state: err.state };
  }
  console.error(JSON.stringify({ level: "error", msg: "studio.unexpected", error: redact(String((err as Error)?.message ?? err)) }));
  return { retry: attempts < 3, message: "Something went wrong on our side. We will try again.", auth: false };
}

const backoff = (attempts: number) => Math.min(3600, 60 * 2 ** Math.max(0, attempts - 1));

async function refreshPostStatus(db: Queryable, postId: string): Promise<void> {
  await db.query(
    `update public.studio_posts p set status = case
        when s.open > 0 then 'publishing'
        when s.ok = s.total then 'published'
        when s.ok = 0 then 'failed'
        else 'partial' end
       from (select count(*) total,
                    count(*) filter (where status = 'published') ok,
                    count(*) filter (where status in ('pending', 'working')) open
               from public.studio_post_targets where post_id = $1 and status <> 'cancelled') s
      where p.id = $1 and p.status <> 'cancelled' and s.total > 0`,
    [postId],
  );
}

async function runOneTarget(db: Queryable, cfg: ServerConfig): Promise<boolean> {
  const claimed = await db.query<{ id: string; post_id: string; company_id: string; account_id: string; state: Record<string, unknown>; options: Record<string, unknown> | null; attempts: number }>(
    `update public.studio_post_targets t set status = 'working', lease_until = now() + interval '${LEASE}', attempts = t.attempts + 1
      where t.id = (
        select x.id from public.studio_post_targets x join public.studio_posts p on p.id = x.post_id
         where x.status in ('pending', 'working') and x.next_attempt_at <= now() and p.scheduled_at <= now()
           and (x.lease_until is null or x.lease_until < now()) and p.status <> 'cancelled'
         order by x.next_attempt_at limit 1 for update of x skip locked)
      returning t.id, t.post_id, t.company_id, t.account_id, t.state, t.options, t.attempts`,
  );
  const t = claimed.rows[0];
  if (!t) return false;
  await db.query(`update public.studio_posts set status = 'publishing' where id = $1 and status = 'scheduled'`, [t.post_id]);
  try {
    const post = (await db.query<{ media_ids: string[]; caption: string; title: string }>(`select media_ids, caption, title from public.studio_posts where id = $1`, [t.post_id])).rows[0];
    if (!post) throw new StudioError("invalid", "the post was deleted");
    const media = await loadStudioMedia(db, cfg, t.company_id, post.media_ids);
    if (media.length !== post.media_ids.length) throw new StudioError("invalid", "a file of this post was removed from the library");
    const account = await usableAccount(db, cfg, t.company_id, t.account_id);
    const options = cleanOptions(account.platform, (t.options ?? {}) as Record<string, unknown>);
    // Links to the company's own website get the post's tag, so its visits and sales can be counted.
    const site = (await db.query<{ website: string | null }>(`select website from public.companies where id = $1`, [t.company_id])).rows[0]?.website;
    const text = tagCaption(options.caption ?? post.caption, siteHost(site), account.platform, t.id, { src: await hasAppDatabase(db, t.company_id), max: PLATFORMS[account.platform].maxCaption });
    // The button of a Google Business Profile post: a link to the own site gets the same tag.
    const button = options.googleLink && siteHost(options.googleLink) === siteHost(site) ? tagUrl(options.googleLink, account.platform, t.id, { paid: false, src: await hasAppDatabase(db, t.company_id) }) : null;
    if (button) options.googleLink = button;
    const res: StepResult = await publishStep(cfg, {
      account,
      media,
      caption: text.text,
      title: options.title ?? post.title,
      options,
      state: t.state ?? {},
      readFile: readStudioFile,
    });
    if (res.done) {
      await db.query(
        `update public.studio_post_targets set status = 'published', state = $2, external_id = $3, external_url = $4, error = null, lease_until = null, published_at = now() where id = $1`,
        [t.id, JSON.stringify({ ...(res.state ?? t.state ?? {}), tracked: text.tracked || Boolean(button && res.state?.post) }), res.externalId.slice(0, 200) || null, res.url?.slice(0, 500) ?? null],
      );
    } else {
      // Waiting for the platform (video processing): not an attempt that failed.
      await db.query(
        `update public.studio_post_targets set state = $2, next_attempt_at = now() + make_interval(secs => $3), lease_until = null, attempts = greatest(0, attempts - 1) where id = $1`,
        [t.id, JSON.stringify(res.state), res.wait],
      );
    }
  } catch (err) {
    const e = afterError(err, t.attempts);
    if (e.auth) await markAccountExpired(db, t.account_id, e.message);
    await db.query(
      e.retry
        ? `update public.studio_post_targets set status = 'pending', error = $2, lease_until = null, next_attempt_at = now() + make_interval(secs => $3) where id = $1`
        : `update public.studio_post_targets set status = 'failed', error = $2, lease_until = null where id = $1`,
      e.retry ? [t.id, e.message, backoff(t.attempts)] : [t.id, e.message],
    );
  }
  await refreshPostStatus(db, t.post_id);
  return true;
}

interface CampaignRow {
  id: string;
  company_id: string;
  account_id: string;
  name: string;
  goal: CampaignGoal;
  media_ids: string[];
  logo_media_id: string | null;
  headline: string;
  primary_text: string;
  link_url: string | null;
  phone: string | null;
  daily_budget: number;
  currency: string | null;
  start_at: Date;
  end_at: Date | null;
  area: { id: string; radius_miles?: number };
  targeting: Partial<Targeting> | null;
  budget_type: BudgetType;
  options: Record<string, unknown> | null;
  search: SearchPlan | null;
  state: Record<string, unknown>;
  attempts: number;
}

async function runOneCampaign(db: Queryable, cfg: ServerConfig): Promise<boolean> {
  const claimed = await db.query<CampaignRow>(
    `update public.studio_campaigns c set lease_until = now() + interval '${LEASE}', attempts = c.attempts + 1, updated_at = now()
      where c.id = (
        select id from public.studio_campaigns
         where status = 'creating' and next_attempt_at <= now() and (lease_until is null or lease_until < now())
         order by next_attempt_at limit 1 for update skip locked)
      returning c.id, c.company_id, c.account_id, c.name, c.goal, c.media_ids, c.logo_media_id, c.headline, c.primary_text, c.link_url, c.phone,
                c.daily_budget, c.currency, c.start_at, c.end_at, c.area, c.targeting, c.budget_type, c.options, c.search, c.state, c.attempts`,
  );
  const c = claimed.rows[0];
  if (!c) return false;
  try {
    const media = await loadStudioMedia(db, cfg, c.company_id, c.media_ids);
    if (media.length !== c.media_ids.length) throw new StudioError("invalid", "a file of this campaign was removed from the library");
    const logo = c.logo_media_id ? ((await loadStudioMedia(db, cfg, c.company_id, [c.logo_media_id]))[0] ?? null) : null;
    const video = media.find((m) => m.kind === "video");
    const platform = (await db.query<{ platform: string }>(`select platform from public.studio_accounts where id = $1`, [c.account_id])).rows[0]?.platform;
    // Asked before "is it published", so a video that lands between the two questions is not missed.
    const wait = video && platform === "google_ads" ? await youtubeWait(db, c.company_id, video.id) : null;
    const youtubeIds = await publishedOnYouTube(db, c.company_id, c.media_ids);
    if (video && wait !== null && !youtubeIds[video.id]) {
      // Published and advertised in one go: the ad is built once the video is on the channel.
      await db.query(
        `update public.studio_campaigns set state = state || '{"waiting":"youtube"}', next_attempt_at = now() + make_interval(secs => $2), lease_until = null, attempts = greatest(0, attempts - 1) where id = $1`,
        [c.id, wait],
      );
      return true;
    }
    delete c.state?.waiting;
    const company = (await db.query<{ name: string; workspace_id: string }>(`select name, workspace_id from public.companies where id = $1`, [c.company_id])).rows[0];
    const account = await usableAccount(db, cfg, c.company_id, c.account_id);
    // The ad's tag in its link: by it a visit or a sale finds this ad and its file.
    const src = await hasAppDatabase(db, c.company_id);
    // A search ad opens the website even when its goal is calls: the phone is a button next to it.
    const opensSite = Boolean(c.search) || goalOpensSite(c.goal);
    const tagged = c.link_url && opensSite ? tagUrl(c.link_url, account.platform, c.id, { paid: true, src }) : null;
    const res = await campaignStep(cfg, {
      account,
      campaign: {
        id: c.id,
        name: c.name,
        goal: c.goal,
        businessName: company?.name ?? c.name,
        headline: c.headline,
        primaryText: c.primary_text,
        // Meta takes the tags in a field of their own and fills in Facebook or Instagram itself.
        linkUrl: account.platform === "meta_ads" ? c.link_url : (tagged ?? c.link_url),
        srcTag: src,
        phone: c.phone,
        // Meta wants a privacy page for the request form: the platform's own, which names the company.
        privacyUrl: c.goal === "leads" && company ? formPrivacyUrl(cfg.appUrl, (await leadSettings(db, { companyId: c.company_id, workspaceId: company.workspace_id })).token) : null,
        dailyBudget: Number(c.daily_budget),
        currency: c.currency ?? (typeof account.details.currency === "string" ? account.details.currency : null),
        startAt: new Date(c.start_at),
        endAt: c.end_at ? new Date(c.end_at) : null,
        targeting: targetingFromStored(c.area, c.targeting && Object.keys(c.targeting).length ? c.targeting : null),
        budgetType: c.budget_type === "total" ? "total" : "daily",
        options: adOptionsFromStored(c.options),
        search: c.search,
      },
      media,
      logo,
      youtubeIds,
      state: c.state ?? {},
      readFile: readStudioFile,
    });
    if (res.done) {
      // Read here and not when the work began: "Do not switch on" may have been pressed meanwhile.
      const built = (await db.query<{ state: Record<string, unknown>; publish: boolean }>(
        `update public.studio_campaigns set status = 'paused', state = $2 || jsonb_build_object('external_id', $3::text, 'url', $4::text), error = null, lease_until = null, updated_at = now() where id = $1
         returning state, publish_when_ready as publish`,
        [c.id, JSON.stringify({ ...(res.state ?? c.state ?? {}), tracked: Boolean(tagged) }), res.externalId, res.url ?? null],
      )).rows[0];
      if (built?.publish) await publishBuilt(db, cfg, c, account, built.state);
    } else {
      await db.query(
        `update public.studio_campaigns set state = $2, next_attempt_at = now() + make_interval(secs => $3), lease_until = null, attempts = greatest(0, attempts - 1) where id = $1`,
        [c.id, JSON.stringify(res.state), res.wait],
      );
    }
  } catch (err) {
    const e = afterError(err, c.attempts);
    if (e.auth) await markAccountExpired(db, c.account_id, e.message);
    await db.query(
      e.retry
        ? `update public.studio_campaigns set error = $2, lease_until = null, next_attempt_at = now() + make_interval(secs => $3), updated_at = now() where id = $1`
        : `update public.studio_campaigns set status = 'failed', publish_when_ready = false, error = $2, state = coalesce($3::jsonb, state), lease_until = null, updated_at = now() where id = $1`,
      e.retry ? [c.id, e.message, backoff(c.attempts)] : [c.id, e.message, e.state ? JSON.stringify(e.state) : null],
    );
  }
  return true;
}

/** The person checked this ad and confirmed its budget: switch it on now that it is built. If the platform refuses, it stays ready and switched off. */
async function publishBuilt(db: Queryable, cfg: ServerConfig, c: CampaignRow, account: Awaited<ReturnType<typeof usableAccount>>, state: Record<string, unknown>): Promise<void> {
  // Taken once: whatever happens next, it is never switched on by itself a second time.
  const mine = await db.query(`update public.studio_campaigns set publish_when_ready = false where id = $1 and publish_when_ready and status = 'paused'`, [c.id]);
  if (!mine.rowCount) return;
  try {
    await switchCampaign(cfg, { account, state, on: true });
  } catch (err) {
    const e = afterError(err, 99);
    if (e.auth) await markAccountExpired(db, c.account_id, e.message);
    await db.query(`update public.studio_campaigns set error = $2, updated_at = now() where id = $1`, [c.id, err instanceof StudioError ? e.message : "The ad is built but could not be switched on. Press Switch on."]);
    return;
  }
  await db.query(`update public.studio_campaigns set status = 'active', updated_at = now() where id = $1`, [c.id]);
  await db.query(
    `insert into public.audit_logs (workspace_id, company_id, actor_user_id, action, target_type, target_id, metadata)
     select workspace_id, company_id, created_by, 'studio.campaign_on', 'studio_campaign', id::text, '{"by":"publish"}' from public.studio_campaigns where id = $1`,
    [c.id],
  );
}

/**
 * Campaigns past their end date. Meta and TikTok stop on their own (the end date is set there);
 * Google and Microsoft campaigns are paused here.
 */
async function endFinishedCampaigns(db: Queryable, cfg: ServerConfig): Promise<void> {
  const due = await db.query<{ id: string; company_id: string; account_id: string; state: Record<string, unknown>; platform: string }>(
    `select c.id, c.company_id, c.account_id, c.state, a.platform from public.studio_campaigns c join public.studio_accounts a on a.id = c.account_id
      where c.status = 'active' and c.end_at is not null and c.end_at <= now() limit 20`,
  );
  for (const c of due.rows) {
    try {
      if (c.platform === "google_ads" || c.platform === "microsoft_ads") {
        const account = await usableAccount(db, cfg, c.company_id, c.account_id);
        await switchCampaign(cfg, { account, state: c.state, on: false });
      }
      await db.query(`update public.studio_campaigns set status = 'ended', updated_at = now() where id = $1`, [c.id]);
    } catch (err) {
      await db.query(`update public.studio_campaigns set error = $2, updated_at = now() where id = $1`, [c.id, afterError(err, 99).message]);
    }
  }
}

export async function runStudioWork(opts: { budgetMs: number; db?: Queryable; cfg?: ServerConfig }): Promise<{ posts: number; campaigns: number }> {
  const db = opts.db ?? getPool();
  const cfg = opts.cfg ?? (await loadConfigWithKeys(db));
  if (!cfg.tokenEncryptionKey) return { posts: 0, campaigns: 0 };
  const until = Date.now() + opts.budgetMs;
  let posts = 0;
  let campaigns = 0;
  await endFinishedCampaigns(db, cfg);
  while (Date.now() < until) {
    const a = await runOneTarget(db, cfg);
    if (a) posts++;
    if (Date.now() >= until) break;
    const b = await runOneCampaign(db, cfg);
    if (b) campaigns++;
    if (!a && !b) break;
  }
  return { posts, campaigns };
}
