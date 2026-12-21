import "server-only";
import type { Queryable } from "./db";
import { skuKey, type FeeRate, type UnitCost } from "@/lib/profit";

// Seller's own numbers for profit: unit cost and shipping per SKU, fee rate per marketplace.

export async function loadCosts(db: Queryable, companyId: string): Promise<Map<string, UnitCost>> {
  const r = await db.query<{ sku_key: string; unit_cost: string | null; ship_cost: string | null }>(
    `select sku_key, unit_cost, ship_cost from public.product_costs where company_id = $1`,
    [companyId],
  );
  return new Map(r.rows.map((x) => [x.sku_key, { unitCost: x.unit_cost === null ? null : Number(x.unit_cost), shipCost: x.ship_cost === null ? null : Number(x.ship_cost) }]));
}

export async function saveCosts(db: Queryable, ctx: { companyId: string; workspaceId: string }, rows: { sku: string; unitCost: number | null; shipCost: number | null }[]): Promise<void> {
  const clean = rows.map((x) => ({ sku_key: skuKey(x.sku), unit_cost: x.unitCost, ship_cost: x.shipCost })).filter((x) => x.sku_key).slice(0, 2000);
  if (!clean.length) return;
  await db.query(
    `insert into public.product_costs (company_id, workspace_id, sku_key, unit_cost, ship_cost)
     select $1, $2, x.sku_key, x.unit_cost, x.ship_cost from jsonb_to_recordset($3::jsonb) as x(sku_key text, unit_cost numeric, ship_cost numeric)
     on conflict (company_id, sku_key) do update set unit_cost = excluded.unit_cost, ship_cost = excluded.ship_cost, updated_at = now()`,
    [ctx.companyId, ctx.workspaceId, JSON.stringify(clean)],
  );
}

export async function loadFeeRates(db: Queryable, companyId: string): Promise<Record<string, FeeRate>> {
  const r = await db.query<{ channel: string; pct: string; per_order: string }>(`select channel, pct, per_order from public.marketplace_fee_rates where company_id = $1`, [companyId]);
  return Object.fromEntries(r.rows.map((x) => [x.channel, { pct: Number(x.pct), perOrder: Number(x.per_order) }]));
}

export async function saveFeeRates(db: Queryable, ctx: { companyId: string; workspaceId: string }, rates: Record<string, FeeRate>): Promise<void> {
  const rows = Object.entries(rates).map(([channel, f]) => ({ channel, pct: f.pct, per_order: f.perOrder }));
  if (!rows.length) return;
  await db.query(
    `insert into public.marketplace_fee_rates (company_id, workspace_id, channel, pct, per_order)
     select $1, $2, x.channel, x.pct, x.per_order from jsonb_to_recordset($3::jsonb) as x(channel text, pct numeric, per_order numeric)
     on conflict (company_id, channel) do update set pct = excluded.pct, per_order = excluded.per_order, updated_at = now()`,
    [ctx.companyId, ctx.workspaceId, JSON.stringify(rows)],
  );
}
