import { afterAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import type { Block } from "@/lib/boards";
import { addDays, localDate } from "@/lib/dates";
import { loadBoardData } from "@/server/analytics/engine";
import { FacebookPageConnector, InstagramConnector } from "@/server/connectors/metaOrganic";
import { withTransaction } from "@/server/db";
import { createLiveConnection } from "@/server/oauth/connect";
import { startLoading } from "@/server/studio/dataLink";
import { drain, runSyncOnce } from "@/worker/worker";
import { cfg, createCompany, createVerifiedUser, onlyCompanies, pool, workerDeps } from "./helpers";

const APP = { appId: "1", appSecret: "s", apiVersion: "v27.0" };
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const day = addDays(localDate(new Date(), "America/Los_Angeles"), -10);
/** Meta's answers: one fixed day for the Page, the same total for every Instagram day. */
const fake = vi.fn(async (url: string | URL | Request) => {
  const u = new URL(String(url));
  if (!u.pathname.endsWith("/insights")) return json(u.pathname.endsWith("/11") ? { name: "Cool Air" } : { username: "coolair", followers_count: 50 });
  if (u.pathname.includes("/11/")) {
    const end_time = `${addDays(day, 1)}T08:00:00+0000`;
    return json({ data: [
      { name: "page_media_view", period: "day", values: [{ value: 300, end_time }] },
      { name: "page_daily_follows_unique", period: "day", values: [{ value: 7, end_time }] },
    ] });
  }
  return json({ data: [{ name: "views", total_value: { value: 10 } }, { name: "total_interactions", total_value: { value: 2 } }] });
});

afterAll(async () => {
  await pool.end();
});

describe("Facebook Page and Instagram reports", () => {
  it("start by themselves after sign-in and their numbers reach the dashboard", async () => {
    const u = await createVerifiedUser("metapages");
    const companyId = await createCompany(u, "Cool Air");
    await onlyCompanies([companyId]);
    await drain(await workerDeps());
    for (const [provider, id] of [["facebook_page", "11"], ["instagram", "22"]] as const) {
      const conn = await withTransaction((c) => createLiveConnection(c, {
        workspaceId: u.workspaceId, companyId, userId: u.id, provider, account: { id, name: provider, group: null },
        refreshToken: "page-token", scopes: [], encryptionKey: cfg.tokenEncryptionKey!,
      }), pool);
      await startLoading(pool, u.client, u.id, conn);
    }
    const deps = await workerDeps({
      syncOverrides: { connectorOverride: (p) => (p === "instagram" ? new InstagramConnector({ ...APP, fetch: fake }) : new FacebookPageConnector({ ...APP, fetch: fake })) },
    });
    for (let i = 0; i < 30 && (await runSyncOnce(deps)) !== null; i++);
    const failed = await pool.query("select provider_id, status, error_message from public.sync_runs where company_id = $1 and status <> 'succeeded'", [companyId]);
    expect(failed.rows).toEqual([]);

    const block = { id: "b", type: "metric", title: "", chart: "number", grain: "day", compare: false, width: "half",
      series: [{ expr: "fb.views" }, { expr: "fb.new_followers" }, { expr: "ig.views" }, { expr: "ig.interactions" }] } as unknown as Block;
    const data = await loadBoardData(pool, deps.getWarehouse, u.id, companyId, { from: day, to: addDays(day, 1) }, [block]);
    expect(data.blocks[0]!.series.map((s) => s.total)).toEqual([300, 7, 20, 4]);
  }, 60_000);
});
