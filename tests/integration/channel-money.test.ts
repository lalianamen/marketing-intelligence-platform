import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { moneyTable, type PaymentTouch } from "@/lib/channelMoney";
import { CHANNELS } from "@/lib/journey";
import type { NormalizedRow, RawRecord } from "@/lib/model";
import { encryptSecret } from "@/server/crypto";
import { loadJourney, type PaymentsCache } from "@/server/journey";
import { drain } from "@/worker/worker";
import { cfg, createCompany, createVerifiedUser, localWarehouse, onlyCompanies, pool, type TestUser, workerDeps } from "./helpers";

// "Which ads sell": Meta's spend split into Facebook and Instagram, Google Ads spend, and the
// company's own payments found by the ad's tag, all through the server loader.

const range = { from: "2026-11-01", to: "2026-11-05" };
let owner: TestUser;
let stranger: TestUser;
let company: string;
let adKey: string;

const one = async (sql: string, v: unknown[]) => (await pool.query<{ id: string }>(sql, v)).rows[0]!.id;
async function connect(provider: string): Promise<{ conn: string; run: string }> {
  const conn = await one(`insert into public.company_connections (workspace_id, company_id, provider_id, mode, status, external_account_id, activated_at) values ($1, $2, $3, 'live', 'connected', 'acc', now()) returning id`, [owner.workspaceId, company, provider]);
  const run = await one(
    `insert into public.sync_runs (workspace_id, company_id, connection_id, provider_id, trigger, idempotency_key, window_start, window_end, status)
     values ($1, $2, $3, $4, 'manual', gen_random_uuid()::text, $5, $6, 'succeeded') returning id`,
    [owner.workspaceId, company, conn, provider, range.from, range.to],
  );
  return { conn, run };
}

beforeAll(async () => {
  owner = await createVerifiedUser("money");
  stranger = await createVerifiedUser("moneyx");
  company = await createCompany(owner, "Money Co");
  await onlyCompanies([company]);
  await drain(await workerDeps());
  const meta = await connect("meta_ads");
  const google = await connect("google_ads");
  const app = await connect("app_database");
  await pool.query(`insert into public.connection_secrets (connection_id, workspace_id, company_id, ciphertext) values ($1, $2, $3, $4)`, [app.conn, owner.workspaceId, company, encryptSecret("{}", cfg.tokenEncryptionKey!, app.conn)]);
  const account = await one(`insert into public.studio_accounts (workspace_id, company_id, platform, external_id, name, ciphertext, details) values ($1, $2, 'meta_ads', 'act_9', 'Ads', 'x', '{"currency":"USD"}') returning id`, [owner.workspaceId, company]);
  const media = await one(`insert into public.studio_media (workspace_id, company_id, kind, storage_path, file_name, mime, size_bytes, status) values ($1, $2, 'video', $3, 'a.mp4', 'video/mp4', 10, 'ready') returning id`, [owner.workspaceId, company, `${company}/a.mp4`]);
  const ad = await one(
    `insert into public.studio_campaigns (workspace_id, company_id, account_id, name, goal, media_ids, daily_budget, start_at, area, status, state)
     values ($1, $2, $3, 'Exam video', 'traffic', $4, 5, now(), '{"id":"us"}', 'active', '{"campaign_id":"c1","tracked":true}') returning id`,
    [owner.workspaceId, company, account, [media]],
  );
  adKey = ad.slice(0, 8);

  const r = (await pool.query(`select * from public.analytics_resources where company_id = $1`, [company])).rows[0];
  const ref = { provider: "local" as const, projectId: r.project_id, datasetId: r.dataset_id, location: r.location };
  const wh = await localWarehouse();
  const day = (origin: "meta_ads" | "google_ads", run: string, id: string, name: string, spend: number) =>
    ({ row_key: `${origin}-${id}`, metric_date: "2026-11-03", origin, source: origin, account_id: "acc", account_name: null, campaign_id: id, campaign_name: name, currency: "USD", source_timezone: "UTC", impressions: 1, clicks: 1, spend, sessions: null, conversions: 0, conversion_type: "ad_platform_conversion", leads: 0, attributed_revenue: 0, billed_revenue: null, data_status: "final", is_simulated: false, sync_run_id: run, updated_at: "2026-11-10T00:00:00Z" }) as NormalizedRow;
  const split = (platform: string, spend: number) =>
    ({ record_id: `split-${platform}`, sync_run_id: meta.run, origin: "meta_ads", source: "meta_ads_split", record_date: "2026-11-03", ingested_at: "2026-11-10T00:00:00Z", payload_json: JSON.stringify({ platform, spend }), is_simulated: false, schema_version: 1 }) as RawRecord;
  await wh.upsertNormalized(ref, [day("meta_ads", meta.run, "c1", "Exam video", 30), day("google_ads", google.run, "77", "Brand", 12)]);
  await wh.insertRaw(ref, [split("facebook", 10), split("instagram", 20)]);
  await wh.rebuildMart(ref, range);
});
afterAll(() => pool.end());

const touch = (o: Partial<PaymentTouch>): PaymentTouch => ({ src: null, medium: null, campaign: null, content: null, clid: null, ref: null, currency: "USD", buyers: 1, payments: 1, revenue: 10, ...o });

describe("which ads sell", () => {
  it("puts spend, buyers and profit on Facebook, Instagram and Google Ads apart, and on each ad", async () => {
    const deps = await workerDeps();
    const cache: PaymentsCache = async () => [touch({ src: `ig-${adKey}`, revenue: 90 }), touch({ clid: "gclid", revenue: 5 }), touch({ ref: "google.com", revenue: 40 })];
    const d = await loadJourney(pool, deps.getWarehouse, owner.id, company, range, { encryptionKey: cfg.tokenEncryptionKey, cache });
    const m = moneyTable(d, "payments");
    expect(m.ads.map((r) => [r.channel, r.spend, r.buyers, r.profit])).toEqual([
      [CHANNELS.instagramAds, 20, 1, 70],
      [CHANNELS.googleAds, 12, 1, -7],
      [CHANNELS.facebookAds, 10, 0, -10],
    ]);
    expect(m.free.map((r) => [r.channel, r.revenue])).toEqual([[CHANNELS.googleSearch, 40]]);
    expect(d.payments!.ads.map((a) => [a.name, a.spend, a.revenue])).toEqual([["Exam video", 30, 90], ["Brand", 12, 0]]);
  });

  it("a silent payments database is said, not shown as zero; a stranger sees nothing", async () => {
    const deps = await workerDeps();
    const cache: PaymentsCache = () => Promise.reject(new Error("timeout"));
    const d = await loadJourney(pool, deps.getWarehouse, owner.id, company, range, { encryptionKey: cfg.tokenEncryptionKey, cache });
    expect(d.payments).toMatchObject({ status: "failed", channels: [] });
    await expect(loadJourney(pool, deps.getWarehouse, stranger.id, company, range)).rejects.toThrow();
  });
});
