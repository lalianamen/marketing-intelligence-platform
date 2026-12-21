import "server-only";
import type { Queryable } from "./db";
import { orderGroup, type OrderGroup } from "@/lib/orders";

// All orders: store_order_lines (filled by every store connector's load) grouped into orders.

export interface OrderRow {
  connectionId: string;
  channel: string;
  account: string;
  orderId: string;
  orderedAt: string;
  items: { sku: string; title: string; units: number }[];
  units: number;
  sales: number;
  refunds: number;
  currency: string | null;
  status: string | null;
  group: OrderGroup;
  tracking: string | null;
}

export async function listOrders(
  db: Queryable,
  companyId: string,
  opts: { days: number; channel?: string; q?: string; group?: OrderGroup; limit?: number },
): Promise<{ orders: OrderRow[]; counts: Record<OrderGroup, number> }> {
  const r = await db.query<{
    connection_id: string; channel: string; account: string | null; order_id: string; ordered_at: Date; items: { sku: string; title: string; units: number }[];
    units: string; sales: string; refunds: string; currency: string | null; status: string | null; cancelled: boolean; tracking: string | null;
  }>(
    `select l.connection_id, l.channel, c.external_account_name as account, l.order_id, min(l.ordered_at) as ordered_at,
            jsonb_agg(jsonb_build_object('sku', l.sku, 'title', l.title, 'units', l.units) order by l.sku) as items,
            sum(l.units) as units, sum(l.sales) as sales, sum(l.refunds) as refunds, max(l.currency) as currency,
            max(l.status) as status, bool_and(l.cancelled) as cancelled, max(l.tracking) as tracking
       from public.store_order_lines l
       join public.company_connections c on c.id = l.connection_id
      where l.company_id = $1 and l.ordered_at >= now() - make_interval(days => $2)
        and ($3::text is null or l.channel = $3)
        and ($4::text is null or l.order_id ilike $4 or l.sku ilike $4 or l.title ilike $4 or l.tracking ilike $4)
      group by l.connection_id, l.channel, c.external_account_name, l.order_id
      order by min(l.ordered_at) desc
      limit 2000`,
    [companyId, opts.days, opts.channel || null, opts.q ? `%${opts.q.replace(/[%_\\]/g, (m) => `\\${m}`)}%` : null],
  );
  const all: OrderRow[] = r.rows.map((x) => {
    const sales = Number(x.sales) || 0;
    const refunds = Number(x.refunds) || 0;
    return {
      connectionId: x.connection_id,
      channel: x.channel,
      account: x.account ?? x.channel,
      orderId: x.order_id,
      orderedAt: new Date(x.ordered_at).toISOString(),
      items: x.items ?? [],
      units: Number(x.units) || 0,
      sales,
      refunds,
      currency: x.currency,
      status: x.status,
      group: orderGroup(x.status, x.cancelled, refunds, sales),
      tracking: x.tracking,
    };
  });
  const counts = { open: 0, shipped: 0, delivered: 0, cancelled: 0, refunded: 0 } as Record<OrderGroup, number>;
  for (const o of all) counts[o.group]++;
  const orders = (opts.group ? all.filter((o) => o.group === opts.group) : all).slice(0, opts.limit ?? 300);
  return { orders, counts };
}

/** Store channels the company has order lines from (for the filter). */
export async function orderChannels(db: Queryable, companyId: string): Promise<string[]> {
  const r = await db.query<{ channel: string }>(`select distinct channel from public.store_order_lines where company_id = $1 order by 1`, [companyId]);
  return r.rows.map((x) => x.channel);
}
