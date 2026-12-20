import { type NextRequest, NextResponse } from "next/server";
import { getUser } from "@/server/supabase/server";
import { getPool } from "@/server/db";
import { googleOAuthConfigured, loadConfig } from "@/server/config";
import { getCompanyAccess } from "@/server/auth/authz";
import { loadJob, runJob } from "@/server/oauth/googleCreateJob";

// Moves a "create Google service" job on (after Google's terms page, or "Check again"
// once the verification tag is on the site). Only the person who started it.
export async function GET(request: NextRequest) {
  const cfg = loadConfig();
  const back = (msg: string) => NextResponse.redirect(new URL(`/app/connections?oauth=${encodeURIComponent(msg)}`, cfg.appUrl));
  if (!googleOAuthConfigured(cfg)) return back("Google connections are not configured.");
  const { user } = await getUser();
  if (!user) return NextResponse.redirect(new URL("/login", cfg.appUrl));
  const db = getPool();
  const job = await loadJob(db, new URL(request.url).searchParams.get("job") ?? "", user.id);
  if (!job) return back("This connection attempt expired. Please try again.");
  if ((await getCompanyAccess(db, user.id, job.company_id)) !== "manage") return back("Not found, or you do not have access.");
  const rl = await db.query<{ ok: boolean }>("select private.rate_limit_hit($1, 30, 3600) as ok", [`gcreate:${user.id}`]);
  if (!rl.rows[0]?.ok) return back("Too many attempts. Please try again later.");
  const next = await runJob(db, { clientId: cfg.google.clientId!, clientSecret: cfg.google.clientSecret!, encryptionKey: cfg.tokenEncryptionKey!, redirectUri: cfg.google.redirectUri }, job);
  return NextResponse.redirect("external" in next ? next.external : new URL(`/app/connections/create/${next.job}`, cfg.appUrl).toString());
}
