import { type NextRequest, NextResponse } from "next/server";
import { getPool } from "@/server/db";
import { isSchedulerRequest } from "@/server/jobs/schedulerAuth";
import { runLeadWork } from "@/server/leadSources";
import { loadConfigWithKeys } from "@/server/platformKeys";

// Reads the connected sources of requests that are due and e-mails owners about new ones.
// Called by the database (private.wake_leads, checked every minute; same Vault token as /api/jobs/run).
export const maxDuration = 300;
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const db = getPool();
  if (!(await isSchedulerRequest(db, req.headers.get("authorization"), process.env.CRON_SECRET))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const summary = await runLeadWork(db, await loadConfigWithKeys(db), { deadline: Date.now() + 200_000 });
  return NextResponse.json({ ok: true, ...summary });
}
