import { type NextRequest, NextResponse } from "next/server";
import { getPool } from "@/server/db";
import { isSchedulerRequest } from "@/server/jobs/schedulerAuth";
import { loadConfigWithKeys } from "@/server/platformKeys";
import { getWarehouse } from "@/server/warehouse";
import { runWeeklyWork } from "@/server/weekly/send";

// Sends the results of the week that are due. Called by the database (private.wake_weekly, every five
// minutes, only when something is due; same Vault token as /api/jobs/run).
export const maxDuration = 120;
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!(await isSchedulerRequest(getPool(), req.headers.get("authorization"), process.env.CRON_SECRET))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const cfg = await loadConfigWithKeys();
  const summary = await runWeeklyWork(getPool(), { cfg, getWarehouse: (p) => getWarehouse(p, cfg) }, { budgetMs: 80_000 });
  return NextResponse.json({ ok: true, ...summary });
}
