import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import type { Block } from "@/lib/boards";
import { addDays, localDate } from "@/lib/dates";
import { loadBoardData } from "@/server/analytics/engine";
import type { ServerConfig } from "@/server/config";
import { decryptSecret, encryptSecret } from "@/server/crypto";
import { linkStudioDataSources } from "@/server/studio/dataLink";
import { xAccess, xReportToken } from "@/server/studio/xSignIn";
import { drain, runSyncOnce } from "@/worker/worker";
import { cfg, createCompany, createVerifiedUser, onlyCompanies, pool, workerDeps } from "./helpers";

const KEY = cfg.tokenEncryptionKey!;
const xCfg: ServerConfig = { ...cfg, studio: { ...cfg.studio, x: { ...cfg.studio.x, clientId: "cid", clientSecret: "sec" } } };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const day = addDays(localDate(new Date(), "UTC"), -5);

/** Only X is faked; the local Supabase keeps its real network. */
function fakeX(token: () => Response) {
  const real = globalThis.fetch;
  const seen: string[] = [];
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const u = new URL(input instanceof Request ? input.url : String(input));
    if (u.hostname !== "api.x.com") return real(input, init);
    seen.push(u.pathname);
    if (u.pathname === "/2/oauth2/token") return token();
    expect((init?.headers as Record<string, string>).authorization).toBe("Bearer new-access");
    if (u.pathname === "/2/users/me") return json({ data: { id: "42", username: "coolair", public_metrics: { followers_count: 77 } } });
    if (u.pathname === "/2/users/42/tweets") return json({ data: [{ id: "1" }], meta: {} });
    return json({ data: [{ id: "1", timestamped_metrics: [{ timestamp: `${day}T00:00:00Z`, metrics: { impressions: 120, url_clicks: 4, follows: 2 } }] }] });
  });
  return seen;
}
async function account(companyId: string, workspaceId: string, until: number): Promise<string> {
  const id = crypto.randomUUID();
  await pool.query(
    `insert into public.studio_accounts (id, workspace_id, company_id, platform, external_id, name, details, ciphertext) values ($1, $2, $3, 'x_twitter', '42', '@coolair', '{}', $4)`,
    [id, workspaceId, companyId, encryptSecret(JSON.stringify({ access: "old-access", refresh: "old-refresh", until }), KEY, id)],
  );
  return id;
}

afterEach(() => vi.unstubAllGlobals());
afterAll(async () => {
  await pool.end();
});

describe("X: one sign-in for posting and reports", () => {
  it("two jobs at once refresh the sign-in once, and an ended one asks to connect again", async () => {
    const u = await createVerifiedUser("xlock");
    const companyId = await createCompany(u, "X Lock Co");
    const id = await account(companyId, u.workspaceId, Date.now() - 1000);
    const seen = fakeX(() => json({ access_token: "new-access", refresh_token: "new-refresh", expires_in: 7200 }));
    expect(await Promise.all([xAccess(xCfg, id), xReportToken(pool, xCfg, companyId, "42")])).toEqual(["new-access", "new-access"]);
    expect(seen).toHaveLength(1);
    const kept = (await pool.query<{ ciphertext: string }>("select ciphertext from public.studio_accounts where id = $1", [id])).rows[0]!.ciphertext;
    expect(JSON.parse(decryptSecret(kept, KEY, id))).toMatchObject({ access: "new-access", refresh: "new-refresh" });

    await pool.query("update public.studio_accounts set ciphertext = $2 where id = $1", [id, encryptSecret(JSON.stringify({ access: "a", refresh: "used", until: 0 }), KEY, id)]);
    vi.unstubAllGlobals();
    fakeX(() => json({ error: "invalid_request" }, 400));
    await expect(xReportToken(pool, xCfg, companyId, "42")).rejects.toMatchObject({ code: "auth_expired" });
    expect((await pool.query("select status from public.studio_accounts where id = $1", [id])).rows[0]).toEqual({ status: "expired" });
  });

  it("reports start by themselves and reach the dashboard; the sign-in is not copied", async () => {
    const u = await createVerifiedUser("xreport");
    const companyId = await createCompany(u, "X Report Co");
    await onlyCompanies([companyId]);
    await drain(await workerDeps());
    await account(companyId, u.workspaceId, Date.now() - 1000);
    const found = [{ platform: "x_twitter" as const, external_id: "42", name: "@coolair", details: {}, token: JSON.stringify({ access: "old-access", refresh: "old-refresh", until: 0 }) }];
    expect(await linkStudioDataSources({ db: pool, supabase: u.client, encryptionKey: KEY, userId: u.id, workspaceId: u.workspaceId, companyId, found })).toBe(1);
    const s = (await pool.query<{ id: string; ciphertext: string }>("select cc.id, cs.ciphertext from public.company_connections cc join public.connection_secrets cs on cs.connection_id = cc.id where cc.company_id = $1", [companyId])).rows[0]!;
    expect(decryptSecret(s.ciphertext, KEY, s.id)).toBe("studio");

    fakeX(() => json({ access_token: "new-access", refresh_token: "new-refresh", expires_in: 7200 }));
    const deps = await workerDeps({ cfg: xCfg });
    for (let i = 0; i < 30 && (await runSyncOnce(deps)) !== null; i++);
    const failed = await pool.query("select status, error_message from public.sync_runs where company_id = $1 and status <> 'succeeded'", [companyId]);
    expect(failed.rows).toEqual([]);
    const block = { id: "b", type: "metric", title: "", chart: "number", grain: "day", compare: false, width: "half", series: [{ expr: "tw.views" }, { expr: "tw.link_clicks" }, { expr: "tw.new_followers" }] } as unknown as Block;
    const data = await loadBoardData(pool, deps.getWarehouse, u.id, companyId, { from: day, to: day }, [block]);
    expect(data.blocks[0]!.series.map((x) => x.total)).toEqual([120, 4, 2]);
  }, 60_000);
});
