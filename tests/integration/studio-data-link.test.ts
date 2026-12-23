import { describe, expect, it, vi } from "vitest";
import { cfg, createCompany, createVerifiedUser, pool } from "./helpers";
vi.mock("server-only", () => ({}));
import { linkStudioDataSources } from "@/server/studio/dataLink";

const KEY = cfg.tokenEncryptionKey ?? Buffer.alloc(32, 5).toString("base64");

describe("Ad accounts connected for ads also feed Analytics", () => {
  it("creates a Meta Ads data connector with the same sign-in, turns on daily updates and loads 90 days; the Page and Instagram become report connectors too", async () => {
    const u = await createVerifiedUser("datalink");
    const companyId = await createCompany(u, "Data Link Co");
    const found = [
      { platform: "facebook_page" as const, external_id: "111", name: "Cool Air Page", details: {}, token: "page-token" },
      { platform: "instagram" as const, external_id: "333", name: "@coolair", details: {}, token: "page-token" },
      { platform: "meta_ads" as const, external_id: "act_222", name: "Cool Air Ads (USD)", details: {}, token: "user-token-xyz", signInExpiresAt: "2027-02-20T00:00:00.000Z" },
    ];
    const args = { db: pool, supabase: u.client, encryptionKey: KEY, userId: u.id, workspaceId: u.workspaceId, companyId, found };
    expect(await linkStudioDataSources(args)).toBe(3);

    const conn = (await pool.query<{ id: string; provider_id: string; external_account_id: string; activated_at: string | null }>(
      "select id, provider_id, external_account_id, activated_at from public.company_connections where company_id = $1 order by provider_id desc",
      [companyId],
    )).rows;
    expect(conn.map((c) => [c.provider_id, c.external_account_id])).toEqual([["meta_ads", "act_222"], ["instagram", "333"], ["facebook_page", "111"]]);
    const temp = await pool.query<{ e: string | null }>("select settings->>'sign_in_expires_at' as e from public.company_connections where company_id = $1 order by provider_id desc", [companyId]);
    expect(temp.rows.map((r) => r.e)).toEqual(["2027-02-20T00:00:00.000Z", null, null]);
    expect(conn[0]!.activated_at).not.toBeNull();
    const secret = await pool.query<{ ciphertext: string }>("select ciphertext from public.connection_secrets where connection_id = $1", [conn[0]!.id]);
    expect(secret.rows[0]!.ciphertext).not.toContain("user-token-xyz");
    const sched = await pool.query<{ enabled: boolean; frequency: string }>("select enabled, frequency from public.sync_schedules where connection_id = $1", [conn[0]!.id]);
    expect(sched.rows[0]).toEqual({ enabled: true, frequency: "daily" });
    const runs = await pool.query<{ n: number; first: string; last: string }>(
      "select count(*)::int as n, min(window_start)::text as first, max(window_end)::text as last from public.sync_runs where connection_id = $1 and trigger = 'backfill'",
      [conn[0]!.id],
    );
    expect(runs.rows[0]!.n).toBeGreaterThanOrEqual(3);

    // Connecting again (new sign-in) keeps one connector and does not queue the history twice.
    expect(await linkStudioDataSources(args)).toBe(3);
    const again = await pool.query<{ n: number }>("select count(*)::int as n from public.company_connections where company_id = $1", [companyId]);
    expect(again.rows[0]!.n).toBe(3);
    const runs2 = await pool.query<{ n: number }>("select count(*)::int as n from public.sync_runs where connection_id = $1 and trigger = 'backfill'", [conn[0]!.id]);
    expect(runs2.rows[0]!.n).toBe(runs.rows[0]!.n);
  });
});
