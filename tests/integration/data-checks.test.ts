import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { refreshConnectionStates, sendProblemEmails, weeklyCheckOne } from "@/server/checks/checks";
import { loadChecks } from "@/server/checks/view";
import { StripeConnector } from "@/server/connectors/stripe";
import type { Connector, FetchContext, ProviderDailyRecord } from "@/server/connectors/types";
import { encryptSecret } from "@/server/crypto";
import { enumerateDates } from "@/lib/dates";
import { drain, runSyncOnce } from "@/worker/worker";
import { cfg, createCompany, createVerifiedUser, onlyCompanies, pool, type TestUser, workerDeps } from "./helpers";

// Automatic data checks after loads, the weekly recheck and problem e-mails.
// "Today" is 2026-11-10 (UTC company): yesterday = Nov 9; GA4's normal delay is 2 days.

const NOW = new Date("2026-11-10T12:00:00Z");
let U: TestUser;
let company: string;

/** A GA4-like source: sessions per day; days in the provider's delay have no data yet. */
function fakeGa4(state: { sessions: (d: string) => number; lastDay: string; sourceFactor: number }): Connector {
  const rec = (ctx: FetchContext, date: string, sessions: number): ProviderDailyRecord => ({
    date,
    account_id: ctx.externalAccountId,
    account_name: null,
    campaign_id: "name:(organic)",
    campaign_name: "(organic)",
    currency: "USD",
    timezone: "UTC",
    metrics: { impressions: null, clicks: null, spend: null, sessions, conversions: 1, conversion_type: "ga4_key_event", leads: null, attributed_revenue: 10, billed_revenue: null },
    raw: { date: date.replace(/-/g, ""), sessions: String(sessions) },
  });
  const days = (ctx: FetchContext) => enumerateDates(ctx.window.from, ctx.window.to).filter((d) => d <= state.lastDay);
  return {
    providerId: "ga4",
    origin: "ga4",
    mode: "live",
    requiredScopes: [],
    finalizationDays: 3,
    lookbackDays: 3,
    async fetchDaily(ctx) {
      return { records: days(ctx).map((d) => rec(ctx, d, state.sessions(d))), apiCalls: 1, complete: true, notes: [] };
    },
    async fetchSourceTotals(ctx) {
      return {
        perDay: true,
        apiCalls: 1,
        rows: days(ctx).map((d) => ({ date: d, sessions: Math.round(state.sessions(d) * state.sourceFactor), conversions: 1, attributed_revenue: 10 })),
      };
    },
  };
}

async function liveConnection(provider: string, account: string, secret: string): Promise<string> {
  const id = (
    await pool.query(
      `insert into public.company_connections (workspace_id, company_id, provider_id, mode, status, external_account_id, external_account_name, activated_at)
       values ($1, $2, $3, 'live', 'connected', $4, $4, now()) returning id`,
      [U.workspaceId, company, provider, account],
    )
  ).rows[0].id as string;
  await pool.query(`insert into public.connection_secrets (connection_id, workspace_id, company_id, ciphertext) values ($1, $2, $3, $4)`, [
    id,
    U.workspaceId,
    company,
    encryptSecret(secret, cfg.tokenEncryptionKey!, id),
  ]);
  return id;
}

async function queueRun(conn: string, provider: string, from: string, to: string): Promise<void> {
  await pool.query(
    `insert into public.sync_runs (workspace_id, company_id, connection_id, provider_id, trigger, idempotency_key, window_start, window_end)
     values ($1, $2, $3, $4, 'manual', gen_random_uuid()::text, $5, $6)`,
    [U.workspaceId, company, conn, provider, from, to],
  );
}

async function check(conn: string) {
  return (await pool.query(`select *, to_char(problem_from, 'YYYY-MM-DD') pf, to_char(problem_to, 'YYYY-MM-DD') pt from public.connection_checks where connection_id = $1`, [conn])).rows[0];
}

async function rechecks(conn: string) {
  return (await pool.query(
    `select to_char(window_start, 'YYYY-MM-DD') s, to_char(window_end, 'YYYY-MM-DD') e, status from public.sync_runs
      where connection_id = $1 and idempotency_key like 'recheck:%' order by window_start`,
    [conn],
  )).rows;
}

async function runAll(deps: Awaited<ReturnType<typeof workerDeps>>): Promise<void> {
  await pool.query(`update public.sync_runs set run_after = now() where status = 'queued' and company_id = $1`, [company]);
  for (let i = 0; i < 20; i++) if ((await runSyncOnce(deps)) === "idle") return;
}

beforeAll(async () => {
  U = await createVerifiedUser("checks");
  company = await createCompany(U, "Checks Co");
  await onlyCompanies([company]);
  await drain(await workerDeps());
});
afterAll(async () => {
  await pool.end();
});

describe("data check after each load", () => {
  it("normal provider delay is not a problem: GA4 without the last 2 days is 'Data verified'", async () => {
    const conn = await liveConnection("ga4", "111", "refresh-token");
    const state = { sessions: () => 100, lastDay: "2026-11-07", sourceFactor: 1 };
    const deps = await workerDeps({ now: () => NOW, syncOverrides: { connectorOverride: () => fakeGa4(state) } });
    await queueRun(conn, "ga4", "2026-11-01", "2026-11-09");
    expect(await runSyncOnce(deps)).toBe("succeeded");
    const k = await check(conn);
    expect(k.status).toBe("ok");
    expect(k.source_checked_at).not.toBeNull();
    // The card reads it.
    expect((await loadChecks(pool, company)).get(conn)?.status).toBe("ok");
  });

  it("data stopping beyond the normal delay is reported (stale), not hidden", async () => {
    const conn = await liveConnection("ga4", "112", "refresh-token");
    const state = { sessions: () => 100, lastDay: "2026-11-05", sourceFactor: 1 };
    const deps = await workerDeps({ now: () => NOW, syncOverrides: { connectorOverride: () => fakeGa4(state) } });
    await queueRun(conn, "ga4", "2026-11-01", "2026-11-09");
    expect(await runSyncOnce(deps)).toBe("succeeded");
    const k = await check(conn);
    expect(k.status).toBe("problem");
    expect(k.problem_code).toBe("stale");
    expect(k.problem_message).toBe("Data stops at Nov 5; expected up to Nov 7");
    expect(k.escalated).toBe(false); // a day to clear up by itself before anyone is e-mailed
  });

  it("a real mismatch with GA4 is reloaded once automatically, then escalated and e-mailed at most once a day", async () => {
    const conn = await liveConnection("ga4", "113", "refresh-token");
    const state = { sessions: () => 1000, lastDay: "2026-11-07", sourceFactor: 1.03 };
    const deps = await workerDeps({ now: () => NOW, syncOverrides: { connectorOverride: () => fakeGa4(state) } });
    await queueRun(conn, "ga4", "2026-11-01", "2026-11-09");
    expect(await runSyncOnce(deps)).toBe("succeeded");
    let k = await check(conn);
    expect(k.problem_code).toBe("mismatch");
    expect(k.problem_message).toBe("Numbers don't match GA4 by 3% (sessions, Nov 1 – Nov 9)");
    expect([k.pf, k.pt]).toEqual(["2026-11-01", "2026-11-09"]);
    expect(k.escalated).toBe(false);
    expect(k.auto_reload_at).not.toBeNull();
    expect((await rechecks(conn)).map((r) => [r.s, r.e, r.status])).toEqual([["2026-11-01", "2026-11-09", "queued"]]);

    // The automatic reload does not fix it: now the owner is told.
    await runAll(deps);
    k = await check(conn);
    expect(k.problem_code).toBe("mismatch");
    expect(k.escalated).toBe(true);
    expect((await rechecks(conn)).length).toBe(1); // reloaded only once

    const sent: { to: string[]; subject: string; text: string }[] = [];
    const mail = vi.fn(async (_u: string, init?: RequestInit) => {
      sent.push(JSON.parse(String(init!.body)));
      return new Response("{}", { status: 200 });
    });
    const withMail = { ...cfg, email: { resendApiKey: "test-key", from: "Alerts <alerts@example.test>" } };
    // Without e-mail settings nothing is sent (only the label on the card).
    expect(await sendProblemEmails(pool, cfg, mail as never)).toBe(0);
    expect(sent.length).toBe(0);
    const mine = () => sent.filter((m) => m.text.includes(conn));
    await sendProblemEmails(pool, withMail, mail as never);
    expect(mine().length).toBe(1);
    expect(mine()[0]!.to).toEqual([U.email.toLowerCase()]);
    expect(mine()[0]!.subject).toBe("Checks Co: Google Analytics 4 needs attention");
    expect(mine()[0]!.text).toContain("Numbers don't match GA4 by 3%");
    // Same day again: no second e-mail for this connector.
    await sendProblemEmails(pool, withMail, mail as never);
    expect(mine().length).toBe(1);
    // A day later it may be sent again.
    await pool.query(`update public.connection_checks set last_email_at = now() - interval '25 hours' where connection_id = $1`, [conn]);
    await sendProblemEmails(pool, withMail, mail as never);
    expect(mine().length).toBe(2);
  });

  it("a mismatch that the automatic reload fixes turns back into 'Data verified' (no e-mail)", async () => {
    const conn = await liveConnection("ga4", "114", "refresh-token");
    const state = { sessions: () => 500, lastDay: "2026-11-07", sourceFactor: 1.1 };
    const deps = await workerDeps({ now: () => NOW, syncOverrides: { connectorOverride: () => fakeGa4(state) } });
    await queueRun(conn, "ga4", "2026-11-01", "2026-11-09");
    expect(await runSyncOnce(deps)).toBe("succeeded");
    expect((await check(conn)).problem_code).toBe("mismatch");
    state.sourceFactor = 1;
    await runAll(deps);
    const k = await check(conn);
    expect(k.status).toBe("ok");
    expect(k.escalated).toBe(false);
  });

  it("lost days are found and reloaded (only those days)", async () => {
    const conn = await liveConnection("ga4", "115", "refresh-token");
    const state = { sessions: () => 50, lastDay: "2026-11-09", sourceFactor: 1 };
    const deps = await workerDeps({ now: () => NOW, syncOverrides: { connectorOverride: () => fakeGa4(state) } });
    // The load of Nov 4 (covering Nov 1–3) is fine; the next one, on Nov 10, starts at Nov 6.
    const early = await workerDeps({ now: () => new Date("2026-11-04T12:00:00Z"), syncOverrides: { connectorOverride: () => fakeGa4(state) } });
    await queueRun(conn, "ga4", "2026-11-01", "2026-11-03");
    expect(await runSyncOnce(early)).toBe("succeeded");
    expect((await check(conn)).status).toBe("ok");
    await queueRun(conn, "ga4", "2026-11-06", "2026-11-09");
    expect(await runSyncOnce(deps)).toBe("succeeded");
    let k = await check(conn);
    expect(k.problem_code).toBe("missing_days");
    expect(k.problem_message).toBe("2 days missing (Nov 4 – Nov 5)");
    expect((await rechecks(conn)).map((r) => [r.s, r.e])).toEqual([["2026-11-04", "2026-11-05"]]);
    await runAll(deps);
    k = await check(conn);
    expect(k.status).toBe("ok");
  });
});

describe("weekly recheck of a final day", () => {
  it("Stripe: a day fetched again that differs from what is stored is found and reloaded", async () => {
    const conn = await liveConnection("stripe", "acct-1", ["rk", "live", "xxxxxxxxxxxxxxxx"].join("_"));
    const txns = [
      { id: "txn_1", amount: 25000, fee: 755, net: 24245, currency: "usd", created: Date.parse("2026-11-03T18:00:00Z") / 1000, type: "charge", reporting_category: "charge", status: "available" },
    ];
    const fake = vi.fn(async (url: string) => {
      const u = new URL(url);
      const gte = Number(u.searchParams.get("created[gte]"));
      const lt = Number(u.searchParams.get("created[lt]"));
      return new Response(JSON.stringify({ has_more: false, data: txns.filter((t) => t.created >= gte && t.created < lt) }), { status: 200 });
    });
    const deps = await workerDeps({ now: () => NOW, syncOverrides: { connectorOverride: () => new StripeConnector({ fetch: fake as never }) } });
    await queueRun(conn, "stripe", "2026-11-01", "2026-11-09");
    expect(await runSyncOnce(deps)).toBe("succeeded");
    // Stripe days without payments are normal: no "missing" or "stale" alarm.
    expect((await check(conn)).status).toBe("ok");

    const checkDeps = { cfg, getWarehouse: deps.getWarehouse, now: () => NOW, connectorOverride: () => new StripeConnector({ fetch: fake as never }), pickDay: () => "2026-11-03" };
    await weeklyCheckOne(pool, checkDeps, conn);
    let k = await check(conn);
    expect(k.status).toBe("ok");
    expect(new Date(k.next_weekly_at).getTime()).toBeGreaterThan(NOW.getTime() + 6 * 86400000);

    // A payment of Nov 3 that is not in the stored data (e.g. a write that was lost).
    txns.push({ id: "txn_2", amount: 10000, fee: 300, net: 9700, currency: "usd", created: Date.parse("2026-11-03T20:00:00Z") / 1000, type: "charge", reporting_category: "charge", status: "available" });
    await weeklyCheckOne(pool, checkDeps, conn);
    k = await check(conn);
    expect(k.problem_code).toBe("mismatch");
    expect(k.problem_message).toBe("Numbers don't match Stripe by 50% (transactions, revenue, Nov 3)");
    expect((await rechecks(conn)).map((r) => [r.s, r.e])).toEqual([["2026-11-03", "2026-11-03"]]);
    await runAll(deps);
    expect((await check(conn)).status).toBe("ok");
  });
});

describe("state check", () => {
  it("an expired sign-in is a problem with Reconnect and is escalated at once", async () => {
    const conn = await liveConnection("google_search_console", "sc-domain:example.test", "refresh-token");
    await pool.query(`update public.company_connections set status = 'expired', last_error = 'google oauth: refresh token expired or revoked' where id = $1`, [conn]);
    await refreshConnectionStates(pool, { now: () => NOW });
    const k = await check(conn);
    expect(k.problem_code).toBe("auth_expired");
    expect(k.problem_message).toBe("Sign-in expired — reconnect to keep data updating");
    expect(k.escalated).toBe(true);
  });
});
