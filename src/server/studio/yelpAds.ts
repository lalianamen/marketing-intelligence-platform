import "server-only";
import type { Queryable } from "../db";
import type { ServerConfig } from "../config";
import { decryptSecret, encryptSecret } from "../crypto";
import { loadSiteResults, type ResultsCache } from "./fileResults";
import { type FetchLike, errorFromStatus, errorMessage, requestJson, StudioError } from "./http";
import { tk } from "@/lib/i18n";
import { placementKey, type SalesSource } from "@/lib/studio/fileResults";
import { readYelpJob, yelpAdsProblem, yelpFeatures, yelpTag, type YelpGoal, type YelpPlan, type YelpPlanForm, type YelpPlanStatus } from "@/lib/studio/yelpAds";

// Yelp ads. Plans live in yelp_ad_plans. With the company's own Ads API logins (from Yelp) the
// platform starts and ends the ad itself through Yelp's Ads API; without them the person starts it in
// Yelp Ads with the values the platform filled in. The password is encrypted and never shown again.

const ADS = "https://partner-api.yelp.com";
const aad = (companyId: string) => `yelp-ads:${companyId}`;

export interface YelpLogin {
  username: string;
  password: string;
}

function yelpAdsError(status: number, body: string): StudioError {
  let code = "";
  try {
    const j = JSON.parse(body) as { error?: { id?: string; code?: string } | string; code?: string };
    code = String((typeof j.error === "object" ? (j.error.code ?? j.error.id) : null) ?? j.code ?? "");
  } catch {
    /* not JSON */
  }
  if (status === 401 || code === "INVALID_OR_MISSING_KEY" || code === "UNAUTHORIZED") return new StudioError("auth", yelpAdsProblem("INVALID_OR_MISSING_KEY"));
  if (status === 403) return new StudioError("permission", tk("Yelp did not allow this for these Ads API logins. Ask your Yelp contact to allow ads for this business."));
  if (code && code in { CONFLICTS_WITH_ANOTHER_ACTIVE_PROGRAM: 1, BUSINESS_RESTRICTED_FROM_ADVERTISING: 1, UNSUPPORTED_CATEGORIES: 1, NO_CATEGORIES: 1, BID_TOO_HIGH_FOR_BUDGET: 1, INVALID_BUSINESS: 1, BUSINESS_NOT_ACTIVE: 1 }) return new StudioError("invalid", yelpAdsProblem(code));
  return errorFromStatus(status, errorMessage(body));
}

const basic = (l: YelpLogin) => ({ authorization: `Basic ${Buffer.from(`${l.username}:${l.password}`).toString("base64")}` });

/** Starts a pay-per-click ad (Yelp calls it a CPC program). Yelp answers with a job to watch. */
export async function createYelpProgram(f: FetchLike, login: YelpLogin, p: { businessId: string; budgetCents: number; start: string; end: string | null }): Promise<string> {
  const q = new URLSearchParams({ business_id: p.businessId, program_name: "CPC", budget: String(p.budgetCents), is_autobid: "true", start: p.start });
  if (p.end) q.set("end", p.end);
  const j = await requestJson(f, `${ADS}/v1/reseller/program/create?${q}`, { method: "POST", headers: basic(login) }, yelpAdsError);
  const job = typeof j.job_id === "string" ? j.job_id : null;
  if (!job) throw new StudioError("unavailable", "Yelp did not return a job for the new ad.");
  return job;
}

export async function yelpJobStatus(f: FetchLike, login: YelpLogin, jobId: string) {
  return readYelpJob(await requestJson(f, `${ADS}/v1/reseller/status/${encodeURIComponent(jobId)}`, { headers: basic(login) }, yelpAdsError));
}

export async function setYelpFeatures(f: FetchLike, login: YelpLogin, programId: string, features: Record<string, unknown>): Promise<void> {
  await requestJson(f, `${ADS}/program/${encodeURIComponent(programId)}/features/v1`, { method: "POST", headers: basic(login), json: { features } }, yelpAdsError);
}

export async function endYelpProgram(f: FetchLike, login: YelpLogin, programId: string): Promise<string | null> {
  const j = await requestJson(f, `${ADS}/v1/reseller/program/${encodeURIComponent(programId)}/end`, { method: "POST", headers: basic(login) }, yelpAdsError);
  return typeof j.job_id === "string" ? j.job_id : null;
}

/** Checks logins with a harmless read: an unknown job is "not found" for good logins, 401 for bad. */
export async function checkYelpLogin(f: FetchLike, login: YelpLogin): Promise<void> {
  try {
    await yelpJobStatus(f, login, "00000000");
  } catch (err) {
    if (err instanceof StudioError && (err.kind === "auth" || err.kind === "unavailable")) throw err;
  }
}

// ---- storage -------------------------------------------------------------------------------

type Row = {
  id: string; status: YelpPlanStatus; mode: "guided" | "api"; budget_cents: number; goal: YelpGoal; radius_miles: number | null; places: string[];
  opening_hours: boolean; ad_text: string; ends_on: string | null; program_id: string | null; job_id: string | null; problem: string | null;
  business_id: string | null; started_on: string | null; created_at: string;
};

const toPlan = (r: Row): YelpPlan & { jobId: string | null; businessId: string | null } => ({
  id: r.id, status: r.status, mode: r.mode, budgetCents: r.budget_cents, goal: r.goal, radius: r.radius_miles, places: r.places, openingHours: r.opening_hours,
  text: r.ad_text, endsOn: r.ends_on, programId: r.program_id, problem: r.problem, startedOn: r.started_on, createdAt: r.created_at, jobId: r.job_id, businessId: r.business_id,
});

const COLS = `id, status, mode, budget_cents, goal, radius_miles, places, opening_hours, ad_text, ends_on::text, program_id, job_id, problem, business_id, started_on::text, created_at::text`;

export async function listYelpPlans(db: Queryable, companyId: string) {
  return (await db.query<Row>(`select ${COLS} from public.yelp_ad_plans where company_id = $1 order by created_at desc limit 20`, [companyId])).rows.map(toPlan);
}

async function onePlan(db: Queryable, companyId: string, id: string) {
  const r = (await db.query<Row>(`select ${COLS} from public.yelp_ad_plans where company_id = $1 and id = $2`, [companyId, id])).rows[0];
  return r ? toPlan(r) : null;
}

/** The business the Yelp connector reads (its id), when Yelp is connected. */
export async function connectedYelpBusiness(db: Queryable, companyId: string): Promise<{ id: string; name: string | null } | null> {
  const r = (await db.query<{ id: string; name: string | null }>(
    `select external_account_id as id, external_account_name as name from public.company_connections
      where company_id = $1 and provider_id = 'yelp_ads' and external_account_id is not null order by created_at desc limit 1`,
    [companyId],
  )).rows[0];
  return r ?? null;
}

export async function savePlan(db: Queryable, who: { companyId: string; workspaceId: string; userId: string }, form: YelpPlanForm, businessId: string | null): Promise<string> {
  const r = await db.query<{ id: string }>(
    `insert into public.yelp_ad_plans (company_id, workspace_id, budget_cents, goal, radius_miles, places, opening_hours, ad_text, ends_on, business_id, created_by)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) returning id`,
    [who.companyId, who.workspaceId, form.budgetCents, form.goal, form.radius, form.places, form.openingHours, form.text, form.endsOn, businessId, who.userId],
  );
  return r.rows[0]!.id;
}

/** Guided way: the person started it in Yelp Ads themselves. From now on visits and sales are counted. */
export async function markStarted(db: Queryable, companyId: string, id: string, today: string): Promise<boolean> {
  const r = await db.query(`update public.yelp_ad_plans set status = 'started', mode = 'guided', started_on = $3, problem = null where company_id = $1 and id = $2 and status in ('draft', 'failed')`, [companyId, id, today]);
  return (r.rowCount ?? 0) > 0;
}

export async function markEnded(db: Queryable, companyId: string, id: string): Promise<boolean> {
  const r = await db.query(`update public.yelp_ad_plans set status = 'ended', ended_at = now() where company_id = $1 and id = $2 and status = 'started'`, [companyId, id]);
  return (r.rowCount ?? 0) > 0;
}

export async function deletePlan(db: Queryable, companyId: string, id: string): Promise<boolean> {
  const r = await db.query(`delete from public.yelp_ad_plans where company_id = $1 and id = $2 and status in ('draft', 'failed')`, [companyId, id]);
  return (r.rowCount ?? 0) > 0;
}

export async function readLogin(db: Queryable, key: string, companyId: string): Promise<YelpLogin | null> {
  const r = (await db.query<{ username: string; secret: string }>(`select username, secret_ciphertext as secret from public.yelp_ads_logins where company_id = $1`, [companyId])).rows[0];
  return r ? { username: r.username, password: decryptSecret(r.secret, key, aad(companyId)) } : null;
}

export async function loginName(db: Queryable, companyId: string): Promise<string | null> {
  return (await db.query<{ username: string }>(`select username from public.yelp_ads_logins where company_id = $1`, [companyId])).rows[0]?.username ?? null;
}

export async function saveLogin(db: Queryable, key: string, who: { companyId: string; workspaceId: string; userId: string }, login: YelpLogin): Promise<void> {
  await db.query(
    `insert into public.yelp_ads_logins (company_id, workspace_id, username, secret_ciphertext, updated_by) values ($1, $2, $3, $4, $5)
     on conflict (company_id) do update set username = excluded.username, secret_ciphertext = excluded.secret_ciphertext, updated_by = excluded.updated_by, updated_at = now()`,
    [who.companyId, who.workspaceId, login.username, encryptSecret(login.password, key, aad(who.companyId)), who.userId],
  );
}

export async function removeLogin(db: Queryable, companyId: string): Promise<void> {
  await db.query(`delete from public.yelp_ads_logins where company_id = $1`, [companyId]);
}

// ---- starting, watching and ending through the Ads API --------------------------------------

const plainError = (err: unknown) => (err instanceof StudioError ? err.message : tk("Yelp did not answer. Try again in a few minutes."));

/** Starts the ad on Yelp. It spends from today: the page asked for a yes before calling this. */
export async function launchPlan(db: Queryable, key: string, f: FetchLike, companyId: string, id: string, today: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const plan = await onePlan(db, companyId, id);
  if (!plan || (plan.status !== "draft" && plan.status !== "failed")) return { ok: false, error: tk("This ad is already started or ended.") };
  const login = await readLogin(db, key, companyId);
  if (!login) return { ok: false, error: tk("First add the Yelp Ads API login below.") };
  const businessId = plan.businessId ?? (await connectedYelpBusiness(db, companyId))?.id ?? null;
  if (!businessId) return { ok: false, error: tk("The platform does not know which Yelp page to advertise. Connect Yelp in Connectors or paste the page link in the plan.") };
  // Claim the plan first so a double press cannot start two ads.
  const claimed = await db.query(`update public.yelp_ad_plans set status = 'creating', mode = 'api', problem = null, business_id = $3 where company_id = $1 and id = $2 and status in ('draft', 'failed')`, [companyId, id, businessId]);
  if ((claimed.rowCount ?? 0) === 0) return { ok: false, error: tk("This ad is already started or ended.") };
  try {
    const job = await createYelpProgram(f, login, { businessId, budgetCents: plan.budgetCents, start: today, end: plan.endsOn });
    await db.query(`update public.yelp_ad_plans set job_id = $3, started_on = $4 where company_id = $1 and id = $2`, [companyId, id, job, today]);
    return { ok: true };
  } catch (err) {
    const error = plainError(err);
    await db.query(`update public.yelp_ad_plans set status = 'failed', problem = $3 where company_id = $1 and id = $2`, [companyId, id, error]);
    return { ok: false, error };
  }
}

/** Looks at Yelp's job once (the page calls this while it shows "creating" or "ending"). */
export async function refreshPlan(db: Queryable, key: string, f: FetchLike, companyId: string, id: string): Promise<void> {
  const plan = await onePlan(db, companyId, id);
  if (!plan?.jobId || (plan.status !== "creating" && plan.status !== "ending")) return;
  const login = await readLogin(db, key, companyId);
  if (!login) return;
  let job;
  try {
    job = await yelpJobStatus(f, login, plan.jobId);
  } catch (err) {
    if (err instanceof StudioError && err.kind === "auth") await db.query(`update public.yelp_ad_plans set problem = $3 where company_id = $1 and id = $2`, [companyId, id, err.message]);
    return;
  }
  if (job.state === "working") return;
  if (plan.status === "ending") {
    await db.query(`update public.yelp_ad_plans set status = $3, ended_at = case when $3 = 'ended' then now() end, problem = $4 where company_id = $1 and id = $2`,
      [companyId, id, job.state === "done" ? "ended" : "active", job.state === "refused" ? yelpAdsProblem(job.code, job.message) : null]);
    return;
  }
  if (job.state === "refused") {
    await db.query(`update public.yelp_ad_plans set status = 'failed', problem = $3 where company_id = $1 and id = $2`, [companyId, id, yelpAdsProblem(job.code, job.message)]);
    return;
  }
  // Created. Yelp takes the settings (goal, area, text, tags in links) only now.
  let problem: string | null = null;
  if (job.programId) {
    try {
      await setYelpFeatures(f, login, job.programId, yelpFeatures(plan, plan.businessId ?? ""));
    } catch (err) {
      console.error(JSON.stringify({ level: "warn", msg: "yelp_ads.features_failed", error: plainError(err) }));
      problem = tk("The ad runs, but Yelp did not take all its settings (area, goal, text). Check them in Yelp Ads.");
    }
  }
  await db.query(`update public.yelp_ad_plans set status = 'active', program_id = $3, problem = $4 where company_id = $1 and id = $2`, [companyId, id, job.programId, problem]);
}

export async function stopPlan(db: Queryable, key: string, f: FetchLike, companyId: string, id: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const plan = await onePlan(db, companyId, id);
  if (!plan?.programId || plan.status !== "active") return { ok: false, error: tk("This ad is not running.") };
  const login = await readLogin(db, key, companyId);
  if (!login) return { ok: false, error: tk("First add the Yelp Ads API login below.") };
  try {
    const job = await endYelpProgram(f, login, plan.programId);
    await db.query(`update public.yelp_ad_plans set status = $3, job_id = coalesce($4, job_id), ended_at = case when $3 = 'ended' then now() end where company_id = $1 and id = $2`,
      [companyId, id, job ? "ending" : "ended", job]);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: plainError(err) };
  }
}

// ---- results ------------------------------------------------------------------------------

export interface YelpPlanResult { visits: number | null; sales: number | null; revenue: number | null }

/** Website visits and sales that came with the plan's tag (Yelp adds it to website clicks). */
export async function loadYelpResults(db: Queryable, cfg: ServerConfig, companyId: string, plans: { id: string; startedOn: string | null }[], opts: { fetch?: FetchLike; cache?: ResultsCache } = {}): Promise<{ byId: Record<string, YelpPlanResult>; currency: string | null; from: SalesSource; problems: string[] }> {
  const started = plans.filter((p) => p.startedOn);
  const problems: string[] = [];
  const tracked = started.map((p) => ({ key: placementKey(p.id), tags: [yelpTag(p.id)], since: p.startedOn! }));
  const site = await loadSiteResults(db, cfg, companyId, tracked, { ...opts, failed: (who) => problems.push(who) });
  const byId = Object.fromEntries(
    started.map((p) => {
      const tag = yelpTag(p.id);
      const v = site.visits?.byTag;
      const s = site.sales?.byTag;
      return [p.id, { visits: v ? (v[tag]?.visits ?? 0) : null, sales: s ? (s[tag]?.sales ?? 0) : null, revenue: s ? (s[tag]?.revenue ?? 0) : null }];
    }),
  );
  return { byId, currency: site.sales?.currency ?? null, from: site.from, problems };
}
