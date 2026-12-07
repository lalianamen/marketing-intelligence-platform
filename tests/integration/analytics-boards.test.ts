import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { createBoard, deleteBoard, listBoards, renameBoard, restoreStandardBoards, updateBlocks } from "@/server/analytics/boards";
import { loadBoardData } from "@/server/analytics/engine";
import { BOARD_TEMPLATES } from "@/lib/boards";
import { rowKey } from "@/server/ingestion/normalize";
import type { NormalizedRow } from "@/lib/model";
import { drain } from "@/worker/worker";
import { createCompany, createVerifiedUser, localWarehouse, onlyCompanies, pool, type TestUser, workerDeps } from "./helpers";

let owner: TestUser;
let viewer: TestUser;
let company: string;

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

beforeAll(async () => {
  owner = await createVerifiedUser("boards");
  company = await createCompany(owner, "Boards Co");
  await onlyCompanies([company]);
  await drain(await workerDeps());
  // A viewer of this company only.
  viewer = await createVerifiedUser("boardsviewer");
  await pool.query(`insert into public.company_members (company_id, workspace_id, user_id, role) values ($1, $3, $2, 'company_viewer')`, [company, viewer.id, owner.workspaceId]);
  // Data: Search Console and Stripe for two days.
  await pool.query(
    `insert into public.company_connections (workspace_id, company_id, provider_id, mode, status, external_account_id, activated_at)
     values ($1, $2, 'google_search_console', 'live', 'connected', 'acc', now()), ($1, $2, 'stripe', 'live', 'connected', 'acc', now())`,
    [owner.workspaceId, company],
  );
  const r = (await pool.query(`select * from public.analytics_resources where company_id = $1`, [company])).rows[0];
  const ref = { provider: "local" as const, projectId: r.project_id, datasetId: r.dataset_id, location: r.location };
  const wh = await localWarehouse();
  await wh.upsertNormalized(ref, [
    row("2026-11-02", "google_search_console", { clicks: 1, impressions: 2 }),
    row("2026-11-03", "google_search_console", { clicks: 99, impressions: 9900 }),
    row("2026-11-03", "stripe", { billed_revenue: 50 }),
  ]);
  await wh.rebuildMart(ref, { from: "2026-11-01", to: "2026-11-05" });
});
afterAll(async () => {
  await pool.end();
});

describe("analytics boards", () => {
  it("the standard boards are there the first time, once", async () => {
    const first = await listBoards(pool, owner.id, company);
    expect(first.access).toBe("manage");
    expect(first.boards.map((b) => b.templateKey)).toEqual(BOARD_TEMPLATES.map((t) => t.key));
    expect((await listBoards(pool, owner.id, company)).boards).toHaveLength(BOARD_TEMPLATES.length);
  });

  it("the owner changes boards; deleted standard boards stay deleted until restored", async () => {
    const { boards } = await listBoards(pool, owner.id, company);
    const search = boards.find((b) => b.templateKey === "search")!;
    await renameBoard(pool, owner.id, company, search.id, "SEO");
    const mine = await createBoard(pool, owner.id, company, { name: "My numbers" });
    await updateBlocks(pool, owner.id, company, mine, (bs) => [...bs, { id: "blk00001", type: "metric", title: "Revenue per click", series: [{ expr: "stripe.revenue / gsc.clicks", label: "Revenue per click" }], chart: "number", grain: "day", compare: false, width: "half" }]);
    await deleteBoard(pool, owner.id, company, boards.find((b) => b.templateKey === "ads")!.id);
    let now = (await listBoards(pool, owner.id, company)).boards;
    expect(now.map((b) => b.name)).toEqual(expect.arrayContaining(["SEO", "My numbers"]));
    expect(now.some((b) => b.templateKey === "ads")).toBe(false);
    expect(await restoreStandardBoards(pool, owner.id, company)).toBe(1);
    now = (await listBoards(pool, owner.id, company)).boards;
    expect(now.filter((b) => b.templateKey === "ads")).toHaveLength(1);
    expect(now.find((b) => b.name === "My numbers")!.blocks[0]!.series[0]!.expr).toBe("stripe.revenue / gsc.clicks");
  });

  it("a viewer sees the boards but cannot change them", async () => {
    const v = await listBoards(pool, viewer.id, company);
    expect(v.access).toBe("read");
    expect(v.boards.length).toBeGreaterThan(0);
    await expect(createBoard(pool, viewer.id, company, { name: "x" })).rejects.toThrow();
    await expect(renameBoard(pool, viewer.id, company, v.boards[0]!.id, "x")).rejects.toThrow();
    await expect(updateBlocks(pool, viewer.id, company, v.boards[0]!.id, () => [])).rejects.toThrow();
  });

  it("another company's board cannot be touched through this company", async () => {
    const other = await createCompany(owner, "Other Co");
    const theirs = await createBoard(pool, owner.id, other, { name: "Theirs" });
    await expect(renameBoard(pool, owner.id, company, theirs, "hacked")).rejects.toThrow(/not found/i);
    await expect(deleteBoard(pool, owner.id, company, theirs)).rejects.toThrow(/not found/i);
  });

  it("numbers come from the stored data; rates from the period's sums; missing sources are marked", async () => {
    const blocks = [
      { id: "b0000001", type: "metric" as const, title: "CTR", series: [{ expr: "gsc.ctr" }], chart: "number" as const, grain: "day" as const, compare: false, width: "half" as const },
      { id: "b0000002", type: "metric" as const, title: "Revenue per click", series: [{ expr: "stripe.revenue / gsc.clicks" }], chart: "number" as const, grain: "day" as const, compare: false, width: "half" as const },
      { id: "b0000003", type: "metric" as const, title: "Bing", series: [{ expr: "bing.clicks" }], chart: "line" as const, grain: "day" as const, compare: false, width: "full" as const },
    ];
    const data = await loadBoardData(pool, async () => localWarehouse(), owner.id, company, { from: "2026-11-02", to: "2026-11-03" }, blocks);
    expect(data.status).toBe("ready");
    expect(data.catalog.map((m) => m.id)).toEqual(expect.arrayContaining(["gsc.clicks", "stripe.revenue", "gsc.ctr"]));
    expect(data.blocks[0]!.series[0]!.total).toBeCloseTo((100 / 9902) * 100, 6);
    expect(data.blocks[1]!.series[0]!.total).toBe(0.5);
    expect(data.blocks[2]!.available).toBe(false);
    // A viewer may read the same numbers.
    const v = await loadBoardData(pool, async () => localWarehouse(), viewer.id, company, { from: "2026-11-02", to: "2026-11-03" }, blocks);
    expect(v.blocks[1]!.series[0]!.total).toBe(0.5);
  });
});
