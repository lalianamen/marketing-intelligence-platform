import "server-only";
import { after } from "next/server";
import type { SearchPlan } from "@/lib/studio/searchAds";
import type { Queryable } from "../db";
import { inlineJobsEnabled } from "../jobs/runner";
import { runStudioWork } from "./runner";

// Reads for the Ad Studio pages (no tokens, no secrets).

export interface MediaItem {
  id: string;
  kind: "image" | "video";
  mime: string;
  size_bytes: number;
  file_name: string;
  storage_path: string;
  width: number | null;
  height: number | null;
  duration_sec: number | null;
  created_at: string;
}

export async function listMedia(db: Queryable, companyId: string): Promise<MediaItem[]> {
  const r = await db.query<MediaItem>(
    `select id, kind, mime, size_bytes, file_name, storage_path, width, height, duration_sec, created_at
       from public.studio_media where company_id = $1 and status = 'ready' order by created_at desc limit 500`,
    [companyId],
  );
  return r.rows;
}

export interface PostItem {
  id: string;
  media_ids: string[];
  caption: string;
  title: string;
  scheduled_at: string;
  status: string;
  targets: { id: string; account_id: string; account_name: string; platform: string; status: string; external_url: string | null; error: string | null }[];
}

export async function listPosts(db: Queryable, companyId: string): Promise<PostItem[]> {
  const r = await db.query<PostItem>(
    `select p.id, p.media_ids, p.caption, p.title, p.scheduled_at, p.status,
            coalesce((select json_agg(json_build_object('id', t.id, 'account_id', t.account_id, 'account_name', a.name, 'platform', a.platform,
                                                        'status', t.status, 'external_url', t.external_url, 'error', t.error) order by a.platform)
                        from public.studio_post_targets t join public.studio_accounts a on a.id = t.account_id where t.post_id = p.id), '[]') as targets
       from public.studio_posts p where p.company_id = $1 order by p.scheduled_at desc limit 100`,
    [companyId],
  );
  return r.rows;
}

export interface CampaignItem {
  id: string;
  account_id: string;
  account_name: string;
  account_external_id: string;
  account_status: string;
  platform: string;
  name: string;
  goal: string;
  link_url: string | null;
  phone: string | null;
  media_ids: string[];
  daily_budget: number;
  currency: string | null;
  start_at: string;
  end_at: string | null;
  area: { id: string; radius_miles?: number };
  targeting: Record<string, unknown> | null;
  budget_type: "daily" | "total";
  status: string;
  error: string | null;
  url: string | null;
  options: Record<string, unknown> | null;
  /** The campaign and its ad on Meta (null until built, and on other platforms). */
  campaign_ref: string | null;
  ad_ref: string | null;
  /** The ad waits until its video is on the YouTube channel. */
  waits_video: boolean;
  /** It is switched on by itself once it is built: the person already confirmed the budget. */
  publish_when_ready: boolean;
  /** Google Search ads: the words and texts (null: an ad with a file). */
  search: SearchPlan | null;
  /** The search campaign on Google or Bing, once it is built. */
  search_ref: string | null;
  /** Bing: phrases and lines Microsoft did not take. */
  skipped: string[] | null;
  created_at: string;
}

export async function listCampaigns(db: Queryable, companyId: string): Promise<CampaignItem[]> {
  const r = await db.query<CampaignItem>(
    `select c.id, c.account_id, a.name as account_name, a.external_id as account_external_id, a.status as account_status, a.platform, c.name, c.goal, c.link_url, c.phone, c.media_ids, c.daily_budget,
            coalesce(c.currency, a.details->>'currency') as currency, c.start_at, c.end_at, c.area, c.targeting, c.budget_type, c.status, c.error,
            c.state->>'url' as url, c.options,
            case when a.platform = 'meta_ads' then c.state->>'campaign_id' end as campaign_ref,
            case when a.platform = 'meta_ads' then c.state->>'ad_id' end as ad_ref,
            c.status = 'creating' and coalesce(c.state->>'waiting', '') = 'youtube' as waits_video, c.publish_when_ready,
            c.search, case when c.search is not null then c.state->>'campaign' end as search_ref, c.state->'skipped' as skipped, c.created_at
       from public.studio_campaigns c join public.studio_accounts a on a.id = c.account_id
      where c.company_id = $1 order by c.created_at desc limit 100`,
    [companyId],
  );
  return r.rows;
}

/** After the response is sent, start the work the person just asked for. */
export function kickStudio(): void {
  if (!inlineJobsEnabled()) return;
  after(async () => {
    try {
      await runStudioWork({ budgetMs: 50_000 });
    } catch (err) {
      console.error(JSON.stringify({ level: "error", msg: "studio.inline_failed", error: (err as Error).message }));
    }
  });
}
