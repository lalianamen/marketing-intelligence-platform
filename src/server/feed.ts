import "server-only";
import { randomBytes } from "node:crypto";
import type { Queryable } from "./db";
import { listProducts } from "./catalog";
import { productLink, type FeedItem } from "@/lib/feed";

// The company's product feed: a secret link, and the active catalog products in feed form.
// Library photos get a link that never expires (it redirects to a fresh short-lived file link),
// because catalogs fetch pictures again days later.

const TOKEN = /^[A-Za-z0-9_-]{32,64}$/;

export async function feedToken(db: Queryable, ctx: { companyId: string; workspaceId: string }, create = false): Promise<string | null> {
  const row = (await db.query<{ token: string }>(`select token from public.product_feeds where company_id = $1`, [ctx.companyId])).rows[0];
  if (row || !create) return row?.token ?? null;
  const token = randomBytes(24).toString("base64url");
  await db.query(
    `insert into public.product_feeds (company_id, workspace_id, token) values ($1, $2, $3) on conflict (company_id) do nothing`,
    [ctx.companyId, ctx.workspaceId, token],
  );
  return feedToken(db, ctx, false);
}

/** A new link: the old one stops working (catalogs must get the new one). */
export async function rotateFeedToken(db: Queryable, ctx: { companyId: string; workspaceId: string }): Promise<string> {
  const token = randomBytes(24).toString("base64url");
  await db.query(
    `insert into public.product_feeds (company_id, workspace_id, token) values ($1, $2, $3)
     on conflict (company_id) do update set token = excluded.token, created_at = now(), last_fetched_at = null`,
    [ctx.companyId, ctx.workspaceId, token],
  );
  return token;
}

export async function companyForFeed(db: Queryable, token: string, touch = false): Promise<string | null> {
  if (!TOKEN.test(token)) return null;
  const r = touch
    ? await db.query<{ company_id: string }>(`update public.product_feeds set last_fetched_at = now() where token = $1 returning company_id`, [token])
    : await db.query<{ company_id: string }>(`select company_id from public.product_feeds where token = $1`, [token]);
  return r.rows[0]?.company_id ?? null;
}

export async function feedItems(db: Queryable, appUrl: string, companyId: string, token: string): Promise<FeedItem[]> {
  const products = await listProducts(db, companyId, { limit: 5000 });
  const [listings, media] = await Promise.all([
    db.query<{ product_id: string; channel: string; external_url: string }>(
      `select product_id, channel, external_url from public.catalog_listings where company_id = $1 and status = 'published' and external_url is not null`,
      [companyId],
    ),
    db.query<{ id: string; file_name: string }>(
      `select id, file_name from public.studio_media where company_id = $1 and kind = 'image' and status = 'ready' and id = any($2::uuid[])`,
      [companyId, [...new Set(products.flatMap((p) => p.mediaIds))]],
    ),
  ]);
  const urls = new Map<string, { channel: string; url: string }[]>();
  for (const l of listings.rows) urls.set(l.product_id, [...(urls.get(l.product_id) ?? []), { channel: l.channel, url: l.external_url }]);
  const names = new Map(media.rows.map((m) => [m.id, m.file_name]));
  const base = appUrl.replace(/\/$/, "");
  return products.map((p) => ({
    product: p,
    link: productLink(p, urls.get(p.id) ?? []),
    images: [
      ...p.mediaIds.filter((id) => names.has(id)).map((id) => `${base}/api/feed/${token}/img/${id}/${encodeURIComponent((names.get(id) ?? "photo.jpg").replace(/[^A-Za-z0-9._-]+/g, "-").slice(-80) || "photo.jpg")}`),
      ...p.imageUrls.filter((u) => /^https:\/\//i.test(u)),
    ],
  }));
}

export async function feedLastFetched(db: Queryable, companyId: string): Promise<string | null> {
  const r = await db.query<{ last_fetched_at: Date | null }>(`select last_fetched_at from public.product_feeds where company_id = $1`, [companyId]);
  return r.rows[0]?.last_fetched_at ? new Date(r.rows[0].last_fetched_at).toISOString() : null;
}
