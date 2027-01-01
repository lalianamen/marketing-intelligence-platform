import { createECDH, randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import type { NormalizedRow } from "@/lib/model";
import type { PaymentsCache } from "@/server/journey";
import { loadWeek } from "@/server/weekly/facts";
import type { PushDevice } from "@/server/weekly/push";
import { runWeeklyWork, sendWeekNow, type WeeklyDeps } from "@/server/weekly/send";
import { saveDevice, setWeekly, weeklyState } from "@/server/weekly/subscriptions";
import { drain } from "@/worker/worker";
import { anonClient, cfg, createCompany, createVerifiedUser, localWarehouse, onlyCompanies, pool, type TestUser, workerDeps } from "./helpers";

// Results of the week, end to end on the real database: numbers, sending, schedule, access.

const MONDAY = new Date("2026-11-09T09:01:00Z");
let owner: TestUser;
let viewer: TestUser;
let company: string;
let calls: { url: string; body: unknown }[] = [];
let answer = 201;
let deps: WeeklyDeps;

const phone = (): PushDevice => {
  const e = createECDH("prime256v1");
  e.generateKeys();
  return { endpoint: `https://fcm.googleapis.com/fcm/send/${randomBytes(9).toString("hex")}`, p256dh: e.getPublicKey("base64url"), auth: randomBytes(16).toString("base64url") };
};
const sub = async (u = owner) => (await pool.query(`select * from public.weekly_subscriptions where user_id = $1 and company_id = $2`, [u.id, company])).rows[0];

beforeAll(async () => {
  owner = await createVerifiedUser("week");
  viewer = await createVerifiedUser("weekv");
  company = await createCompany(owner, "Week Co");
  await onlyCompanies([company]);
  const w = await workerDeps();
  await drain(w);
  const conn = (await pool.query(`insert into public.company_connections (workspace_id, company_id, provider_id, mode, status, external_account_id, activated_at) values ($1, $2, 'google_ads', 'live', 'connected', 'acc', now()) returning id`, [owner.workspaceId, company])).rows[0].id;
  const run = (await pool.query(`insert into public.sync_runs (workspace_id, company_id, connection_id, provider_id, trigger, idempotency_key, window_start, window_end, status) values ($1, $2, $3, 'google_ads', 'manual', gen_random_uuid()::text, '2026-10-26', '2026-11-08', 'succeeded') returning id`, [owner.workspaceId, company, conn])).rows[0].id;
  const r = (await pool.query(`select * from public.analytics_resources where company_id = $1`, [company])).rows[0];
  const ref = { provider: "local" as const, projectId: r.project_id, datasetId: r.dataset_id, location: r.location };
  const wh = await localWarehouse();
  const day = (date: string, spend: number) => ({ row_key: `g-${date}`, metric_date: date, origin: "google_ads", source: "google_ads", account_id: "acc", account_name: null, campaign_id: "1", campaign_name: "Brand", currency: "USD", source_timezone: "UTC", impressions: 1, clicks: 1, spend, sessions: null, conversions: 0, conversion_type: "ad_platform_conversion", leads: 0, attributed_revenue: 0, billed_revenue: null, data_status: "final", is_simulated: false, sync_run_id: run, updated_at: "2026-11-09T00:00:00Z" }) as NormalizedRow;
  // The last day of the week before, both ends of the week, and the Monday after it.
  await wh.upsertNormalized(ref, [day("2026-11-01", 5), day("2026-11-02", 10), day("2026-11-08", 8), day("2026-11-09", 99)]);
  await wh.rebuildMart(ref, { from: "2026-10-26", to: "2026-11-09" });
  await pool.query(`insert into public.company_results (company_id, workspace_id, month, leads, sales, revenue, currency) values ($1, $2, '2026-11-01', 30, 30, 3000, 'USD')`, [company, owner.workspaceId]);
  const cache: PaymentsCache = async () => [];
  deps = {
    cfg: { ...cfg, email: { resendApiKey: "re_test", from: "a@example.test" } },
    getWarehouse: w.getWarehouse,
    now: () => MONDAY,
    cache,
    fetchImpl: (async (url: string, init: RequestInit) => {
      calls.push({ url, body: init.body });
      return new Response(null, { status: url.includes("resend") ? 200 : answer });
    }) as WeeklyDeps["fetchImpl"],
  };
});
beforeEach(async () => {
  calls = [];
  answer = 201;
  await pool.query(`delete from public.weekly_subscriptions`);
  await pool.query(`delete from public.push_devices`);
});
afterAll(() => pool.end());

const due = () => pool.query(`update public.weekly_subscriptions set next_at = $1`, [new Date(MONDAY.getTime() - 60_000)]);
const work = () => runWeeklyWork(pool, deps, { budgetMs: 20_000 });

describe("results of the week", () => {
  it("counts Monday to Sunday and compares with the week before", async () => {
    const { facts, action } = await loadWeek(pool, deps.getWarehouse, owner.id, company, { now: MONDAY, encryptionKey: cfg.tokenEncryptionKey });
    expect([facts.from, facts.to]).toEqual(["2026-11-02", "2026-11-08"]);
    expect(facts.spend).toEqual({ now: 18, before: 5 });
    expect(facts.revenue.now).toBeCloseTo(700, 1);
    expect(facts.ads).toBeNull();
    expect(action!.title).toBe("Change nothing this week");
  });

  it("goes to the phone once, then waits for the next Monday", async () => {
    await saveDevice(pool, owner.id, phone());
    await setWeekly(pool, owner.id, company, { push: true }, "ru", MONDAY);
    expect(await work()).toEqual({ sent: 0, failed: 0 }); // not due yet
    await due();
    expect(await work()).toEqual({ sent: 1, failed: 0 });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toContain("fcm.googleapis.com");
    expect(Buffer.from(calls[0]!.body as Uint8Array).toString()).not.toContain("Week Co"); // encrypted for the phone
    expect(await sub()).toMatchObject({ last_result: "sent", attempts: 0, next_at: new Date("2026-11-16T09:00:00Z") });
    expect(await work()).toEqual({ sent: 0, failed: 0 });
  });

  it("a phone that is gone: forgotten, and the results come by e-mail", async () => {
    await saveDevice(pool, owner.id, phone());
    await setWeekly(pool, owner.id, company, { push: true }, "ru", MONDAY);
    answer = 410;
    expect(await sendWeekNow(pool, deps, owner.id, company)).toBe("phone_gone");
    expect((await weeklyState(pool, owner.id, company)).devices).toEqual([]);
    const mail = JSON.parse(calls[1]!.body as string);
    expect(mail.to).toEqual([owner.email]);
    expect(mail.subject).toContain("итоги недели");
    expect(mail.text).toContain("$18.00");
    expect(mail.text).toContain(`/app/companies/${company}/open?to=weekly`);
  });

  it("a push service that is down is tried again, a few times", async () => {
    await saveDevice(pool, owner.id, phone());
    await setWeekly(pool, owner.id, company, { push: true }, "en", MONDAY);
    answer = 503;
    await due();
    expect(await work()).toEqual({ sent: 0, failed: 1 });
    expect(await sub()).toMatchObject({ attempts: 1, next_at: new Date(MONDAY.getTime() + 15 * 60_000) });
    for (let i = 0; i < 3; i++) {
      await due();
      await work();
    }
    expect(await sub()).toMatchObject({ attempts: 0, last_result: "failed", next_at: new Date("2026-11-16T09:00:00Z") });
  });

  it("people without access get nothing; an invited viewer gets the numbers without the to-do", async () => {
    await expect(setWeekly(pool, viewer.id, company, { email: true }, "en")).rejects.toThrow();
    await pool.query(`insert into public.company_members (company_id, workspace_id, user_id, role, tabs) values ($1, $2, $3, 'company_viewer', '{dashboard}')`, [company, owner.workspaceId, viewer.id]);
    await setWeekly(pool, viewer.id, company, { email: true }, "en", MONDAY);
    await due();
    expect(await work()).toEqual({ sent: 1, failed: 0 });
    expect(JSON.parse(calls[0]!.body as string).text).not.toContain("To do");
    await pool.query(`delete from public.company_members where user_id = $1`, [viewer.id]);
    calls = [];
    await due();
    expect(await work()).toEqual({ sent: 0, failed: 0 });
    expect(calls).toEqual([]);
    expect(await sub(viewer)).toBeUndefined();
  });

  it("turning both ways off removes the subscription; the tables are closed to browsers", async () => {
    await setWeekly(pool, owner.id, company, { email: true }, "en");
    await setWeekly(pool, owner.id, company, { email: false }, "en");
    expect(await sub()).toBeUndefined();
    for (const t of ["push_keys", "push_devices", "weekly_subscriptions"]) {
      expect((await owner.client.from(t).select("*")).error).not.toBeNull();
      expect((await anonClient().from(t).select("*")).error).not.toBeNull();
    }
  });
});
