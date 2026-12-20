import "server-only";
import type pg from "pg";
import { withTransaction } from "../db";
import { decryptSecret, encryptSecret, redact } from "../crypto";
import { type FetchLike, refreshAccessToken } from "../connectors/google";
import { ConnectorError } from "../connectors/types";
import { listSearchConsoleSites } from "../connectors/searchConsole";
import {
  addSearchConsoleSite,
  addSiteOwner,
  CREATE_ERRORS,
  createGaProperty,
  findAccountByName,
  gaTermsUrl,
  getMetaTag,
  listGaAccounts,
  provisionAccountTicket,
  shareGaAccount,
  tryVerify,
} from "../connectors/googleCreate";
import { createLiveConnection } from "./connect";

// Runs a "create Google service for this company" job step by step. A job can wait for the
// person twice: accepting Google Analytics' terms (Google's own page) and putting a
// verification tag on the site (Search Console). Each visit to /api/google/create/run moves it on.

export interface CreateJob {
  id: string;
  user_id: string;
  workspace_id: string;
  company_id: string;
  provider_id: "ga4" | "google_search_console";
  status: "start" | "tos" | "verify" | "done" | "failed";
  site: string;
  share_email: string | null;
  ciphertext: string | null;
  scopes: string[];
  result: JobResult;
  error: string | null;
}

export interface JobResult {
  accountId?: string;
  accountName?: string;
  ticketId?: string;
  tosUrl?: string;
  propertyId?: string;
  measurementId?: string | null;
  metaTag?: string;
  verifiedBy?: string;
  connectionId?: string;
  note?: string;
  /** Search Console: the site was already in the person's Search Console. */
  existing?: boolean;
}

export interface RunConfig {
  clientId: string;
  clientSecret: string;
  encryptionKey: string;
  redirectUri: string;
  fetch?: FetchLike;
}

/** Where to send the person next: Google's page (terms) or the job page. */
export type Next = { external: string } | { job: string };

export async function loadJob(db: pg.Pool, jobId: string, userId: string): Promise<CreateJob | null> {
  if (!/^[0-9a-f-]{36}$/i.test(jobId)) return null;
  return (
    (await db.query<CreateJob>(`select * from public.google_create_jobs where id = $1 and user_id = $2 and expires_at > now()`, [jobId, userId])).rows[0] ?? null
  );
}

async function save(db: pg.Pool, job: CreateJob, patch: Partial<Pick<CreateJob, "status" | "result" | "error">> & { clearSecret?: boolean }) {
  const result = patch.result ?? job.result;
  await db.query(
    `update public.google_create_jobs
        set status = coalesce($2, status), result = $3, error = $4,
            ciphertext = case when $5 then null else ciphertext end, updated_at = now()
      where id = $1`,
    [job.id, patch.status ?? null, JSON.stringify(result), patch.error ?? null, Boolean(patch.clearSecret)],
  );
  Object.assign(job, { ...patch, result });
}

export async function runJob(db: pg.Pool, cfg: RunConfig, job: CreateJob): Promise<Next> {
  const here: Next = { job: job.id };
  if (job.status === "done" || job.status === "failed" || !job.ciphertext) return here;
  const f = cfg.fetch ?? fetch;
  try {
    const refreshToken = decryptSecret(job.ciphertext, cfg.encryptionKey, `gcreate:${job.id}`);
    const token = await refreshAccessToken({ clientId: cfg.clientId, clientSecret: cfg.clientSecret, fetch: f }, refreshToken);
    const company = (
      await db.query<{ name: string; timezone: string; country: string | null }>(`select name, timezone, country from public.companies where id = $1`, [job.company_id])
    ).rows[0];
    if (!company) throw new ConnectorError("invalid_request", "company not found");
    return job.provider_id === "ga4" ? await runGa4(db, cfg, f, job, token, refreshToken, company) : await runGsc(db, cfg, f, job, token, refreshToken);
  } catch (err) {
    const e = err as ConnectorError;
    console.error(JSON.stringify({ level: "warn", msg: "google_create.failed", provider: job.provider_id, code: e.code, error: redact(e.message ?? "") }));
    const plain = (Object.values(CREATE_ERRORS) as string[]).includes(e.message)
      ? e.message
      : e.code === "auth_expired"
      ? "Google sign-in for this step expired. Please start again."
      : e.code === "permission_denied"
      ? "Google refused: this Google account may not have the rights for this step. Please start again and allow every permission on Google's screen."
      : "Google did not finish the step. Please try again in a minute.";
    // Waiting steps stay open so the person can try again; a failure at the very start ends the job.
    await save(db, job, { status: job.status === "start" ? "failed" : job.status, error: plain });
    return here;
  }
}

async function connect(db: pg.Pool, cfg: RunConfig, job: CreateJob, refreshToken: string, account: { id: string; name: string; group: string | null }): Promise<string> {
  return withTransaction((c) =>
    createLiveConnection(c, {
      workspaceId: job.workspace_id,
      companyId: job.company_id,
      userId: job.user_id,
      provider: job.provider_id,
      account,
      refreshToken,
      scopes: job.scopes,
      encryptionKey: cfg.encryptionKey,
    }),
  );
}

async function runGa4(
  db: pg.Pool,
  cfg: RunConfig,
  f: FetchLike,
  job: CreateJob,
  token: string,
  refreshToken: string,
  company: { name: string; timezone: string; country: string | null },
): Promise<Next> {
  const accounts = await listGaAccounts(f, token);
  // One Analytics account per business (Google's advice): reuse the one named like the company.
  const account = findAccountByName(accounts, company.name);
  if (!account) {
    if (job.status === "tos" && job.result.tosUrl) {
      await save(db, job, { error: "Google has not created the account yet. Open Google's page, accept the terms, and come back." });
      return { job: job.id };
    }
    const ticket = await provisionAccountTicket(f, token, { name: company.name, regionCode: (company.country ?? "US").toUpperCase(), redirectUri: cfg.redirectUri });
    await save(db, job, { status: "tos", result: { ...job.result, ticketId: ticket.ticketId, tosUrl: ticket.tosUrl }, error: null });
    return { external: ticket.tosUrl };
  }
  const prop = await createGaProperty(f, token, { accountId: account.id, name: company.name, site: job.site, timeZone: company.timezone });
  let note: string | undefined;
  if (job.share_email) {
    try {
      await shareGaAccount(f, token, account.id, job.share_email);
    } catch {
      note = CREATE_ERRORS.shareFailed;
    }
  }
  const connectionId = await connect(db, cfg, job, refreshToken, { id: prop.propertyId, name: company.name, group: account.name || null });
  await save(db, job, {
    status: "done",
    clearSecret: true,
    error: null,
    result: { ...job.result, accountId: account.id, accountName: account.name, propertyId: prop.propertyId, measurementId: prop.measurementId, connectionId, note },
  });
  return { job: job.id };
}

async function runGsc(db: pg.Pool, cfg: RunConfig, f: FetchLike, job: CreateJob, token: string, refreshToken: string): Promise<Next> {
  // Already in this person's Search Console (owner or full user)? Then just connect it.
  const host = new URL(job.site).hostname.replace(/^www\./, "");
  const known = (await listSearchConsoleSites(token, f)).find((s) => s.id === job.site || s.id === `sc-domain:${host}`);
  let resourceId: string | null = null;
  let verifiedBy: string | undefined;
  if (!known) {
    // Try the ways that need nothing on the site from the person first: the Google Analytics tag
    // or Google Tag Manager already on the site, then the meta tag we gave earlier.
    const methods = ["ANALYTICS", "TAG_MANAGER", ...(job.result.metaTag ? (["META"] as const) : [])] as const;
    for (const m of methods) {
      const r = await tryVerify(f, token, job.site, m);
      if (r.ok) {
        resourceId = r.id;
        verifiedBy = m;
        break;
      }
    }
    if (!resourceId) {
      const metaTag = job.result.metaTag ?? (await getMetaTag(f, token, job.site));
      await save(db, job, {
        status: "verify",
        result: { ...job.result, metaTag },
        error: job.status === "verify" ? "Google did not find the tag on the site yet. Check that it is inside <head> of the home page and the site is published, then check again." : null,
      });
      return { job: job.id };
    }
    await addSearchConsoleSite(f, token, job.site);
  }
  let note: string | undefined;
  if (job.share_email) {
    try {
      await addSiteOwner(f, token, resourceId ?? encodeURIComponent(job.site), job.share_email);
    } catch {
      note = CREATE_ERRORS.shareFailed;
    }
  }
  const siteId = known?.id ?? job.site;
  const connectionId = await connect(db, cfg, job, refreshToken, { id: siteId, name: known?.name ?? siteId, group: null });
  await save(db, job, { status: "done", clearSecret: true, error: null, result: { ...job.result, verifiedBy, connectionId, note, existing: Boolean(known) } });
  return { job: job.id };
}

/** Saves a new job with the encrypted grant. */
export async function insertJob(
  db: pg.Pool,
  encryptionKey: string,
  args: { userId: string; workspaceId: string; companyId: string; provider: "ga4" | "google_search_console"; site: string; shareEmail: string | null; refreshToken: string; scopes: string[] },
): Promise<CreateJob> {
  const row = (
    await db.query<CreateJob>(
      `insert into public.google_create_jobs (user_id, workspace_id, company_id, provider_id, site, share_email, scopes)
       values ($1, $2, $3, $4, $5, $6, $7) returning *`,
      [args.userId, args.workspaceId, args.companyId, args.provider, args.site, args.shareEmail, args.scopes],
    )
  ).rows[0]!;
  const ciphertext = encryptSecret(args.refreshToken, encryptionKey, `gcreate:${row.id}`);
  await db.query(`update public.google_create_jobs set ciphertext = $2 where id = $1`, [row.id, ciphertext]);
  return { ...row, ciphertext };
}

/** The person's latest job waiting for Google's terms (Google sends them back to the OAuth callback). */
export async function latestTosJob(db: pg.Pool, userId: string): Promise<string | null> {
  return (
    (
      await db.query<{ id: string }>(
        `select id from public.google_create_jobs where user_id = $1 and status = 'tos' and expires_at > now() and updated_at > now() - interval '2 hours'
          order by updated_at desc limit 1`,
        [userId],
      )
    ).rows[0]?.id ?? null
  );
}

export { gaTermsUrl };
