import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { deleteAiKey, getAiKey, listAiKeys, saveAiKey } from "@/server/assistant/credentials";
import { runTool } from "@/server/assistant/tools";
import { rowKey } from "@/server/ingestion/normalize";
import type { NormalizedRow } from "@/lib/model";
import { drain } from "@/worker/worker";
import { cfg, createCompany, createVerifiedUser, localWarehouse, onlyCompanies, pool, type TestUser, workerDeps } from "./helpers";

let owner: TestUser;
let viewer: TestUser;
let stranger: TestUser;
let company: string;

const FAKE_KEY = "sk-ant-test0-" + "a".repeat(40); // secret-scan:allow-fixture

function row(date: string, origin: "google_search_console" | "stripe", m: Partial<NormalizedRow>): NormalizedRow {
  const base = { metric_date: date, origin, source: origin, account_id: "acc", campaign_id: origin === "stripe" ? "stripe:usd" : "google_search" };
  return {
    ...base,
    row_key: rowKey(base),
    account_name: null,
    campaign_name: null,
    currency: origin === "stripe" ? "USD" : null,
    source_timezone: "UTC",
    impressions: null,
    clicks: null,
    spend: null,
    sessions: null,
    conversions: null,
    conversion_type: null,
    leads: null,
    attributed_revenue: null,
    billed_revenue: null,
    data_status: "final",
    is_simulated: false,
    sync_run_id: "run-1",
    updated_at: new Date().toISOString(),
    ...m,
  };
}

const ctxFor = (u: TestUser) => ({
  db: pool,
  getWarehouse: async () => localWarehouse(),
  userId: u.id,
  company: { id: company, name: "Assistant Co", timezone: "UTC", website: null },
});

beforeAll(async () => {
  owner = await createVerifiedUser("assistant");
  company = await createCompany(owner, "Assistant Co");
  await onlyCompanies([company]);
  await drain(await workerDeps());
  viewer = await createVerifiedUser("assistantviewer");
  await pool.query(`insert into public.company_members (company_id, workspace_id, user_id, role) values ($1, $3, $2, 'company_viewer')`, [company, viewer.id, owner.workspaceId]);
  stranger = await createVerifiedUser("assistantstranger");
  await pool.query(
    `insert into public.company_connections (workspace_id, company_id, provider_id, mode, status, external_account_id, activated_at, data_as_of)
     values ($1, $2, 'google_search_console', 'live', 'connected', 'acc', now(), '2026-11-04'), ($1, $2, 'stripe', 'live', 'connected', 'acc', now(), '2026-11-04')`,
    [owner.workspaceId, company],
  );
  const r = (await pool.query(`select * from public.analytics_resources where company_id = $1`, [company])).rows[0];
  const ref = { provider: "local" as const, projectId: r.project_id, datasetId: r.dataset_id, location: r.location };
  const wh = await localWarehouse();
  await wh.upsertNormalized(ref, [
    row("2026-11-01", "stripe", { billed_revenue: 20 }),
    row("2026-11-03", "google_search_console", { clicks: 10, impressions: 200 }),
    row("2026-11-03", "stripe", { billed_revenue: 50 }),
    row("2026-11-04", "stripe", { billed_revenue: 30 }),
  ]);
  await wh.rebuildMart(ref, { from: "2026-10-30", to: "2026-11-05" });
});
afterAll(async () => {
  await pool.end();
});

describe("AI keys", () => {
  it("are stored encrypted, per person, and can be removed", async () => {
    await saveAiKey(pool, cfg.tokenEncryptionKey!, owner.id, "anthropic", FAKE_KEY);
    const stored = (await pool.query(`select ciphertext, key_hint from public.user_ai_credentials where user_id = $1`, [owner.id])).rows[0];
    expect(stored.ciphertext).not.toContain("sk-ant");
    expect(stored.key_hint).toBe("aaaa");
    expect(await getAiKey(pool, cfg.tokenEncryptionKey!, owner.id, "anthropic")).toBe(FAKE_KEY);
    expect(await getAiKey(pool, cfg.tokenEncryptionKey!, viewer.id, "anthropic")).toBeNull();
    expect((await listAiKeys(pool, owner.id)).map((k) => k.hint)).toEqual(["aaaa"]);
    // A ciphertext copied to another person's row does not decrypt.
    await pool.query(`insert into public.user_ai_credentials (user_id, provider, ciphertext, key_hint) values ($1, 'anthropic', $2, 'aaaa')`, [viewer.id, stored.ciphertext]);
    await expect(getAiKey(pool, cfg.tokenEncryptionKey!, viewer.id, "anthropic")).rejects.toThrow();
    await deleteAiKey(pool, viewer.id, "anthropic");
    await deleteAiKey(pool, owner.id, "anthropic");
    expect(await listAiKeys(pool, owner.id)).toEqual([]);
  });

  it("the app's browser roles cannot read the table", async () => {
    const r = await pool.query(`select has_table_privilege('authenticated', 'public.user_ai_credentials', 'select') as a, has_table_privilege('anon', 'public.user_ai_credentials', 'select') as b`);
    expect(r.rows[0]).toEqual({ a: false, b: false });
  });
});

describe("Assistant data tools on real stored data", () => {
  it("list_metrics shows the connected sources' metrics", async () => {
    const out = JSON.parse(await runTool(ctxFor(owner), "list_metrics", {}));
    expect(out.metrics.map((m: { id: string }) => m.id)).toEqual(expect.arrayContaining(["gsc.clicks", "stripe.revenue", "gsc.ctr"]));
  });

  it("get_metrics: totals, previous period and per-day values from the same engine as Analytics", async () => {
    const out = JSON.parse(await runTool(ctxFor(owner), "get_metrics", { metrics: ["stripe.revenue", "stripe.revenue / gsc.clicks"], from: "2026-11-03", to: "2026-11-04", grain: "day" }));
    expect(out.period).toEqual({ from: "2026-11-03", to: "2026-11-04" });
    expect(out.series[0].total).toBe(80);
    expect(out.series[0].previous_period_total).toBe(20); // Nov 1–2
    expect(out.series[0].points).toEqual([{ day: "2026-11-03", value: 50 }, { day: "2026-11-04", value: 30 }]);
    expect(out.series[1].total).toBe(8);
  });

  it("a viewer can ask; someone without access cannot", async () => {
    const out = JSON.parse(await runTool(ctxFor(viewer), "get_metrics", { metrics: ["stripe.revenue"], from: "2026-11-03", to: "2026-11-04" }));
    expect(out.series[0].total).toBe(80);
    await expect(runTool(ctxFor(stranger), "get_metrics", { metrics: ["stripe.revenue"] })).rejects.toThrow(/not found/i);
  });

  it("get_data_status lists sources and how far data goes; get_funnel says when no app database is connected", async () => {
    const status = JSON.parse(await runTool(ctxFor(owner), "get_data_status", {}));
    expect(status.sources.map((s: { data_until: string }) => s.data_until)).toEqual(["2026-11-04", "2026-11-04"]);
    const funnel = JSON.parse(await runTool(ctxFor(owner), "get_funnel", {}));
    expect(funnel.connected).toBe(false);
  });
});

describe("AI settings (kept on the platform, per person)", () => {
  it("saves each person's own settings; defaults are all off", async () => {
    const { getAiSettings, saveAiSettings } = await import("@/server/assistant/settings");
    expect(await getAiSettings(pool, viewer.id)).toEqual({ instructions: "", webSearch: false, webFetch: false, codeExecution: false });
    await saveAiSettings(pool, owner.id, { instructions: "Short answers.", webSearch: true, webFetch: false, codeExecution: true });
    expect(await getAiSettings(pool, owner.id)).toEqual({ instructions: "Short answers.", webSearch: true, webFetch: false, codeExecution: true });
    expect((await getAiSettings(pool, viewer.id)).webSearch).toBe(false);
  });

  it("stores connector tokens encrypted, only for their owner, and only turned-on connectors are used", async () => {
    const { addConnector, connectorsForRun, deleteConnector, listConnectors, setConnectorEnabled, AiSettingsError } = await import("@/server/assistant/settings");
    const token = "connector-token-" + "b".repeat(20);
    await addConnector(pool, cfg.tokenEncryptionKey!, owner.id, { name: "my-crm", url: "https://crm.example.com/mcp", token });
    await addConnector(pool, cfg.tokenEncryptionKey!, owner.id, { name: "open", url: "https://open.example.com/mcp", token: null });
    await expect(addConnector(pool, cfg.tokenEncryptionKey!, owner.id, { name: "my-crm", url: "https://x.example.com", token: null })).rejects.toBeInstanceOf(AiSettingsError);
    const raw = await pool.query<{ ciphertext: string | null }>(`select ciphertext from public.user_ai_connectors where user_id = $1 and name = 'my-crm'`, [owner.id]);
    expect(raw.rows[0]!.ciphertext).not.toContain(token);
    const list = await listConnectors(pool, owner.id);
    expect(list.map((c) => [c.name, c.hasToken, c.enabled])).toEqual([["my-crm", true, true], ["open", false, true]]);
    expect(await listConnectors(pool, viewer.id)).toEqual([]);
    expect(await connectorsForRun(pool, cfg.tokenEncryptionKey!, owner.id)).toEqual([
      { name: "my-crm", url: "https://crm.example.com/mcp", token },
      { name: "open", url: "https://open.example.com/mcp", token: null },
    ]);
    // Someone else cannot switch off or remove it.
    await setConnectorEnabled(pool, viewer.id, list[0]!.id, false);
    await deleteConnector(pool, viewer.id, list[1]!.id);
    expect((await listConnectors(pool, owner.id)).length).toBe(2);
    await setConnectorEnabled(pool, owner.id, list[1]!.id, false);
    expect((await connectorsForRun(pool, cfg.tokenEncryptionKey!, owner.id)).map((c) => c.name)).toEqual(["my-crm"]);
    await deleteConnector(pool, owner.id, list[1]!.id);
    expect((await listConnectors(pool, owner.id)).map((c) => c.name)).toEqual(["my-crm"]);
  });

  it("connectors are off for a company until someone who manages it allows them; viewers cannot", async () => {
    const { companyAllowsConnectors, setCompanyAllowsConnectors } = await import("@/server/assistant/settings");
    const { AccessDeniedError } = await import("@/server/auth/authz");
    expect(await companyAllowsConnectors(pool, company)).toBe(false);
    await expect(setCompanyAllowsConnectors(pool, viewer.id, company, true)).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(setCompanyAllowsConnectors(pool, stranger.id, company, true)).rejects.toBeInstanceOf(AccessDeniedError);
    await setCompanyAllowsConnectors(pool, owner.id, company, true);
    expect(await companyAllowsConnectors(pool, company)).toBe(true);
    await setCompanyAllowsConnectors(pool, owner.id, company, false);
    expect(await companyAllowsConnectors(pool, company)).toBe(false);
  });

  it("browser roles cannot read AI settings tables", async () => {
    for (const t of ["user_ai_settings", "user_ai_connectors", "company_ai_policy"]) {
      const r = await pool.query<{ a: boolean; b: boolean }>(
        `select has_table_privilege('authenticated', 'public.${t}', 'select') as a, has_table_privilege('anon', 'public.${t}', 'select') as b`,
      );
      expect(r.rows[0]).toEqual({ a: false, b: false });
    }
  });
});

describe("Several AIs per person", () => {
  it("stores one key per provider, each bound to its provider", async () => {
    const orKey = "sk-or-v1-" + "c".repeat(40); // secret-scan:allow-fixture
    const gKey = "AIza" + "d".repeat(35); // secret-scan:allow-fixture
    await saveAiKey(pool, cfg.tokenEncryptionKey!, viewer.id, "openrouter", orKey);
    await saveAiKey(pool, cfg.tokenEncryptionKey!, viewer.id, "gemini", gKey);
    expect(await getAiKey(pool, cfg.tokenEncryptionKey!, viewer.id, "openrouter")).toBe(orKey);
    expect(await getAiKey(pool, cfg.tokenEncryptionKey!, viewer.id, "gemini")).toBe(gKey);
    expect((await listAiKeys(pool, viewer.id)).map((k) => k.provider).sort()).toEqual(["gemini", "openrouter"]);
    // A ciphertext moved to another provider's row does not decrypt.
    await pool.query(`update public.user_ai_credentials set ciphertext = (select ciphertext from public.user_ai_credentials where user_id = $1 and provider = 'openrouter') where user_id = $1 and provider = 'gemini'`, [viewer.id]);
    await expect(getAiKey(pool, cfg.tokenEncryptionKey!, viewer.id, "gemini")).rejects.toThrow();
    await deleteAiKey(pool, viewer.id, "openrouter");
    await deleteAiKey(pool, viewer.id, "gemini");
  });

  it("takes the newer direct AIs (DeepSeek, Grok, Qwen)", async () => {
    for (const p of ["deepseek", "xai", "qwen"] as const) {
      await saveAiKey(pool, cfg.tokenEncryptionKey!, viewer.id, p, `fixture-${p}-` + "k".repeat(30)); // secret-scan:allow-fixture
      expect(await getAiKey(pool, cfg.tokenEncryptionKey!, viewer.id, p)).toBe(`fixture-${p}-` + "k".repeat(30));
      await deleteAiKey(pool, viewer.id, p);
    }
  });

  it("refuses unknown providers in the database too", async () => {
    await expect(pool.query(`insert into public.user_ai_credentials (user_id, provider, ciphertext, key_hint) values ($1, 'nope', 'x', 'x')`, [viewer.id])).rejects.toThrow();
  });
});
