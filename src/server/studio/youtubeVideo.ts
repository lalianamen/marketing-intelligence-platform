import type { Queryable } from "../db";

// Google shows a video as an ad only from YouTube. These two questions tell whether a library video
// is already on the company's channel, or on its way there.

/** Library file id → its YouTube video id, for videos already published from the media library. */
export async function publishedOnYouTube(db: Queryable, companyId: string, mediaIds: string[]): Promise<Record<string, string>> {
  const r = await db.query<{ media_id: string; external_id: string }>(
    `select distinct on (m) m as media_id, t.external_id
       from public.studio_post_targets t join public.studio_posts p on p.id = t.post_id join public.studio_accounts a on a.id = t.account_id
      cross join unnest(p.media_ids) m
      where t.company_id = $1 and a.platform = 'youtube' and t.status = 'published' and t.external_id is not null and m = any($2::uuid[])
      order by m, t.published_at desc`,
    [companyId, mediaIds],
  );
  return Object.fromEntries(r.rows.map((x) => [x.media_id, x.external_id]));
}

/** Seconds until it is worth looking again for a video that is still being published, or null when nothing is on its way. */
export async function youtubeWait(db: Queryable, companyId: string, mediaId: string): Promise<number | null> {
  const r = await db.query<{ at: Date }>(
    `select p.scheduled_at as at
       from public.studio_post_targets t join public.studio_posts p on p.id = t.post_id join public.studio_accounts a on a.id = t.account_id
      where t.company_id = $1 and a.platform = 'youtube' and t.status in ('pending', 'working') and p.status <> 'cancelled'
        and coalesce(t.options->>'privacy', 'public') <> 'private' and $2::uuid = any(p.media_ids)
      order by p.scheduled_at limit 1`,
    [companyId, mediaId],
  );
  if (!r.rows[0]) return null;
  const left = Math.ceil((new Date(r.rows[0].at).getTime() - Date.now()) / 1000);
  return Math.min(3600, Math.max(30, left));
}
