import { requireCompanyAccess, requireTab } from "../auth/authz";
import type { Queryable } from "../db";
import { type Block, dashboardTemplate, MAX_BLOCKS, newBlockId, sanitizeBlocks } from "../../lib/boards";
import { BoardError } from "../analytics/boards";
import { loadManualResults, type ManualMonth } from "../analytics/engine";

// The company dashboard: one board (kind = 'dashboard') per company, made from widgets. Everyone
// who may open the Dashboard tab sees it; owners, admins and editors ("manage") change it.
// Created from the template of the company's business type the first time it is opened.

export interface Dashboard {
  id: string;
  blocks: Block[];
  access: "read" | "manage";
}

function freshBlocks(businessType: string | null): Block[] {
  return dashboardTemplate(businessType).map((b) => ({ ...b, id: newBlockId() }));
}

export async function getDashboard(db: Queryable, userId: string, companyId: string): Promise<Dashboard> {
  const { access, workspaceId } = await requireCompanyAccess(db, userId, companyId, "read");
  await requireTab(db, userId, companyId, ["dashboard"]);
  const found = await db.query<{ id: string; blocks: unknown }>(`select id, blocks from public.analytics_boards where company_id = $1 and kind = 'dashboard'`, [companyId]);
  if (found.rows[0]) return { id: found.rows[0].id, blocks: sanitizeBlocks(found.rows[0].blocks), access };
  const bt = (await db.query<{ business_type: string | null }>(`select business_type from public.companies where id = $1`, [companyId])).rows[0]?.business_type ?? null;
  // Two first visits at once: the unique index keeps one; the loser reads it back.
  await db.query(
    `insert into public.analytics_boards (workspace_id, company_id, name, position, kind, blocks, created_by, updated_by)
     values ($1, $2, 'Dashboard', 0, 'dashboard', $3, $4, $4)
     on conflict (company_id) where kind = 'dashboard' do nothing`,
    [workspaceId, companyId, JSON.stringify(freshBlocks(bt)), userId],
  );
  const row = (await db.query<{ id: string; blocks: unknown }>(`select id, blocks from public.analytics_boards where company_id = $1 and kind = 'dashboard'`, [companyId])).rows[0]!;
  return { id: row.id, blocks: sanitizeBlocks(row.blocks), access };
}

async function manage(db: Queryable, userId: string, companyId: string): Promise<void> {
  await requireCompanyAccess(db, userId, companyId, "manage");
  await requireTab(db, userId, companyId, ["dashboard"]);
}

/** Applies a change to the dashboard's widgets (always re-cleaned before saving). */
export async function updateDashboard(db: Queryable, userId: string, companyId: string, change: (blocks: Block[]) => Block[]): Promise<void> {
  await manage(db, userId, companyId);
  const d = await getDashboard(db, userId, companyId);
  const next = sanitizeBlocks(change(d.blocks.map((b) => ({ ...b, series: b.series.map((s) => ({ ...s })) }))));
  if (next.length > MAX_BLOCKS) throw new BoardError(`A dashboard can have at most ${MAX_BLOCKS} widgets.`);
  await db.query(`update public.analytics_boards set blocks = $3, updated_by = $2, updated_at = now() where id = $1 and company_id = $4 and kind = 'dashboard'`, [d.id, userId, JSON.stringify(next), companyId]);
}

/** Back to the standard widgets of the company's business type. */
export async function resetDashboard(db: Queryable, userId: string, companyId: string): Promise<void> {
  await manage(db, userId, companyId);
  const bt = (await db.query<{ business_type: string | null }>(`select business_type from public.companies where id = $1`, [companyId])).rows[0]?.business_type ?? null;
  await updateDashboard(db, userId, companyId, () => freshBlocks(bt));
}

/** Hand-entered monthly results (read: anyone who may open the Dashboard tab). */
export async function listResults(db: Queryable, userId: string, companyId: string): Promise<ManualMonth[]> {
  await requireCompanyAccess(db, userId, companyId, "read");
  await requireTab(db, userId, companyId, ["dashboard"]);
  return loadManualResults(db, companyId);
}

const num = (v: string, max: number, money = false): number | null => {
  const t = v.replace(/[\s,$]/g, "");
  if (!t) return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0 || n > max) throw new BoardError("Numbers must be zero or more.");
  return money ? Math.round(n * 100) / 100 : Math.round(n);
};

/** Saves (or clears, when every number is empty) one month of hand-entered results. */
export async function saveResults(
  db: Queryable,
  userId: string,
  companyId: string,
  input: { month: string; leads: string; sales: string; revenue: string; currency: string },
): Promise<void> {
  const { workspaceId } = await requireCompanyAccess(db, userId, companyId, "manage");
  await requireTab(db, userId, companyId, ["dashboard"]);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(input.month)) throw new BoardError("Choose a month.");
  const month = `${input.month}-01`;
  const leads = num(input.leads, 1e8);
  const sales = num(input.sales, 1e8);
  const revenue = num(input.revenue, 1e11, true);
  const currency = /^[A-Z]{3}$/.test(input.currency) ? input.currency : "USD";
  if (leads === null && sales === null && revenue === null) {
    await db.query(`delete from public.company_results where company_id = $1 and month = $2`, [companyId, month]);
    return;
  }
  await db.query(
    `insert into public.company_results (company_id, workspace_id, month, leads, sales, revenue, currency, updated_by)
     values ($1, $2, $3, $4, $5, $6, $7, $8)
     on conflict (company_id, month) do update
       set leads = excluded.leads, sales = excluded.sales, revenue = excluded.revenue, currency = excluded.currency,
           updated_by = excluded.updated_by, updated_at = now()`,
    [companyId, workspaceId, month, leads, sales, revenue, currency, userId],
  );
}
