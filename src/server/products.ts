import "server-only";
import { requireCompanyAccess, requireTab } from "./auth/authz";
import type { Queryable } from "./db";
import { getResourceForCompany, toDatasetRef } from "./registry/registry";
import type { Warehouse, WarehouseProvider } from "./warehouse/types";
import { channelTotals, mergeGoogleRows, mergeProductRows, STORE_PROVIDERS, type GoogleProductRow, type ProductsData } from "../lib/products";

// Products page data: the product rows every store and marketplace connector stores (one per
// day and product), added up per channel and product for the period in the warehouse.

const MAX_ROWS = 5000;

export async function loadProducts(
  db: Queryable,
  getWarehouse: (p: WarehouseProvider) => Promise<Warehouse>,
  userId: string,
  companyId: string,
  range: { from: string; to: string },
): Promise<ProductsData> {
  await requireCompanyAccess(db, userId, companyId, "read");
  await requireTab(db, userId, companyId, ["analytics", "dashboard"]);
  const empty = (status: ProductsData["status"]): ProductsData => ({ status, range, rows: [], google: [], channels: [], currency: null, truncated: false });
  const conns = (
    await db.query<{ id: string; provider_id: string }>(
      `select id, provider_id from public.company_connections
        where company_id = $1 and status <> 'disconnected' and mode = 'live' and provider_id = any($2::text[])`,
      [companyId, [...STORE_PROVIDERS, "google_merchant_center"]],
    )
  ).rows;
  if (!conns.length) return empty("no_stores");
  const resource = await getResourceForCompany(db, companyId);
  if (!resource) return empty("no_dataset");
  if (resource.status !== "ready") return empty("preparing");
  const wh = await getWarehouse(resource.provider);
  const ref = toDatasetRef(resource);
  const byProvider = new Map<string, string[]>();
  for (const c of conns) byProvider.set(c.provider_id, [...(byProvider.get(c.provider_id) ?? []), c.id]);
  const runsOf = async (ids: string[]) => (await db.query<{ id: string }>(`select id from public.sync_runs where connection_id = any($1::uuid[])`, [ids])).rows.map((r) => r.id);
  // Merchant Center: shown and clicked on Google per product (not sales).
  const merchantIds = byProvider.get("google_merchant_center");
  byProvider.delete("google_merchant_center");
  let google: GoogleProductRow[] = [];
  if (merchantIds) {
    const runs = await runsOf(merchantIds);
    if (runs.length) {
      google = mergeGoogleRows(
        await wh.rawGroupSums(ref, { syncRunIds: runs, source: "google_merchant_center", range, dims: ["channel", "sku", "product"], sums: ["impressions", "clicks"], limit: MAX_ROWS }),
      );
    }
  }
  const parts = await Promise.all(
    [...byProvider.entries()].map(async ([provider, ids]) => {
      const runs = await runsOf(ids);
      if (!runs.length) return { rows: [] as { keys: string[]; values: number[] }[], currency: null as string | null };
      const [rows, cur] = await Promise.all([
        wh.rawGroupSums(ref, { syncRunIds: runs, source: provider, range, dims: ["channel", "sku", "product"], sums: ["units", "orders", "sales", "refunds"], limit: MAX_ROWS }),
        wh.rawGroupSums(ref, { syncRunIds: runs, source: provider, range, dims: ["currency"], sums: ["sales"], limit: 5 }),
      ]);
      return { rows, currency: cur.find((c) => c.keys[0])?.keys[0] ?? null };
    }),
  );
  const raw = parts.flatMap((p) => p.rows);
  const rows = mergeProductRows(raw);
  return {
    status: "ok",
    range,
    rows,
    google,
    channels: channelTotals(rows),
    currency: parts.find((p) => p.currency)?.currency ?? null,
    truncated: parts.some((p) => p.rows.length >= MAX_ROWS),
  };
}
