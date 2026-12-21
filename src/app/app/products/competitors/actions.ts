"use server";

import { redirect } from "next/navigation";
import { getManageContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { loadConfigWithKeys } from "@/server/platformKeys";
import { checkWatch } from "@/server/competitors";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const back = (q: Record<string, string>) => redirect(`/app/products/competitors?${new URLSearchParams(q)}`);
const MAX_WATCHES = 50;

export async function addWatchAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("studio");
  const channel = form.get("channel") === "amazon" ? "amazon" : "ebay";
  const query = String(form.get("query") ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  const ownRef = String(form.get("own_ref") ?? "").trim().slice(0, 200) || null;
  const productId = String(form.get("product") ?? "");
  if (query.length < 2) back({ error: "Type the search words buyers use." });
  const db = getPool();
  const count = Number((await db.query<{ n: string }>(`select count(*) as n from public.competitor_watches where company_id = $1`, [ctx.company.id])).rows[0]?.n ?? 0);
  if (count >= MAX_WATCHES) back({ error: "Up to 50 searches per company. Remove one first." });
  let own = ownRef;
  let product: string | null = null;
  if (UUID.test(productId)) {
    const p = (await db.query<{ id: string }>(`select id from public.catalog_products where id = $1 and company_id = $2`, [productId, ctx.company.id])).rows[0];
    product = p?.id ?? null;
    // eBay: the product's own eBay listing is found by its item number.
    if (product && !own && channel === "ebay") {
      own = (await db.query<{ external_id: string }>(`select external_id from public.catalog_listings where product_id = $1 and channel = 'ebay' and external_id is not null limit 1`, [product])).rows[0]?.external_id ?? null;
    }
  }
  const w = (await db.query<{ id: string; company_id: string; channel: "ebay" | "amazon"; query: string; own_ref: string | null; pending_task: string | null }>(
    `insert into public.competitor_watches (workspace_id, company_id, product_id, channel, query, own_ref) values ($1, $2, $3, $4, $5, $6)
     returning id, company_id, channel, query, own_ref, pending_task`,
    [ctx.company.workspace_id, ctx.company.id, product, channel, query, own],
  )).rows[0]!;
  await checkWatch(db, await loadConfigWithKeys(db), w);
  back({ ok: channel === "ebay" ? "Added and checked." : "Added. Amazon results arrive in a few minutes." });
}

export async function checkWatchAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("studio");
  const id = String(form.get("id") ?? "");
  if (!UUID.test(id)) back({});
  const db = getPool();
  const rl = await db.query<{ ok: boolean }>("select private.rate_limit_hit($1, 60, 3600) as ok", [`competitor-check:${ctx.userId}`]);
  if (!rl.rows[0]?.ok) back({ error: "Too many checks in an hour. Please wait a little." });
  const w = (await db.query<{ id: string; company_id: string; channel: "ebay" | "amazon"; query: string; own_ref: string | null; pending_task: string | null }>(
    `select id, company_id, channel, query, own_ref, pending_task from public.competitor_watches where id = $1 and company_id = $2`,
    [id, ctx.company.id],
  )).rows[0];
  if (!w) back({});
  const r = await checkWatch(db, await loadConfigWithKeys(db), w!);
  back({ ok: r === "done" ? "Checked." : "Amazon results arrive in a few minutes." });
}

export async function removeWatchAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("studio");
  const id = String(form.get("id") ?? "");
  if (UUID.test(id)) await getPool().query(`delete from public.competitor_watches where id = $1 and company_id = $2`, [id, ctx.company.id]);
  back({ ok: "Removed." });
}
