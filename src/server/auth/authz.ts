import type { Queryable } from "../db";
import { allowedTabs, type TabKey } from "../../lib/tabs";

// Server-side authorization, independent of RLS (defence in depth). Every
// server action / route handler that uses the privileged pool or the warehouse
// MUST call one of these first. IDs are never trusted from the client: a forged
// or foreign company ID simply resolves to "no access".

export type CompanyAccess = "manage" | "read" | null;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class AccessDeniedError extends Error {
  constructor() {
    super("not found");
    this.name = "AccessDeniedError";
  }
}

export async function getCompanyAccess(db: Queryable, userId: string, companyId: string): Promise<CompanyAccess> {
  if (!UUID_RE.test(userId) || !UUID_RE.test(companyId)) return null;
  const r = await db.query<{ ws_role: string | null; c_role: string | null; status: string }>(
    `select c.status,
            (select wm.role from public.workspace_members wm where wm.workspace_id = c.workspace_id and wm.user_id = $1) as ws_role,
            (select cm.role from public.company_members cm where cm.company_id = c.id and cm.user_id = $1) as c_role
       from public.companies c where c.id = $2`,
    [userId, companyId],
  );
  const row = r.rows[0];
  if (!row) return null;
  if (row.ws_role && ["owner", "admin", "member"].includes(row.ws_role)) return "manage";
  if (row.c_role === "company_admin") return "manage";
  if (row.c_role === "company_viewer") return "read";
  return null;
}

export async function requireCompanyAccess(
  db: Queryable,
  userId: string,
  companyId: string,
  needed: "read" | "manage",
): Promise<{ access: "read" | "manage"; workspaceId: string }> {
  const access = await getCompanyAccess(db, userId, companyId);
  if (!access || (needed === "manage" && access !== "manage")) throw new AccessDeniedError();
  const ws = await db.query<{ workspace_id: string }>(`select workspace_id from public.companies where id = $1`, [companyId]);
  return { access, workspaceId: ws.rows[0]!.workspace_id };
}

export async function requireWorkspaceRole(
  db: Queryable,
  userId: string,
  workspaceId: string,
  roles: ("owner" | "admin" | "member")[],
): Promise<void> {
  if (!UUID_RE.test(workspaceId)) throw new AccessDeniedError();
  const r = await db.query<{ role: string }>(`select role from public.workspace_members where workspace_id = $1 and user_id = $2`, [
    workspaceId,
    userId,
  ]);
  const role = r.rows[0]?.role;
  if (!role || !roles.includes(role as never)) throw new AccessDeniedError();
}

/**
 * Tabs of a company the user may open (empty = no access). Same rules as the menu
 * (src/lib/tabs.ts); data routes use it so a hidden tab's data is refused too.
 */
export async function getCompanyTabs(db: Queryable, userId: string, companyId: string): Promise<TabKey[]> {
  if (!UUID_RE.test(userId) || !UUID_RE.test(companyId)) return [];
  const r = await db.query<{ ws_role: string | null; c_role: string | null; c_tabs: string[] | null }>(
    `select (select wm.role from public.workspace_members wm where wm.workspace_id = c.workspace_id and wm.user_id = $1) as ws_role,
            cm.role as c_role, cm.tabs as c_tabs
       from public.companies c
       left join public.company_members cm on cm.company_id = c.id and cm.user_id = $1
      where c.id = $2`,
    [userId, companyId],
  );
  const row = r.rows[0];
  if (!row) return [];
  if (row.ws_role && ["owner", "admin", "member"].includes(row.ws_role)) return allowedTabs(row.ws_role, null);
  if (row.c_role === "company_admin" || row.c_role === "company_viewer") return allowedTabs(null, row.c_tabs);
  return [];
}

/** Refuses (as "not found") unless the user may open at least one of the given tabs. */
export async function requireTab(db: Queryable, userId: string, companyId: string, anyOf: TabKey[]): Promise<void> {
  const tabs = await getCompanyTabs(db, userId, companyId);
  if (!anyOf.some((t) => tabs.includes(t))) throw new AccessDeniedError();
}
