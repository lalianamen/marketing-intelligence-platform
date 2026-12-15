import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { randomUUID } from "node:crypto";
import { getCompanyTabs, requireTab } from "@/server/auth/authz";
import { inviteUser, loadCompanyPeople, setMemberTabs } from "@/server/team/team";
import { getDashboard, listResults, resetDashboard, saveResults, updateDashboard } from "@/server/dashboard/dashboard";
import { listBoards } from "@/server/analytics/boards";
import { loadBoardData } from "@/server/analytics/engine";
import { getDashboardData } from "@/server/metrics/dashboard";
import { dashboardTemplate } from "@/lib/boards";
import { GRANTABLE_TABS, TAB_KEYS } from "@/lib/tabs";
import { rowKey } from "@/server/ingestion/normalize";
import type { NormalizedRow } from "@/lib/model";
import { drain } from "@/worker/worker";
import { adminClient, anonClient, createCompany, createVerifiedUser, localWarehouse, onlyCompanies, pool, type TestUser, workerDeps } from "./helpers";

let owner: TestUser;
let company: string;

function adRow(date: string, spend: number): NormalizedRow {
  const base = { metric_date: date, origin: "google_ads" as const, source: "google_ads", account_id: "acc", campaign_id: "c1" };
  return {
    ...base, row_key: rowKey(base), account_name: null, campaign_name: null, currency: "USD", source_timezone: "UTC",
    impressions: 100, clicks: 10, spend, sessions: null, conversions: null, conversion_type: null, leads: null,
    attributed_revenue: null, billed_revenue: null, data_status: "final", is_simulated: false, sync_run_id: "run-1", updated_at: new Date().toISOString(),
  };
}

async function signUp(email: string): Promise<TestUser> {
  const password = `Pw-${randomUUID()}1a`;
  const { data, error } = await adminClient().auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const client = anonClient();
  await client.auth.signInWithPassword({ email, password });
  const ws = await client.rpc("bootstrap_workspace", {});
  return { id: data.user!.id, email, client, workspaceId: ws.data as string };
}

beforeAll(async () => {
  owner = await createVerifiedUser("agency");
  company = await createCompany(owner, "Cool Air");
  await onlyCompanies([company]);
  await drain(await workerDeps());
  await pool.query(
    `insert into public.company_connections (workspace_id, company_id, provider_id, mode, status, external_account_id, activated_at)
     values ($1, $2, 'google_ads', 'live', 'connected', 'acc', now())`,
    [owner.workspaceId, company],
  );
  const r = (await pool.query(`select * from public.analytics_resources where company_id = $1`, [company])).rows[0];
  const ref = { provider: "local" as const, projectId: r.project_id, datasetId: r.dataset_id, location: r.location };
  const wh = await localWarehouse();
  // November: $10 a day on Google Ads (30 days = $300).
  const days = Array.from({ length: 30 }, (_, i) => `2026-11-${String(i + 1).padStart(2, "0")}`);
  await wh.upsertNormalized(ref, days.map((d) => adRow(d, 10)));
  await wh.rebuildMart(ref, { from: "2026-11-01", to: "2026-11-30" });
});
afterAll(async () => {
  await pool.end();
});

describe("tabs per invited person", () => {
  it("the agency sees every tab; an invited client sees only the ticked ones, and data routes refuse the rest", async () => {
    expect(await getCompanyTabs(pool, owner.id, company)).toEqual([...TAB_KEYS]);
    const email = `client-${randomUUID().slice(0, 8)}@example.test`;
    expect(await inviteUser(pool, owner.id, { workspaceId: owner.workspaceId, email, role: "company_viewer", companyIds: [company], tabs: ["dashboard", "connections"] })).toBeNull();
    const c = await signUp(email);
    await c.client.rpc("accept_my_invitations", {});
    expect(await getCompanyTabs(pool, c.id, company)).toEqual(["dashboard", "connections"]);
    await expect(requireTab(pool, c.id, company, ["assistant"])).rejects.toThrow();
    await expect(requireTab(pool, c.id, company, ["dashboard"])).resolves.toBeUndefined();
    // Dashboard data is readable; Analytics' own data is too only through the dashboard widgets.
    await expect(getDashboard(pool, c.id, company)).resolves.toMatchObject({ access: "read" });
    // Narrow to Connectors only: the dashboard and its numbers are refused on the server.
    expect(await setMemberTabs(pool, owner.id, { workspaceId: owner.workspaceId, userId: c.id, companyId: company, tabs: ["connections"] })).toBeNull();
    await expect(getDashboard(pool, c.id, company)).rejects.toThrow();
    await expect(loadBoardData(pool, async () => localWarehouse(), c.id, company, { from: "2026-11-01", to: "2026-11-30" }, [])).rejects.toThrow();
    await expect(getDashboardData(pool, async () => localWarehouse(), c.id, company, { from: "2026-11-01", to: "2026-11-30" })).rejects.toThrow();
    // An empty list is refused; "Access" can never be granted.
    expect(await setMemberTabs(pool, owner.id, { workspaceId: owner.workspaceId, userId: c.id, companyId: company, tabs: [] })).toMatch(/at least one/);
    await setMemberTabs(pool, owner.id, { workspaceId: owner.workspaceId, userId: c.id, companyId: company, tabs: ["access" as never, "dashboard"] });
    expect(await getCompanyTabs(pool, c.id, company)).toEqual(["dashboard"]);
    const people = await loadCompanyPeople(pool, owner.id, owner.workspaceId, company);
    expect(people.members.find((m) => m.userId === c.id)?.tabs).toEqual(["dashboard"]);
    // Only the workspace owner/admin manages this.
    await expect(setMemberTabs(pool, c.id, { workspaceId: owner.workspaceId, userId: c.id, companyId: company, tabs: GRANTABLE_TABS })).rejects.toThrow();
    await expect(loadCompanyPeople(pool, c.id, owner.workspaceId, company)).rejects.toThrow();
  });

  it("people invited before tabs existed keep every tab except Access", async () => {
    const old = await createVerifiedUser("oldviewer");
    await pool.query(`insert into public.company_members (company_id, workspace_id, user_id, role) values ($1, $2, $3, 'company_viewer')`, [company, owner.workspaceId, old.id]);
    expect(await getCompanyTabs(pool, old.id, company)).toEqual(GRANTABLE_TABS);
  });

  it("the invitation's tabs are kept until it is accepted", async () => {
    const email = `later-${randomUUID().slice(0, 8)}@example.test`;
    await inviteUser(pool, owner.id, { workspaceId: owner.workspaceId, email, role: "company_viewer", companyIds: [company], tabs: ["dashboard", "funnel"] });
    expect((await loadCompanyPeople(pool, owner.id, owner.workspaceId, company)).invitations.find((i) => i.email === email)?.tabs).toEqual(["dashboard", "funnel"]);
    const u = await signUp(email);
    await u.client.rpc("accept_my_invitations", {});
    expect(await getCompanyTabs(pool, u.id, company)).toEqual(["dashboard", "funnel"]);
  });
});

describe("company dashboard", () => {
  it("is created once from the template, is separate from Analytics boards, and can be changed and reset", async () => {
    const d = await getDashboard(pool, owner.id, company);
    expect(d.blocks.map((b) => b.type)).toEqual(dashboardTemplate().map((b) => b.type));
    expect((await getDashboard(pool, owner.id, company)).id).toBe(d.id);
    expect((await listBoards(pool, owner.id, company)).boards.some((b) => b.id === d.id)).toBe(false);
    await updateDashboard(pool, owner.id, company, (bs) => [{ ...bs.find((b) => b.type === "note")!, text: "Launched AC repair ads" }]);
    const changed = await getDashboard(pool, owner.id, company);
    expect(changed.blocks).toHaveLength(1);
    expect(changed.blocks[0]!.text).toBe("Launched AC repair ads");
    await resetDashboard(pool, owner.id, company);
    expect((await getDashboard(pool, owner.id, company)).blocks).toHaveLength(dashboardTemplate().length);
  });

  it("a viewer cannot change the dashboard or enter results", async () => {
    const v = await createVerifiedUser("dashviewer");
    await pool.query(`insert into public.company_members (company_id, workspace_id, user_id, role, tabs) values ($1, $2, $3, 'company_viewer', '{dashboard}')`, [company, owner.workspaceId, v.id]);
    await expect(updateDashboard(pool, v.id, company, () => [])).rejects.toThrow();
    await expect(saveResults(pool, v.id, company, { month: "2026-11", leads: "1", sales: "1", revenue: "1", currency: "USD" })).rejects.toThrow();
  });

  it("spent vs got back: ad spend from Google Ads, money back typed in by hand, ROAS and cost per sale", async () => {
    await saveResults(pool, owner.id, company, { month: "2026-11", leads: "60", sales: "12", revenue: "$1,500", currency: "USD" });
    expect((await listResults(pool, owner.id, company))[0]).toMatchObject({ month: "2026-11-01", leads: 60, sales: 12, revenue: 1500 });
    const blocks = dashboardTemplate().map((b, i) => ({ ...b, id: `blk${String(i).padStart(5, "0")}` }));
    const data = await loadBoardData(pool, async () => localWarehouse(), owner.id, company, { from: "2026-11-01", to: "2026-11-30" }, [
      ...blocks,
      { id: "roas0001", type: "metric", title: "ROAS", series: [{ expr: "x.roas" }, { expr: "x.cost_per_sale" }, { expr: "x.roi" }], chart: "number", grain: "day", compare: false, width: "quarter" },
    ]);
    const hero = data.blocks.find((b) => b.block.type === "hero")!;
    expect(hero.available).toBe(true);
    expect(hero.series[0]!.total).toBeCloseTo(300, 6);
    expect(hero.series[1]!.total).toBeCloseTo(1500, 6);
    const ratios = data.blocks.find((b) => b.block.id === "roas0001")!;
    expect(ratios.series[0]!.total).toBeCloseTo(5, 6);
    expect(ratios.series[1]!.total).toBeCloseTo(25, 6);
    expect(ratios.series[2]!.total).toBeCloseTo(400, 6);
    // Half the month gets half the typed-in month.
    const half = await loadBoardData(pool, async () => localWarehouse(), owner.id, company, { from: "2026-11-01", to: "2026-11-15" }, blocks);
    expect(half.blocks.find((b) => b.block.type === "hero")!.series[1]!.total).toBeCloseTo(750, 6);
    // Emptying every number deletes the month.
    await saveResults(pool, owner.id, company, { month: "2026-11", leads: "", sales: "", revenue: "", currency: "USD" });
    expect(await listResults(pool, owner.id, company)).toEqual([]);
  });
});
