import "server-only";
import { requireCompanyAccess, requireTab } from "./auth/authz";
import type { Queryable } from "./db";
import { getResourceForCompany, toDatasetRef } from "./registry/registry";
import type { Warehouse, WarehouseProvider } from "./warehouse/types";
import { spendChannel, toJourneyRows, type JourneyData } from "../lib/journey";

// Buyer journey: the person's first source × the source of the visit, from GA4's own small set
// (raw source "ga4_journey", switched on from the widget). Added up in the warehouse per source
// pair; grouped into plain channels here.

const MAX_ROWS = 5000;

export async function loadJourney(
  db: Queryable,
  getWarehouse: (p: WarehouseProvider) => Promise<Warehouse>,
  userId: string,
  companyId: string,
  range: { from: string; to: string },
): Promise<JourneyData> {
  await requireCompanyAccess(db, userId, companyId, "read");
  await requireTab(db, userId, companyId, ["dashboard", "analytics"]);
  const empty = (status: JourneyData["status"]): JourneyData => ({ status, range, rows: [], currency: null, spend: {}, ga4: null, truncated: false });
  const resource = await getResourceForCompany(db, companyId);
  if (!resource) return empty("no_dataset");
  if (resource.status !== "ready") return empty("preparing");

  const ga4 = (
    await db.query<{ id: string; settings: unknown }>(
      `select id, settings from public.company_connections
        where company_id = $1 and status <> 'disconnected' and provider_id = 'ga4'`,
      [companyId],
    )
  ).rows;
  if (ga4.length === 0) return empty("ready");
  const setOn = ga4.some((c) => (c.settings as { ga4_journey?: boolean } | null)?.ga4_journey === true);
  const runIds = (await db.query<{ id: string }>(`select id from public.sync_runs where connection_id = any($1::uuid[])`, [ga4.map((c) => c.id)])).rows.map((r) => r.id);

  const wh = await getWarehouse(resource.provider);
  const ref = toDatasetRef(resource);
  const [raw, daily] = await Promise.all([
    wh.rawGroupSums(ref, {
      syncRunIds: runIds,
      source: "ga4_journey",
      range,
      dims: ["firstUserSource", "firstUserMedium", "sessionSource", "sessionMedium"],
      sums: ["sessions", "keyEvents", "transactions", "totalRevenue"],
      limit: MAX_ROWS,
    }),
    wh.queryDaily(ref, range),
  ]);
  const rows = toJourneyRows(raw);
  const spend: Record<string, number> = {};
  for (const r of daily.rows) {
    if (!r.spend) continue;
    const ch = spendChannel(r.origin, r.source);
    spend[ch] = (spend[ch] ?? 0) + r.spend;
  }
  const currency = daily.rows.find((r) => r.origin === "ga4" && r.currency)?.currency ?? daily.rows.find((r) => r.currency)?.currency ?? null;
  return {
    status: "ready",
    range,
    rows,
    currency,
    spend,
    ga4: { connectionId: ga4[0]!.id, setOn, hasData: raw.length > 0 },
    truncated: raw.length >= MAX_ROWS,
  };
}
