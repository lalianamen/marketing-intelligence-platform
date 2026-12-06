import "server-only";
import type { Queryable } from "../db";

/** What a connector card shows about the latest data check. Read after the page's own access check. */
export interface CheckView {
  connection_id: string;
  status: "ok" | "problem";
  problem_code: string | null;
  problem_message: string | null;
  problem_from: string | null;
  problem_to: string | null;
  auto_reload_at: string | null;
  checked_at: string;
  source_checked_at: string | null;
}

export async function loadChecks(db: Queryable, companyId: string): Promise<Map<string, CheckView>> {
  const r = await db.query<CheckView>(
    `select connection_id, status, problem_code, problem_message,
            to_char(problem_from, 'YYYY-MM-DD') as problem_from, to_char(problem_to, 'YYYY-MM-DD') as problem_to,
            auto_reload_at, checked_at, source_checked_at
       from public.connection_checks where company_id = $1`,
    [companyId],
  );
  const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
  return new Map(
    r.rows.map((x) => [x.connection_id, { ...x, auto_reload_at: iso(x.auto_reload_at), checked_at: iso(x.checked_at)!, source_checked_at: iso(x.source_checked_at) }]),
  );
}
