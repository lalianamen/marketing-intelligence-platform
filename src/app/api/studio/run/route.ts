import { type NextRequest, NextResponse } from "next/server";
import { getPool } from "@/server/db";
import { isSchedulerRequest } from "@/server/jobs/schedulerAuth";
import { runStudioWork } from "@/server/studio/runner";

// Ad Studio background work (due posts, campaigns being built, campaigns past their end date).
// Called by the database when there is due work (private.wake_studio, checked every minute; same Vault token as /api/jobs/run).
export const maxDuration = 300;
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!(await isSchedulerRequest(getPool(), req.headers.get("authorization"), process.env.CRON_SECRET))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const summary = await runStudioWork({ budgetMs: 240_000 });
  return NextResponse.json({ ok: true, ...summary });
}
