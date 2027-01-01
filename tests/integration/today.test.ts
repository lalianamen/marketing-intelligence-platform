import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { markAnswered, saveLeads, updateLead } from "@/server/leads";
import { loadSlow, quickTasks, waitingCount } from "@/server/today";
import { TAB_KEYS } from "@/lib/tabs";
import { cfg, createCompany, createVerifiedUser, pool, type TestUser, workerDeps } from "./helpers";

let owner: TestUser;
let id: string;
let other: string;
const company = () => ({ id, timezone: "UTC" });
const all = [...TAB_KEYS];
const keys = async (tabs = all) => (await quickTasks(pool, company(), tabs)).map((x) => x.key.replace(/-[0-9a-f-]{36}$/, ""));

beforeAll(async () => {
  owner = await createVerifiedUser("today");
  id = await createCompany(owner, "Today Co");
  other = await createCompany(owner, "Other Co");
});
afterAll(() => pool.end());

describe("today", () => {
  it("a new company is asked to connect something", async () => {
    expect(await keys()).toEqual(["connect"]);
    expect(await keys(["dashboard"])).toEqual([]);
  });

  it("an unfinished launch of the first ad comes first, until it is done or put aside", async () => {
    await pool.query(`insert into public.company_starts (company_id, workspace_id, facts) values ($1, $2, '{}')`, [id, owner.workspaceId]);
    expect(await keys()).toEqual(["start", "connect"]);
    expect(await keys(["dashboard"])).toEqual([]);
    await pool.query(`update public.company_starts set done_at = now() where company_id = $1`, [id]);
    expect(await keys()).toEqual(["connect"]);
  });

  it("people waiting, then broken sources, then unfinished ones; other companies do not mix in", async () => {
    const add = (provider: string, status: string, active: boolean) =>
      pool.query(`insert into public.company_connections (workspace_id, company_id, provider_id, mode, status, external_account_id, activated_at) values ($1, $2, $3, 'live', $4, 'a', case when $5 then now() end)`, [owner.workspaceId, id, provider, status, active]);
    await add("stripe", "connected", false);
    await add("ga4", "expired", true);
    const at = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
    await saveLeads(pool, { companyId: id, workspaceId: owner.workspaceId }, [
      { source: "form", externalId: "1", kind: "form", name: "Maria", phone: "8185550143", receivedAt: at(1) },
      { source: "form", externalId: "2", kind: "form", phone: "8185550143", receivedAt: at(2) },
      { source: "callrail", externalId: "3", kind: "call", phone: "8185550177", missed: true, receivedAt: at(5) },
    ]);
    await saveLeads(pool, { companyId: other, workspaceId: owner.workspaceId }, [{ source: "form", externalId: "1", kind: "form", phone: "8185550143", receivedAt: at(1) }]);
    expect(await keys()).toEqual(["lead", "leads-rest", "source", "setup"]);
    expect(await waitingCount(pool, id)).toBe(2);
  });

  it("“already answered” closes every try of that person, keeps the note and touches nobody else", async () => {
    const maria = (await pool.query(`select id from public.leads where company_id = $1 and external_id = '1'`, [id])).rows[0].id;
    await updateLead(pool, id, maria, { status: "new", amount: null, note: "gate code 12" });
    await markAnswered(pool, other, maria);
    expect(await waitingCount(pool, id)).toBe(2);
    await markAnswered(pool, id, maria);
    const rows = (await pool.query(`select external_id, status, note from public.leads where company_id = $1 order by external_id`, [id])).rows;
    expect(rows.map((r) => r.status)).toEqual(["talking", "talking", "new"]);
    expect(rows[0].note).toBe("gate code 12");
    expect(await waitingCount(pool, other)).toBe(1);
  });

  it("numbers that do not answer leave the screen working", async () => {
    const deps = await workerDeps();
    expect(await loadSlow(pool, deps.getWarehouse, "00000000-0000-4000-8000-000000000000", company(), all, cfg)).toEqual({ facts: null, tasks: [] });
  });
});
