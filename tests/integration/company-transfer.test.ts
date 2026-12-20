import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { randomUUID } from "node:crypto";
import { storeValidatedUpload } from "@/server/ingestion/uploads";
import { createLiveConnection } from "@/server/oauth/connect";
import { getCompanyAccess } from "@/server/auth/authz";
import { drain } from "@/worker/worker";
import { adminClient, anonClient, cfg, createCompany, createVerifiedUser, localWarehouse, onlyCompanies, pool, type TestUser, workerDeps } from "./helpers";

let agency: TestUser;
let stranger: TestUser;

beforeAll(async () => {
  agency = await createVerifiedUser("agency");
  stranger = await createVerifiedUser("stranger");
});
afterAll(async () => {
  await pool.end();
});

/** A confirmed user with a known email (the business owner). */
async function signUp(email: string): Promise<TestUser> {
  const password = `Pw-${randomUUID()}1a`;
  const { data, error } = await adminClient().auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const client = anonClient();
  await client.auth.signInWithPassword({ email, password });
  const ws = await client.rpc("bootstrap_workspace", {});
  return { id: data.user!.id, email, client, workspaceId: ws.data as string };
}

const CSV = "date,source,campaign_name,currency,spend,clicks\n2026-11-01,google,Brand,USD,10.50,7\n";

async function readyCompany(name: string) {
  const c = await createCompany(agency, name);
  await onlyCompanies([c]);
  const deps = await workerDeps();
  await drain(deps);
  const up = await storeValidatedUpload(pool, { userId: agency.id, companyId: c, filename: "d.csv", text: CSV, byteSize: CSV.length, now: new Date("2026-11-23T12:00:00Z") });
  expect((await agency.client.rpc("queue_csv_import", { p_upload_id: up.uploadId })).error).toBeNull();
  await drain(deps);
  const r = (await pool.query(`select * from public.analytics_resources where company_id = $1`, [c])).rows[0];
  expect(r.status).toBe("ready");
  // A source connected with the agency's own Google sign-in.
  await createLiveConnection(pool, {
    workspaceId: agency.workspaceId,
    companyId: c,
    userId: agency.id,
    provider: "ga4",
    account: { id: "123", name: "Shop site", group: "" },
    refreshToken: "agency-refresh-token",
    scopes: [],
    encryptionKey: cfg.tokenEncryptionKey!,
  });
  return { c, ref: { provider: "local" as const, projectId: r.project_id, datasetId: r.dataset_id, location: r.location } };
}

describe("hand a company over to its business owner", () => {
  it("moves the whole company into the owner's workspace; the agency leaves", async () => {
    const { c, ref } = await readyCompany("Glendale Body Shop");
    const email = `owner-${randomUUID().slice(0, 8)}@example.test`;

    // Only the workspace owner/admin may offer it; not to themselves.
    expect((await stranger.client.rpc("offer_company_transfer", { p_company_id: c, p_email: email })).error?.message).toMatch(/not found/);
    expect((await agency.client.rpc("offer_company_transfer", { p_company_id: c, p_email: agency.email })).error?.message).toMatch(/yourself/);
    const offer = await agency.client.rpc("offer_company_transfer", { p_company_id: c, p_email: email.toUpperCase() });
    expect(offer.error).toBeNull();
    expect((await agency.client.rpc("company_transfer_offer", { p_company_id: c })).data).toMatchObject([{ id: offer.data, to_email: email, keep_sender_access: false }]);

    // Someone else cannot see or take the offer.
    expect((await stranger.client.rpc("my_company_transfers", {})).data).toEqual([]);
    expect((await stranger.client.rpc("accept_company_transfer", { p_transfer_id: offer.data })).error?.message).toMatch(/not found/);

    const owner = await signUp(email);
    const mine = await owner.client.rpc("my_company_transfers", {});
    expect(mine.data).toMatchObject([{ id: offer.data, company_name: "Glendale Body Shop", from_email: agency.email }]);
    const acc = await owner.client.rpc("accept_company_transfer", { p_transfer_id: offer.data });
    expect(acc.error).toBeNull();
    expect(acc.data).toBe(c);

    // Same company, same data space; every row now in the owner's workspace.
    expect((await pool.query(`select workspace_id, created_by from public.companies where id = $1`, [c])).rows[0]).toEqual({ workspace_id: owner.workspaceId, created_by: owner.id });
    const left = await pool.query(
      `select a.table_name from information_schema.columns a
         join information_schema.columns b on b.table_schema = a.table_schema and b.table_name = a.table_name and b.column_name = 'company_id'
        where a.table_schema = 'public' and a.column_name = 'workspace_id' and a.table_name <> 'companies'`,
    );
    for (const { table_name } of left.rows) {
      // The old workspace keeps only one line of its own history: "handed over".
      const keep = table_name === "audit_logs" ? ` and action <> 'company.transferred_out'` : "";
      const n = (await pool.query(`select count(*)::int n from public.${table_name} where company_id = $1 and workspace_id <> $2${keep}`, [c, owner.workspaceId])).rows[0].n;
      expect(n, table_name).toBe(0);
    }
    expect((await pool.query(`select count(*)::int n from public.connection_secrets where company_id = $1`, [c])).rows[0].n).toBe(1);

    // The agency has no access any more; the owner manages it.
    expect(await getCompanyAccess(pool, agency.id, c)).toBeNull();
    expect((await agency.client.from("companies").select("id").eq("id", c)).data).toEqual([]);
    expect(await getCompanyAccess(pool, owner.id, c)).toBe("manage");
    expect((await owner.client.from("companies").select("id").eq("id", c)).data).toEqual([{ id: c }]);

    // The owner is told which sign-ins came from before the handover, and can hide the note.
    const hints = await owner.client.rpc("company_transfer_hints", { p_company_id: c });
    expect(hints.data).toMatchObject([{ kind: "connection", provider: "ga4" }]);
    expect((await agency.client.rpc("company_transfer_hints", { p_company_id: c })).data).toEqual([]);
    await owner.client.rpc("dismiss_company_transfer_hints", { p_company_id: c });
    expect((await owner.client.rpc("company_transfer_hints", { p_company_id: c })).data).toEqual([]);

    // The offer is used up.
    expect((await owner.client.rpc("accept_company_transfer", { p_transfer_id: offer.data })).error?.message).toMatch(/not found/);

    // The data space still has the old workspace label; deleting the company still removes it.
    const wh = await localWarehouse();
    expect((await wh.getDatasetLabels(ref))?.mip_workspace).toBe(agency.workspaceId);
    expect((await owner.client.rpc("delete_company", { p_company_id: c, p_confirm_name: "Glendale Body Shop" })).error).toBeNull();
    await drain(await workerDeps());
    expect(await wh.getDatasetLabels(ref)).toBeNull();
    expect((await pool.query(`select count(*)::int n from public.companies where id = $1`, [c])).rows[0].n).toBe(0);
  });

  it("can keep the agency on as Editor; decline and cancel change nothing", async () => {
    const c = await createCompany(agency, "Keep Me Editor");
    await onlyCompanies([c]);
    await drain(await workerDeps());
    const email = `owner2-${randomUUID().slice(0, 8)}@example.test`;
    const owner = await signUp(email);

    // Cancelled by the agency: gone for the owner.
    const first = await agency.client.rpc("offer_company_transfer", { p_company_id: c, p_email: email, p_keep_access: true });
    await agency.client.rpc("cancel_company_transfer", { p_transfer_id: first.data });
    expect((await owner.client.rpc("my_company_transfers", {})).data).toEqual([]);

    // Declined by the owner: the company stays with the agency.
    const second = await agency.client.rpc("offer_company_transfer", { p_company_id: c, p_email: email, p_keep_access: true });
    await owner.client.rpc("decline_company_transfer", { p_transfer_id: second.data });
    expect((await pool.query(`select workspace_id from public.companies where id = $1`, [c])).rows[0].workspace_id).toBe(agency.workspaceId);

    const third = await agency.client.rpc("offer_company_transfer", { p_company_id: c, p_email: email, p_keep_access: true });
    expect((await owner.client.rpc("accept_company_transfer", { p_transfer_id: third.data })).error).toBeNull();
    expect((await pool.query(`select workspace_id from public.companies where id = $1`, [c])).rows[0].workspace_id).toBe(owner.workspaceId);
    expect(await getCompanyAccess(pool, agency.id, c)).toBe("manage");
    expect((await pool.query(`select role, workspace_id from public.company_members where company_id = $1 and user_id = $2`, [c, agency.id])).rows[0]).toEqual({
      role: "company_admin",
      workspace_id: owner.workspaceId,
    });
    // As Editor the agency can no longer hand it over or delete it.
    expect((await agency.client.rpc("offer_company_transfer", { p_company_id: c, p_email: "x@example.test" })).error?.message).toMatch(/not found/);
  });
});
