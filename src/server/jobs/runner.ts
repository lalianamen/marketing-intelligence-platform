import { randomUUID } from "node:crypto";
import { type ServerConfig } from "../config";
import { loadConfigWithKeys } from "../platformKeys";
import { getPool } from "../db";
import { getWarehouse } from "../warehouse";
import { ensureLocalWarehouseDatabase } from "../warehouse/local";
import { runRankWork, type RankWorkSummary } from "../rank/tracker";
import { runMaintenanceOnce, runProvisioningOnce, runSyncOnce, startup, type WorkerDeps } from "../../worker/worker";

// Runs pending background work inside a request-scoped process (Vercel
// function, Next `after()`), within a time budget. Safe to call concurrently
// from many instances: jobs are claimed with SKIP LOCKED + leases.

let started: Promise<void> | null = null;

async function ensureStarted(deps: WorkerDeps, cfg: ServerConfig): Promise<void> {
  if (!started) {
    started = (async () => {
      if (cfg.warehouseMode === "local") await ensureLocalWarehouseDatabase(cfg.databaseUrl, cfg.warehouseLocalUrl);
      await startup(deps);
    })().catch((err) => {
      started = null;
      throw err;
    });
  }
  return started;
}

export interface RunSummary {
  provisioning: number;
  syncs: number;
  maintenance: { recovered: number; reconciled: number; enqueued: number } | null;
  stoppedBy: "idle" | "budget";
  rank?: RankWorkSummary;
}

export async function runPendingWork(opts: { budgetMs: number; maintenance?: boolean; leaseSeconds?: number } ): Promise<RunSummary> {
  const cfg = await loadConfigWithKeys();
  const deps: WorkerDeps = {
    pool: getPool(),
    cfg,
    workerId: `web:${randomUUID().slice(0, 8)}`,
    getWarehouse: (p) => getWarehouse(p, cfg),
    // Leases must outlive the function's max duration so a frozen instance's job is recovered, not double-run.
    leaseSeconds: opts.leaseSeconds ?? 300,
  };
  await ensureStarted(deps, cfg);
  const deadline = Date.now() + opts.budgetMs;
  const summary: RunSummary = { provisioning: 0, syncs: 0, maintenance: null, stoppedBy: "idle" };
  if (opts.maintenance) {
    summary.maintenance = await runMaintenanceOnce(deps);
    // Shared stock: listings whose stock or price is behind (a failed send, an edit) are tried again.
    try {
      const { companiesToSync, pushStock } = await import("../stock");
      const until = Math.min(deadline, Date.now() + 15_000);
      for (const c of await companiesToSync(deps.pool)) {
        if (Date.now() > until) break;
        await pushStock(deps.pool, cfg, c, { deadline: until, limit: 20 });
      }
    } catch (e) {
      console.error("stock sync failed", e instanceof Error ? e.message : e);
    }
    // Competitor prices and positions on eBay / Amazon (daily per search).
    try {
      const { runCompetitorWork } = await import("../competitors");
      await runCompetitorWork(deps.pool, cfg, Math.min(deadline, Date.now() + 15_000));
    } catch (e) {
      console.error("competitor work failed", e instanceof Error ? e.message : e);
    }
    // Buyer inbox: reviews, feedback and messages from the stores, every 3 hours.
    try {
      const { runInboxWork } = await import("../inbox");
      await runInboxWork(deps.pool, cfg, Math.min(deadline, Date.now() + 15_000));
    } catch (e) {
      console.error("inbox work failed", e instanceof Error ? e.message : e);
    }
    // Google position checks (DataForSEO): post due ones, collect finished ones. Never blocks syncs.
    try {
      summary.rank = await runRankWork(deps.pool, cfg.tokenEncryptionKey, Math.min(deadline, Date.now() + 25_000));
    } catch (e) {
      console.error("rank work failed", e instanceof Error ? e.message : e);
    }
  }
  while (Date.now() < deadline) {
    const p = await runProvisioningOnce(deps);
    if (p !== "idle") summary.provisioning++;
    if (Date.now() >= deadline) break;
    const s = await runSyncOnce(deps);
    if (s !== "idle") summary.syncs++;
    if (p === "idle" && s === "idle") return summary;
  }
  summary.stoppedBy = "budget";
  return summary;
}

/** Whether web requests should process jobs themselves (default on; set RUN_JOBS_INLINE=false when a separate worker runs). */
export function inlineJobsEnabled(): boolean {
  return process.env.RUN_JOBS_INLINE !== "false";
}
