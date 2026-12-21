import type { Queryable } from "./db";
import type { ServerConfig } from "./config";
import type { StoreLine } from "./connectors/store";
import { orderDay } from "./connectors/store";
import { effectivePriceQty, type ListingSettings, type PublishChannel } from "../lib/publish";
import { PublishError } from "./publish/types";

// One shared stock for every marketplace (owner, 2026-12-21). Imported by the sync (also run by the
// standalone worker), so the publishing code is loaded only when stock is sent.
//  1. Each store/marketplace load hands its order lines here (no buyer details). New lines of a
//     catalog SKU, placed after the product's `stock_from`, take their units off the catalog stock;
//     a line that becomes cancelled gives them back. Each line counts once (stock_taken).
//  2. Every published listing whose stock or price differs from what was last sent gets the new
//     numbers (adapter.updateStock), so a sale on eBay lowers the stock on Etsy, Shopify, WooCommerce.

export const STORE_PROVIDERS = new Set(["shopify", "woocommerce", "amazon_seller", "walmart_seller", "mirakl", "ebay", "etsy"]);

interface Conn {
  id: string;
  company_id: string;
  workspace_id: string;
  provider_id: string;
}

/** Same order + SKU once (units and money added up). */
export function mergeLines(lines: StoreLine[]): StoreLine[] {
  const m = new Map<string, StoreLine>();
  for (const l of lines) {
    const sku = (l.sku || "").trim().slice(0, 200);
    if (!l.orderId || !sku) continue;
    const k = `${l.orderId}|${sku.toLowerCase()}`;
    const x = m.get(k);
    if (x) {
      x.units += l.units;
      x.sales += l.sales;
      x.refunds += l.refunds;
      x.cancelled = Boolean(x.cancelled && l.cancelled);
    } else m.set(k, { ...l, sku });
  }
  return [...m.values()];
}

function toIso(at: string | number): string | null {
  if (typeof at === "number") return Number.isFinite(at) ? new Date(at).toISOString() : null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(at)) return `${at}T12:00:00Z`;
  const t = Date.parse(/[zZ]$|[+-]\d\d:?\d\d$/.test(at) ? at : `${at.replace(" ", "T")}Z`);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

/** Saves the load's order lines and takes the sold units off the shared stock. Returns the products whose stock changed. */
export async function recordOrderLines(db: Queryable, conn: Conn, lines: StoreLine[], tz: string): Promise<string[]> {
  const merged = mergeLines(lines);
  for (let i = 0; i < merged.length; i += 200) {
    const part = merged.slice(i, i + 200).map((l) => ({ ...l, iso: toIso(l.at) })).filter((l) => l.iso && orderDay(l.at, tz));
    if (!part.length) continue;
    await db.query(
      `insert into public.store_order_lines (workspace_id, company_id, connection_id, channel, order_id, sku, title, units, sales, refunds, currency, ordered_at, status, cancelled, tracking)
       select $1, $2, $3, $4, x.order_id, x.sku, x.title, x.units, x.sales, x.refunds, x.currency, x.ordered_at, x.status, x.cancelled, x.tracking
         from jsonb_to_recordset($5::jsonb) as x(order_id text, sku text, title text, units numeric, sales numeric, refunds numeric, currency text, ordered_at timestamptz, status text, cancelled boolean, tracking text)
       on conflict (connection_id, order_id, sku) do update set title = excluded.title, units = excluded.units, sales = excluded.sales, refunds = excluded.refunds,
         currency = excluded.currency, status = coalesce(excluded.status, public.store_order_lines.status), cancelled = excluded.cancelled,
         tracking = coalesce(excluded.tracking, public.store_order_lines.tracking), updated_at = now()`,
      [
        conn.workspace_id,
        conn.company_id,
        conn.id,
        conn.provider_id,
        JSON.stringify(
          part.map((l) => ({
            order_id: String(l.orderId).slice(0, 200),
            sku: l.sku,
            title: (l.title ?? "").slice(0, 300),
            units: l.units,
            sales: l.sales,
            refunds: l.refunds,
            currency: l.currency && /^[A-Z]{3}$/i.test(l.currency) ? l.currency.toUpperCase() : null,
            ordered_at: l.iso,
            status: l.status?.slice(0, 60) || null,
            cancelled: Boolean(l.cancelled),
            tracking: l.tracking?.slice(0, 200) || null,
          })),
        ),
      ],
    );
  }
  return applyStock(db, conn.id);
}

/** Lines whose counted units differ from what they should take: change the stock by the difference, once. */
export async function applyStock(db: Queryable, connectionId: string): Promise<string[]> {
  const r = await db.query<{ id: string }>(
    `with d as (
       select ol.id, p.id as pid, (case when ol.cancelled then 0 else ol.units end) - ol.stock_taken as delta
         from public.store_order_lines ol
         join public.catalog_products p on p.company_id = ol.company_id and lower(p.sku) = lower(ol.sku) and p.status = 'active'
        where ol.connection_id = $1 and ol.ordered_at >= p.stock_from
          and (case when ol.cancelled then 0 else ol.units end) <> ol.stock_taken
        for update of ol skip locked
     ), u as (
       update public.store_order_lines ol set stock_taken = ol.stock_taken + d.delta from d where ol.id = d.id returning d.pid, d.delta
     ), s as (select pid, sum(delta) as delta from u group by pid)
     update public.catalog_products p set quantity = greatest(0, p.quantity - round(s.delta)::int), updated_at = now()
       from s where p.id = s.pid returning p.id`,
    [connectionId],
  );
  return r.rows.map((x) => x.id);
}

/** Sends stock and price to every live listing that is behind (of these products, or all of the company's). */
export async function pushStock(
  db: Queryable,
  cfg: ServerConfig,
  companyId: string,
  opts: { productIds?: string[]; deadline?: number; limit?: number } = {},
): Promise<{ sent: number; failed: number }> {
  const rows = (
    await db.query<{ id: string; product_id: string; connection_id: string; channel: PublishChannel; settings: ListingSettings; state: Record<string, unknown>; quantity: number; price: string | null; scopes: string[] | null; name: string | null; cstatus: string }>(
      `select l.id, l.product_id, l.connection_id, l.channel, l.settings, l.state, p.quantity, p.price, c.scopes, c.external_account_name as name, c.status as cstatus
         from public.catalog_listings l
         join public.catalog_products p on p.id = l.product_id
         join public.company_connections c on c.id = l.connection_id
        where l.company_id = $1 and l.status = 'published' and c.status <> 'disconnected'
          and ($2::uuid[] is null or l.product_id = any($2::uuid[]))
        order by l.synced_at nulls first
        limit $3`,
      [companyId, opts.productIds?.length ? opts.productIds : null, opts.limit ?? 50],
    )
  ).rows;
  let sent = 0;
  let failed = 0;
  if (!rows.length) return { sent, failed };
  const [{ getProduct }, { adapterFor }] = await Promise.all([import("./catalog"), import("./publish")]);
  for (const row of rows) {
    if (opts.deadline && Date.now() > opts.deadline) break;
    const product = await getProduct(db, companyId, row.product_id);
    if (!product) continue;
    const { price, quantity } = effectivePriceQty(product, row.settings ?? {});
    if (price === null) continue;
    if (row.state?.syncedQty === quantity && row.state?.syncedPrice === price) continue;
    try {
      const adapter = await adapterFor(db, cfg, { connectionId: row.connection_id, channel: row.channel, name: row.name ?? row.channel, status: row.cstatus, scopes: row.scopes ?? [] });
      const next = await adapter.updateStock(product, row.settings ?? {}, row.state ?? {}, quantity, price);
      await db.query(`update public.catalog_listings set state = $2::jsonb, synced_at = now(), sync_error = null where id = $1`, [row.id, JSON.stringify({ ...next, syncedQty: quantity, syncedPrice: price })]);
      sent++;
    } catch (e) {
      const msg = e instanceof PublishError ? e.message : "The marketplace did not take the new stock. It is tried again at the next load.";
      await db.query(`update public.catalog_listings set sync_error = $2, synced_at = now() where id = $1`, [row.id, msg.slice(0, 1000)]);
      failed++;
    }
  }
  return { sent, failed };
}

/** Companies with live listings that are behind (for the background catch-up). */
export async function companiesToSync(db: Queryable, limit = 20): Promise<string[]> {
  const r = await db.query<{ company_id: string }>(
    `select distinct l.company_id from public.catalog_listings l join public.catalog_products p on p.id = l.product_id
      where l.status = 'published'
        and ((l.state->>'syncedQty') is distinct from p.quantity::text or l.sync_error is not null)
      limit $1`,
    [limit],
  );
  return r.rows.map((x) => x.company_id);
}
