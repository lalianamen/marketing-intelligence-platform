import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { loadReachMap } from "@/server/reachMap";
import { totalsByPlace } from "@/lib/reachMap";
import type { RawRecord } from "@/lib/model";
import { drain } from "@/worker/worker";
import { createCompany, createVerifiedUser, localWarehouse, onlyCompanies, pool, type TestUser, workerDeps } from "./helpers";

let owner: TestUser;
let stranger: TestUser;
let client: TestUser;
let company: string;

function raw(run: string, source: string, date: string, i: number, payload: Record<string, string>): RawRecord {
  return { record_id: `${source}-${date}-${i}`, sync_run_id: run, origin: source as RawRecord["origin"], source, record_date: date, ingested_at: "2026-11-10T00:00:00Z", payload_json: JSON.stringify(payload), is_simulated: false, schema_version: 1 } as RawRecord;
}

async function connWithRun(provider: string, settings: unknown): Promise<{ conn: string; run: string }> {
  const conn = (
    await pool.query(
      `insert into public.company_connections (workspace_id, company_id, provider_id, mode, status, external_account_id, activated_at, settings)
       values ($1, $2, $3, 'live', 'connected', 'acc', now(), $4) returning id`,
      [owner.workspaceId, company, provider, JSON.stringify(settings)],
    )
  ).rows[0].id as string;
  const run = (
    await pool.query(
      `insert into public.sync_runs (workspace_id, company_id, connection_id, provider_id, trigger, idempotency_key, window_start, window_end, status)
       values ($1, $2, $3, $4, 'manual', gen_random_uuid()::text, '2026-11-01', '2026-11-05', 'succeeded') returning id`,
      [owner.workspaceId, company, conn, provider],
    )
  ).rows[0].id as string;
  return { conn, run };
}

beforeAll(async () => {
  owner = await createVerifiedUser("reach");
  stranger = await createVerifiedUser("reachx");
  client = await createVerifiedUser("reachclient");
  company = await createCompany(owner, "Reach Co");
  await onlyCompanies([company]);
  await drain(await workerDeps());
  // A client of the agency who may open only the Media library tab.
  await pool.query(`insert into public.company_members (company_id, workspace_id, user_id, role, tabs) values ($1, $3, $2, 'company_viewer', array['studio'])`, [company, client.id, owner.workspaceId]);

  const ga4 = await connWithRun("ga4", { ga4_reports: ["geo"] });
  const meta = await connWithRun("meta_ads", { columns: ["country"] });
  const gsc = await connWithRun("google_search_console", { columns: ["query", "country"] });
  const r = (await pool.query(`select * from public.analytics_resources where company_id = $1`, [company])).rows[0];
  const ref = { provider: "local" as const, projectId: r.project_id, datasetId: r.dataset_id, location: r.location };
  const wh = await localWarehouse();
  const g = (date: string, i: number, region: string, city: string, campaign: string, sessions: number, keyEvents: number) =>
    raw(ga4.run, "ga4", date, i, { date: date.replace(/-/g, ""), sessionCampaignName: campaign, country: "United States", region, city, sessions: String(sessions), keyEvents: String(keyEvents), totalRevenue: "0" });
  await wh.insertRaw(ref, [
    g("2026-11-02", 1, "California", "Los Angeles", "hvac", 40, 3),
    g("2026-11-03", 2, "California", "Los Angeles", "hvac", 60, 2),
    g("2026-11-03", 3, "California", "Los Angeles", "(organic)", 20, 0),
    g("2026-11-03", 4, "California", "Glendale", "hvac", 15, 4),
    g("2026-11-03", 5, "California", "(not set)", "(direct)", 5, 0),
    g("2026-11-03", 6, "(not set)", "(not set)", "(direct)", 3, 0),
    g("2026-10-01", 7, "California", "Burbank", "hvac", 999, 9), // outside the period
    // Search Console: per-day total (no country, not on the map) and two rows per country and query.
    raw(gsc.run, "google_search_console", "2026-11-03", 20, { date: "2026-11-03", clicks: "50", impressions: "1000" }),
    raw(gsc.run, "google_search_console", "2026-11-03", 21, { date: "2026-11-03", query: "ac repair", country: "usa", clicks: "8", impressions: "100", position: "2" }),
    raw(gsc.run, "google_search_console", "2026-11-03", 22, { date: "2026-11-03", query: "hvac", country: "usa", clicks: "1", impressions: "300", position: "12" }),
    raw(gsc.run, "google_search_console", "2026-11-03", 23, { date: "2026-11-03", query: "hvac", country: "mex", clicks: "0", impressions: "10", position: "30" }),
    raw(meta.run, "meta_ads", "2026-11-03", 8, { date: "2026-11-03", campaign_id: "1", campaign_name: "Winter", country: "US", clicks: "12", impressions: "900", spend: "30.5", leads: "2" }),
  ]);
});
afterAll(async () => {
  await pool.end();
});

describe("reach map", () => {
  it("prefers the map's own GA4 set when it is switched on", async () => {
    const deps = await workerDeps();
    const conn = (await pool.query(`select id from public.company_connections where company_id = $1 and provider_id = 'ga4'`, [company])).rows[0].id;
    const run = (await pool.query(`select id from public.sync_runs where connection_id = $1`, [conn])).rows[0].id;
    const r = (await pool.query(`select * from public.analytics_resources where company_id = $1`, [company])).rows[0];
    const ref = { provider: "local" as const, projectId: r.project_id, datasetId: r.dataset_id, location: r.location };
    await (await localWarehouse()).insertRaw(ref, [
      { ...raw(run, "ga4", "2026-11-04", 90, { country: "United States", region: "California", city: "Burbank", sessionCampaignName: "hvac", sessions: "9", keyEvents: "2" }), source: "ga4_map", record_id: "map-1" },
    ]);
    await pool.query(`update public.company_connections set settings = settings || '{"ga4_map": true}' where id = $1`, [conn]);
    const d = await loadReachMap(pool, deps.getWarehouse, owner.id, company, { from: "2026-11-01", to: "2026-11-05" });
    expect(d.ga4).toMatchObject({ mapSet: true, hasData: true });
    expect(totalsByPlace(d, {}, "visits").map((t) => [t.place.city, t.m.visits])).toEqual([["Burbank", 9]]);
    await pool.query(`update public.company_connections set settings = settings - 'ga4_map' where id = $1`, [conn]);
    const wh = await localWarehouse();
    await wh.deleteConnectionData(ref, { origin: "ga4", isSimulated: false, accountId: null, syncRunIds: [run], range: { from: "2026-11-04", to: "2026-11-04" }, rawSources: ["ga4_map"], skipNormalized: true });
  });


  it("adds up visits and leads per city and campaign, and ad clicks per country", async () => {
    const deps = await workerDeps();
    const d = await loadReachMap(pool, deps.getWarehouse, owner.id, company, { from: "2026-11-01", to: "2026-11-05" });
    expect(d.status).toBe("ready");
    expect(d.ga4).toMatchObject({ locationOn: true, hasData: true, unplacedVisits: 0 });
    expect(d.meta).toMatchObject({ locationOn: true, hasData: true });
    const visits = totalsByPlace(d, {}, "visits");
    expect(visits.map((t) => [t.place.city, t.place.precision, t.m.visits, t.m.actions])).toEqual([
      ["Los Angeles", "city", 120, 5],
      ["Glendale", "city", 15, 4],
      ["", "region", 5, 0],
      ["", "country", 3, 0], // state and city unknown: the centre of the country
    ]);
    expect(totalsByPlace(d, { campaign: "hvac" }, "visits").map((t) => t.m.visits)).toEqual([100, 15]);
    const ads = totalsByPlace(d, {}, "adClicks");
    expect(ads.map((t) => [t.place.country, t.place.precision, t.m.adClicks, t.m.spend])).toEqual([["United States", "country", 12, 30.5]]);
  });

  it("shows Google Search clicks and the impression-weighted position by country and query", async () => {
    const deps = await workerDeps();
    const d = await loadReachMap(pool, deps.getWarehouse, owner.id, company, { from: "2026-11-01", to: "2026-11-05" });
    expect(d.gsc).toMatchObject({ locationOn: true, hasData: true });
    const gsc = { ...d, rows: d.rows.filter((r) => r.src === "gsc") };
    const pos = totalsByPlace(gsc, {}, "position");
    expect(pos.map((t) => [t.place.country, t.m.searchImpr, t.m.searchClicks, t.m.position])).toEqual([
      ["United States", 400, 9, 9.5], // (2×100 + 12×300) ÷ 400
      ["Mexico", 10, 0, 30],
    ]);
    expect(totalsByPlace(gsc, { campaign: "ac repair" }, "position").map((t) => t.m.position)).toEqual([2]);
  });

  it("is closed to other companies' users and to clients without the dashboard tab", async () => {
    const deps = await workerDeps();
    const range = { from: "2026-11-01", to: "2026-11-05" };
    await expect(loadReachMap(pool, deps.getWarehouse, stranger.id, company, range)).rejects.toThrow();
    await expect(loadReachMap(pool, deps.getWarehouse, client.id, company, range)).rejects.toThrow();
  });
});
