import { randomUUID } from "node:crypto";
import { addDays, enumerateDates, localDate } from "../../lib/dates";
import {
  type CheckedMetric,
  compareTotals,
  completenessLookback,
  expectedUpTo,
  type Mismatch,
  mismatchMessage,
  missingDaysMessage,
  pick,
  PROBLEM_RANK,
  type ProblemCode,
  providerDelay,
  ROWS_MAY_BE_EMPTY,
  SOURCE_TOLERANCE,
  staleMessage,
  sumTotals,
  toRanges,
  type Totals,
  uncoveredDays,
  WRITE_TOLERANCE,
} from "../../lib/dataChecks";
import { ga4SelectionProblem } from "../../lib/ga4Catalog";
import type { NormalizedRow } from "../../lib/model";
import type { ServerConfig } from "../config";
import { decryptSecret, encryptSecret, redact } from "../crypto";
import type { Queryable } from "../db";
import { emailConfigured, escapeHtml, sendEmail } from "../email/resend";
import { connectorFor } from "../connectors/factory";
import type { FetchLike } from "../connectors/google";
import { type Connector, ConnectorError, type FetchContext, type ProviderDailyRecord } from "../connectors/types";
import { normalizeProviderRecords } from "../ingestion/normalize";
import { getResourceForCompany, toDatasetRef } from "../registry/registry";
import type { DailyTotals, DatasetRef, Warehouse, WarehouseProvider } from "../warehouse/types";

// Automatic checks of the written data (docs/PROJECT_LOG.md, 2026-12-06 evening).
//  * after every load: what was fetched = what is stored; GA4 / Search Console also against a
//    separate totals request; no lost days; data up to date (allowing the provider's delay);
//  * weekly: one random final day is fetched again and compared;
//  * a mismatch or lost days are reloaded once automatically; a problem that stays is e-mailed
//    to the company's owner (at most once a day per connector).
// A check never fails a load: errors are logged and the next check tries again.

/** Sources whose written data is checked (Supabase app database: the funnel is read live, nothing to compare). */
export const CHECKED_PROVIDERS = new Set(["ga4", "google_search_console", "stripe", "bing_webmaster", "microsoft_clarity", "google_ads", "meta_ads"]);

/** Numbers each source fills (the others are empty on both sides). Clarity: completeness and freshness only. */
export const PROVIDER_METRICS: Record<string, CheckedMetric[]> = {
  ga4: ["sessions", "conversions", "attributed_revenue"],
  google_search_console: ["clicks", "impressions"],
  bing_webmaster: ["clicks", "impressions"],
  stripe: ["billed_revenue"],
  microsoft_clarity: [],
  google_ads: ["clicks", "impressions"],
  meta_ads: ["clicks", "impressions"],
};

export const SOURCE_LABEL: Record<string, string> = {
  ga4: "GA4",
  google_search_console: "Search Console",
  bing_webmaster: "Bing",
  stripe: "Stripe",
  microsoft_clarity: "Clarity",
  google_ads: "Google Ads",
  meta_ads: "Meta Ads",
};

export interface CheckConnection {
  id: string;
  workspace_id: string;
  company_id: string;
  provider_id: string;
  mode: string;
  status: string;
  external_account_id: string | null;
  data_as_of: string | null;
  last_error: string | null;
}

export interface Finding {
  code: ProblemCode;
  message: string;
  /** Days a reload should cover (null when a reload cannot help). */
  days?: string[];
  escalateNow?: boolean;
  details?: Record<string, unknown>;
}

export interface CheckRow {
  connection_id: string;
  status: "ok" | "problem";
  problem_code: ProblemCode | null;
  problem_message: string | null;
  problem_from: string | null;
  problem_to: string | null;
  problem_since: Date | null;
  auto_reload_at: Date | null;
  escalated: boolean;
  last_email_at: Date | null;
  checked_at: Date;
  source_checked_at: Date | null;
  next_weekly_at: Date;
}

function log(entry: Record<string, unknown>): void {
  process.stdout.write(JSON.stringify({ ts: new Date().toISOString(), ...entry }) + "\n");
}

function totalsOf(t: DailyTotals): Totals {
  return {
    sessions: t.sessions,
    conversions: t.conversions,
    attributed_revenue: t.attributed_revenue,
    billed_revenue: t.billed_revenue,
    clicks: t.clicks,
    impressions: t.impressions,
  };
}

/** Per-day sums of the dashboard rows a load was about to write. */
export function expectedByDay(rows: NormalizedRow[]): Map<string, Totals> {
  const out = new Map<string, Totals>();
  for (const r of rows) {
    const t = out.get(r.metric_date) ?? {};
    const add = (k: CheckedMetric, v: number | null) => {
      if (v !== null && v !== undefined) t[k] = (t[k] ?? 0) + Number(v);
    };
    add("sessions", r.sessions);
    add("conversions", r.conversions);
    add("attributed_revenue", r.attributed_revenue);
    add("billed_revenue", r.billed_revenue);
    add("clicks", r.clicks);
    add("impressions", r.impressions);
    out.set(r.metric_date, t);
  }
  return out;
}

/** Stripe: number of balance transactions per day in the fetched table rows. */
export function transactionsByDay(records: ProviderDailyRecord[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of records) {
    if (r.role !== "table") continue;
    const n = Number((r.raw as { transactions?: unknown }).transactions);
    if (Number.isFinite(n)) out.set(r.date, (out.get(r.date) ?? 0) + n);
  }
  return out;
}

async function connectionRunIds(db: Queryable, connectionId: string): Promise<string[]> {
  return (await db.query<{ id: string }>(`select id from public.sync_runs where connection_id = $1`, [connectionId])).rows.map((r) => r.id);
}

/** Windows of successful loads (one per run), from `since` on. */
async function loadedWindows(db: Queryable, connectionId: string, since: string): Promise<{ windows: { from: string; to: string }[]; first: string | null }> {
  const r = await db.query<{ from: string; to: string }>(
    `select to_char(window_start, 'YYYY-MM-DD') as "from", to_char(window_end, 'YYYY-MM-DD') as "to"
       from public.sync_runs
      where connection_id = $1 and status = 'succeeded' and window_start is not null and window_end is not null and window_end >= $2`,
    [connectionId, since],
  );
  const f = await db.query<{ first: string | null }>(
    `select to_char(min(window_start), 'YYYY-MM-DD') as first from public.sync_runs
      where connection_id = $1 and status = 'succeeded' and window_start is not null`,
    [connectionId],
  );
  return { windows: r.rows, first: f.rows[0]?.first ?? null };
}

/**
 * Completeness and freshness. A day counts as loaded when a successful load covered it (a day
 * without rows can be a real zero, e.g. no payments). Days inside the provider's normal delay are
 * never reported. Freshness follows the last day with data — for Stripe the last loaded day.
 */
export async function completenessFindings(
  db: Queryable,
  conn: CheckConnection,
  today: string,
  extraWindow?: { from: string; to: string },
): Promise<Finding[]> {
  const p = conn.provider_id;
  const upTo = expectedUpTo(today, p);
  const since = addDays(today, -completenessLookback(p) - 1);
  const { windows, first: firstLoaded } = await loadedWindows(db, conn.id, since);
  if (extraWindow) windows.push(extraWindow);
  const first = [firstLoaded, extraWindow?.from].filter((x): x is string => Boolean(x)).sort()[0];
  if (!first) return [];
  const out: Finding[] = [];
  const from = first > since ? first : addDays(since, 1);
  const gaps = uncoveredDays(windows, from, upTo);
  const canReload = p !== "microsoft_clarity";
  if (gaps.length) {
    out.push({ code: "missing_days", message: missingDaysMessage(gaps, canReload), days: canReload ? gaps : undefined, details: { days: gaps.slice(0, 60) } });
  }
  const lastLoaded = windows.map((w) => w.to).sort().pop() ?? null;
  const last = ROWS_MAY_BE_EMPTY.has(p) ? lastLoaded : conn.data_as_of;
  if ((!last || last < upTo) && !gaps.includes(upTo)) {
    out.push({ code: "stale", message: staleMessage(last, upTo), details: { last, expected: upTo, delay_days: providerDelay(p) } });
  }
  return out;
}

function mismatchFinding(conn: CheckConnection, mm: Mismatch[], range: { from: string; to: string }, kind: string): Finding {
  return {
    code: "mismatch",
    message: mismatchMessage(SOURCE_LABEL[conn.provider_id] ?? conn.provider_id, mm, range),
    days: enumerateDates(range.from, range.to),
    details: { kind, range, mismatches: mm },
  };
}

/** Compares stored day totals with expected ones; returns the mismatch over the days that differ. */
function compareDays(stored: Map<string, Totals>, expected: Map<string, Totals>, metrics: CheckedMetric[], tol: typeof WRITE_TOLERANCE | typeof SOURCE_TOLERANCE) {
  const days = [...new Set([...stored.keys(), ...expected.keys()])].sort();
  const bad = days.filter((d) => compareTotals(pick(stored.get(d) ?? {}, metrics), pick(expected.get(d) ?? {}, metrics), tol).length > 0);
  if (!bad.length) return null;
  const sum = (m: Map<string, Totals>) => sumTotals(bad.map((d) => m.get(d) ?? {}));
  let mm = compareTotals(pick(sum(stored), metrics), pick(sum(expected), metrics), tol);
  if (!mm.length) {
    // Differences cancel out over the days: report the worst day.
    const d = bad[0]!;
    mm = compareTotals(pick(stored.get(d) ?? {}, metrics), pick(expected.get(d) ?? {}, metrics), tol);
  }
  return { days: bad, mismatches: mm };
}

export interface AfterLoadInput {
  run: { id: string; idempotency_key?: unknown };
  conn: CheckConnection;
  connector: Connector;
  wh: Warehouse;
  ref: DatasetRef;
  window: { from: string; to: string };
  normalized: NormalizedRow[];
  records: ProviderDailyRecord[];
  fetchCtx: FetchContext;
  today: string;
  now: Date;
}

/** Runs right after a successful load (live connectors). Never throws. */
export async function checkAfterLoad(db: Queryable, i: AfterLoadInput): Promise<void> {
  try {
    const findings: Finding[] = [];
    const metrics = PROVIDER_METRICS[i.conn.provider_id] ?? [];
    let sourceChecked = false;
    if (metrics.length) {
      const storedRows = await i.wh.connectionDailyTotals(i.ref, { origin: i.connector.origin, accountId: i.conn.external_account_id ?? "", range: i.window });
      const stored = new Map(storedRows.map((r) => [r.date, totalsOf(r)]));
      // 1. What the source sent = what was written.
      const write = compareDays(stored, expectedByDay(i.normalized), metrics, WRITE_TOLERANCE);
      if (write) findings.push(mismatchFinding(i.conn, write.mismatches, { from: write.days[0]!, to: write.days[write.days.length - 1]! }, "write"));
      if (i.conn.provider_id === "stripe") {
        const tx = await i.wh.rawDailySum(i.ref, { syncRunIds: await connectionRunIds(db, i.conn.id), source: "stripe", field: "transactions", range: i.window });
        const storedTx = new Map<string, Totals>(tx.map((r) => [r.date, { transactions: r.value }]));
        const expTx = new Map<string, Totals>([...transactionsByDay(i.records)].map(([d, n]) => [d, { transactions: n }]));
        const t = compareDays(storedTx, expTx, ["transactions"], SOURCE_TOLERANCE);
        if (t && !write) findings.push(mismatchFinding(i.conn, t.mismatches, { from: t.days[0]!, to: t.days[t.days.length - 1]! }, "write"));
      }
      sourceChecked = true;
      // 2. GA4 / Search Console: a separate totals request for the window (no breakdowns).
      const ga4Skip = i.conn.provider_id === "ga4" && (Boolean(i.fetchCtx.ga4Export) || Boolean(ga4SelectionProblem(i.fetchCtx.options?.ga4Reports)));
      if (i.connector.fetchSourceTotals && !ga4Skip && !write) {
        const src = await i.connector.fetchSourceTotals({ ...i.fetchCtx, window: i.window });
        const srcSum = sumTotals(src.rows);
        const storedSum = sumTotals(storedRows.map(totalsOf));
        const mm = compareTotals(pick(storedSum, metrics), pick(srcSum, metrics), SOURCE_TOLERANCE);
        if (mm.length) findings.push(mismatchFinding(i.conn, mm, i.window, "source_totals"));
      }
    }
    findings.push(...(await completenessFindings(db, i.conn, i.today, i.window)));
    await saveCheck(db, i.conn, findings, {
      now: i.now,
      checkedWindow: i.window,
      isAutomaticReload: String(i.run.idempotency_key ?? "").startsWith("recheck:"),
      sourceChecked,
    });
  } catch (err) {
    log({ level: "warn", msg: "check.after_load_failed", connection_id: i.conn.id, error: redact((err as Error).message) });
  }
}

/** Queues reload runs for the given days (parts of up to a month). Returns how many were queued. */
async function queueReload(db: Queryable, conn: CheckConnection, days: string[]): Promise<number> {
  const busy = await db.query(
    `select 1 from public.sync_runs where connection_id = $1 and status in ('queued', 'running') and idempotency_key like 'recheck:%' limit 1`,
    [conn.id],
  );
  if (busy.rows.length) return 0;
  let n = 0;
  for (const r of toRanges(days, 31)) {
    const ins = await db.query(
      `insert into public.sync_runs (workspace_id, company_id, connection_id, provider_id, trigger, window_start, window_end, idempotency_key, is_simulated)
       values ($1, $2, $3, $4, 'backfill', $5, $6, $7, false) on conflict (idempotency_key) do nothing`,
      [conn.workspace_id, conn.company_id, conn.id, conn.provider_id, r.from, r.to, `recheck:${conn.id}:${r.from}:${r.to}:${randomUUID()}`],
    );
    n += ins.rowCount ?? 0;
  }
  return n;
}

/**
 * Stores the outcome. A reloadable problem is reloaded once automatically; it is escalated
 * (e-mailed) only when it is still there after that reload, or after two days of waiting.
 * Stale data is escalated after a day. Sign-in expired and failed loads come after the
 * load's own retries, so they are escalated at once.
 */
export async function saveCheck(
  db: Queryable,
  conn: CheckConnection,
  findings: Finding[],
  opts: { now: Date; checkedWindow?: { from: string; to: string }; isAutomaticReload?: boolean; sourceChecked?: boolean; weekly?: boolean },
): Promise<CheckRow> {
  const prev = (await db.query<CheckRow>(`select * from public.connection_checks where connection_id = $1`, [conn.id])).rows[0];
  const top = [...findings].sort((a, b) => PROBLEM_RANK[a.code] - PROBLEM_RANK[b.code])[0];
  const isoDay = (d: Date | string | null) => (d === null ? null : typeof d === "string" ? d.slice(0, 10) : d.toISOString().slice(0, 10));
  // A mismatch found earlier for days this check did not look at stays until those days are checked again.
  const keepPrev =
    !top &&
    prev?.status === "problem" &&
    prev.problem_code === "mismatch" &&
    !(opts.checkedWindow && prev.problem_from && prev.problem_to && isoDay(prev.problem_from)! >= opts.checkedWindow.from && isoDay(prev.problem_to)! <= opts.checkedWindow.to);

  let row: Omit<CheckRow, "checked_at" | "next_weekly_at" | "last_email_at" | "source_checked_at"> & { details: Record<string, unknown> };
  if (keepPrev) {
    row = { ...prev!, details: {} };
  } else if (top) {
    const same = prev?.status === "problem" && prev.problem_code === top.code;
    let autoReloadAt = same ? prev!.auto_reload_at : null;
    let escalated = Boolean(top.escalateNow) || (same && prev!.escalated);
    const since = same && prev!.problem_since ? prev!.problem_since : opts.now;
    if (top.days?.length) {
      if (opts.isAutomaticReload) escalated = true;
      else if (!autoReloadAt) {
        if ((await queueReload(db, conn, top.days)) > 0) autoReloadAt = opts.now;
      } else if (opts.now.getTime() - new Date(autoReloadAt).getTime() > 2 * 86_400_000) escalated = true;
    }
    if (top.code === "stale" && opts.now.getTime() - new Date(since).getTime() > 86_400_000) escalated = true;
    const days = top.days ?? [];
    row = {
      connection_id: conn.id,
      status: "problem",
      problem_code: top.code,
      problem_message: top.message,
      problem_from: days.length ? [...days].sort()[0]! : null,
      problem_to: days.length ? [...days].sort()[days.length - 1]! : null,
      problem_since: since,
      auto_reload_at: autoReloadAt,
      escalated,
      details: { ...(top.details ?? {}), other: findings.filter((f) => f !== top).map((f) => f.message) },
    };
  } else {
    row = { connection_id: conn.id, status: "ok", problem_code: null, problem_message: null, problem_from: null, problem_to: null, problem_since: null, auto_reload_at: null, escalated: false, details: {} };
  }
  const r = await db.query<CheckRow>(
    `insert into public.connection_checks (connection_id, workspace_id, company_id, status, problem_code, problem_message, problem_from, problem_to,
        problem_since, auto_reload_at, escalated, checked_at, source_checked_at, details, next_weekly_at, updated_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, case when $13 then $12::timestamptz else null end, $14,
             $12::timestamptz + make_interval(days => 1 + floor(random() * 7)::int), now())
     on conflict (connection_id) do update set
        status = excluded.status, problem_code = excluded.problem_code, problem_message = excluded.problem_message,
        problem_from = excluded.problem_from, problem_to = excluded.problem_to, problem_since = excluded.problem_since,
        auto_reload_at = excluded.auto_reload_at, escalated = excluded.escalated, checked_at = excluded.checked_at,
        source_checked_at = case when $13 then excluded.checked_at else public.connection_checks.source_checked_at end,
        details = case when $15 then public.connection_checks.details else excluded.details end,
        next_weekly_at = case when $16 then excluded.checked_at + interval '7 days' else public.connection_checks.next_weekly_at end,
        updated_at = now()
     returning *`,
    [
      conn.id, conn.workspace_id, conn.company_id, row.status, row.problem_code, row.problem_message, row.problem_from, row.problem_to,
      row.problem_since, row.auto_reload_at, row.escalated, opts.now, Boolean(opts.sourceChecked), JSON.stringify(row.details), keepPrev, Boolean(opts.weekly),
    ],
  );
  return r.rows[0]!;
}

export interface CheckDeps {
  cfg: ServerConfig;
  getWarehouse: (p: WarehouseProvider) => Promise<Warehouse>;
  now?: () => Date;
  connectorOverride?: (providerId: string, mode: string) => Connector;
  fetchImpl?: FetchLike;
  /** Test hook: which final day the weekly check picks. */
  pickDay?: (days: string[]) => string;
}

async function connectionWithTz(db: Queryable, connectionId: string): Promise<(CheckConnection & { timezone: string; settings: { ga4_reports?: string[]; columns?: string[] } | null }) | undefined> {
  return (
    await db.query(
      `select c.id, c.workspace_id, c.company_id, c.provider_id, c.mode, c.status, c.external_account_id,
              to_char(c.data_as_of, 'YYYY-MM-DD') as data_as_of, c.last_error, c.settings, co.timezone
         from public.company_connections c join public.companies co on co.id = c.company_id where c.id = $1`,
      [connectionId],
    )
  ).rows[0];
}

/**
 * Weekly recheck of one random final day per connector: the day is fetched again from the source
 * and compared with what is stored. Processes at most `limit` due connectors per call.
 */
export async function runWeeklyChecks(db: Queryable, deps: CheckDeps, limit = 3): Promise<number> {
  const due = await db.query<{ connection_id: string }>(
    `update public.connection_checks k set next_weekly_at = now() + interval '1 hour'
      where k.connection_id in (
        select k2.connection_id from public.connection_checks k2
          join public.company_connections c on c.id = k2.connection_id
         where k2.next_weekly_at <= now() and c.mode = 'live' and c.status = 'connected'
         order by k2.next_weekly_at limit $1 for update of k2 skip locked)
     returning k.connection_id`,
    [limit],
  );
  for (const d of due.rows) await weeklyCheckOne(db, deps, d.connection_id);
  return due.rows.length;
}

export async function weeklyCheckOne(db: Queryable, deps: CheckDeps, connectionId: string): Promise<void> {
  const now = deps.now?.() ?? new Date();
  const conn = await connectionWithTz(db, connectionId);
  if (!conn || conn.mode !== "live" || !CHECKED_PROVIDERS.has(conn.provider_id)) return;
  const today = localDate(now, conn.timezone);
  try {
    const findings: Finding[] = [];
    const metrics = PROVIDER_METRICS[conn.provider_id] ?? [];
    let sourceChecked = false;
    let checked: { from: string; to: string } | undefined;
    const resource = await getResourceForCompany(db, conn.company_id);
    if (metrics.length && resource?.status === "ready") {
      const connector = deps.connectorOverride?.(conn.provider_id, conn.mode) ?? connectorFor(conn.provider_id, "live", deps.cfg, deps.fetchImpl);
      // A final day: past the provider's delay and its finalization window, covered by a successful load.
      const hi = addDays(today, -1 - Math.max(providerDelay(conn.provider_id), connector.finalizationDays));
      const lo = addDays(today, -60);
      const { windows } = await loadedWindows(db, conn.id, lo);
      const candidates = lo <= hi ? enumerateDates(lo, hi).filter((d) => windows.some((w) => w.from <= d && d <= w.to)) : [];
      const exportLink = conn.provider_id === "ga4"
        ? (await db.query(`select 1 from public.ga4_export_links where connection_id = $1 and status in ('waiting_first_export', 'active')`, [conn.id])).rows.length > 0
        : false;
      if (candidates.length && !exportLink) {
        const day = deps.pickDay ? deps.pickDay(candidates) : candidates[Math.floor(Math.random() * candidates.length)]!;
        checked = { from: day, to: day };
        const ref = toDatasetRef(resource);
        const wh = await deps.getWarehouse(resource.provider);
        const secret = (await db.query<{ ciphertext: string }>(`select ciphertext from public.connection_secrets where connection_id = $1`, [conn.id])).rows[0];
        if (!secret || !deps.cfg.tokenEncryptionKey) throw new ConnectorError("auth_expired", "no stored authorization");
        const encKey = deps.cfg.tokenEncryptionKey;
        const ctx: FetchContext = {
          // A source may hand out a new sign-in here as well (Etsy, Bing): losing it would end the connection.
          saveCredentials: async (refreshToken) => {
            await db.query(`update public.connection_secrets set ciphertext = $2, updated_at = now() where connection_id = $1`, [conn.id, encryptSecret(refreshToken, encKey, conn.id)]);
          },
          window: checked,
          externalAccountId: conn.external_account_id ?? "",
          companyId: conn.company_id,
          companyTimezone: conn.timezone,
          credentials: { refreshToken: decryptSecret(secret.ciphertext, deps.cfg.tokenEncryptionKey, conn.id) },
          now,
          options: { ga4Reports: conn.settings?.ga4_reports ?? [], columns: conn.settings?.columns ?? [] },
        };
        const stored = (await wh.connectionDailyTotals(ref, { origin: connector.origin, accountId: conn.external_account_id ?? "", range: checked })).map(totalsOf);
        let source: Totals;
        let storedSum = sumTotals(stored);
        if (connector.fetchSourceTotals) {
          source = sumTotals((await connector.fetchSourceTotals(ctx)).rows);
        } else {
          const fetched = await connector.fetchDaily(ctx);
          const norm = normalizeProviderRecords(fetched.records, { syncRunId: "check", origin: connector.origin, isSimulated: false, today, finalizationDays: connector.finalizationDays, now });
          source = sumTotals([...expectedByDay(norm.normalized.filter((r) => r.metric_date === day)).values()]);
          if (conn.provider_id === "stripe") {
            source.transactions = transactionsByDay(fetched.records).get(day) ?? 0;
            const tx = await wh.rawDailySum(ref, { syncRunIds: await connectionRunIds(db, conn.id), source: "stripe", field: "transactions", range: checked });
            storedSum = { ...storedSum, transactions: tx[0]?.value ?? 0 };
          }
        }
        const m = conn.provider_id === "stripe" ? [...metrics, "transactions" as const] : metrics;
        const mm = compareTotals(pick(storedSum, m), pick(source, m), SOURCE_TOLERANCE);
        if (mm.length) findings.push(mismatchFinding(conn, mm, checked, "weekly"));
        sourceChecked = true;
      }
    }
    findings.push(...(await completenessFindings(db, conn, today)));
    await saveCheck(db, conn, findings, { now, checkedWindow: checked, sourceChecked, weekly: true });
  } catch (err) {
    // Expired sign-in or a provider outage: the state check reports it; try again tomorrow.
    await db.query(`update public.connection_checks set next_weekly_at = now() + interval '1 day' where connection_id = $1`, [conn.id]);
    log({ level: "warn", msg: "check.weekly_failed", connection_id: conn.id, error: redact((err as Error).message) });
  }
}

/**
 * Hourly (with the scheduler's maintenance): connectors whose sign-in expired or whose load failed
 * after its retries, and data that stopped arriving although nothing failed.
 */
export async function refreshConnectionStates(db: Queryable, deps: { now?: () => Date }, limit = 100): Promise<number> {
  const now = deps.now?.() ?? new Date();
  const rows = await db.query<CheckConnection & { timezone: string }>(
    `select c.id, c.workspace_id, c.company_id, c.provider_id, c.mode, c.status, c.external_account_id,
            to_char(c.data_as_of, 'YYYY-MM-DD') as data_as_of, c.last_error, co.timezone
       from public.company_connections c
       join public.companies co on co.id = c.company_id
       left join public.connection_checks k on k.connection_id = c.id
      where c.mode = 'live' and c.activated_at is not null and c.provider_id = any($1::text[])
        and c.status in ('connected', 'expired', 'error')
        and (k.connection_id is null and c.status <> 'connected' or k.checked_at < now() - interval '1 hour')
      order by k.checked_at nulls first
      limit $2`,
    [[...CHECKED_PROVIDERS], limit],
  );
  for (const c of rows.rows) {
    try {
      let findings: Finding[];
      if (c.status === "expired") {
        findings = [{ code: "auth_expired", message: "Sign-in expired — reconnect to keep data updating", escalateNow: true }];
      } else if (c.status === "error") {
        findings = [{ code: "load_failed", message: `Updates are failing${c.last_error ? `: ${redact(c.last_error).slice(0, 120)}` : ""}`, escalateNow: true }];
      } else {
        findings = await completenessFindings(db, c, localDate(now, c.timezone));
      }
      await saveCheck(db, c, findings, { now });
    } catch (err) {
      log({ level: "warn", msg: "check.state_failed", connection_id: c.id, error: redact((err as Error).message) });
    }
  }
  return rows.rows.length;
}

/**
 * E-mails the owner(s) of the company's workspace about problems that did not go away by
 * themselves; at most one e-mail per connector per 24 hours. Without RESEND_API_KEY / EMAIL_FROM
 * nothing is sent (the card still shows the problem).
 */
export async function sendProblemEmails(db: Queryable, cfg: ServerConfig, fetchImpl?: FetchLike, limit = 20): Promise<number> {
  if (!emailConfigured(cfg.email)) return 0;
  const due = await db.query<{ connection_id: string; workspace_id: string; problem_message: string; problem_code: string; provider_id: string; account: string | null; company: string; prev: Date | null }>(
    `select k.connection_id, k.workspace_id, k.problem_message, k.problem_code, c.provider_id, c.external_account_name as account, co.name as company, k.last_email_at as prev
       from public.connection_checks k
       join public.company_connections c on c.id = k.connection_id
       join public.companies co on co.id = k.company_id
      where k.status = 'problem' and k.escalated and c.status <> 'disconnected'
        and (k.last_email_at is null or k.last_email_at < now() - interval '24 hours')
      limit $1`,
    [limit],
  );
  let sent = 0;
  for (const d of due.rows) {
    // Claim first, so two workers never send the same e-mail.
    const claim = await db.query(
      `update public.connection_checks set last_email_at = now()
        where connection_id = $1 and (last_email_at is null or last_email_at < now() - interval '24 hours') returning 1`,
      [d.connection_id],
    );
    if (!claim.rows.length) continue;
    const owners = await db.query<{ email: string }>(
      `select e.email from private.user_emails(array(select user_id from public.workspace_members where workspace_id = $1 and role = 'owner')) e`,
      [d.workspace_id],
    );
    const to = owners.rows.map((o) => o.email).filter(Boolean);
    const msg = problemEmail(cfg.appUrl, d);
    const res = await sendEmail(cfg.email, { to, ...msg }, fetchImpl);
    if (res.sent) {
      sent++;
      log({ level: "info", msg: "check.email_sent", connection_id: d.connection_id, code: d.problem_code });
    } else {
      // Not sent (Resend down, no owner address): allow another try at the next run.
      await db.query(`update public.connection_checks set last_email_at = $2 where connection_id = $1`, [d.connection_id, d.prev]);
      log({ level: "warn", msg: "check.email_failed", connection_id: d.connection_id, error: res.error });
    }
  }
  return sent;
}

const PROVIDER_NAME: Record<string, string> = {
  ga4: "Google Analytics 4",
  google_search_console: "Google Search Console",
  bing_webmaster: "Bing Webmaster Tools",
  stripe: "Stripe",
  microsoft_clarity: "Microsoft Clarity",
  google_ads: "Google Ads",
  meta_ads: "Meta Ads",
};

export function problemEmail(appUrl: string, d: { connection_id: string; problem_message: string; problem_code: string; provider_id: string; account: string | null; company: string }): { subject: string; text: string; html: string } {
  const name = PROVIDER_NAME[d.provider_id] ?? d.provider_id;
  const link = `${appUrl.replace(/\/+$/, "")}/app/connections/${d.connection_id}`;
  const action =
    d.problem_code === "auth_expired"
      ? "Open the connector and press Reconnect to sign in again."
      : d.problem_code === "mismatch" || d.problem_code === "missing_days"
        ? "We already reloaded these days automatically once, but the problem is still there. Open the connector to see details or press Reload these days."
        : "We will keep trying automatically. Open the connector to see details.";
  const subject = `${d.company}: ${name} needs attention`;
  const text = `${d.company} — ${name}${d.account ? ` (${d.account})` : ""}\n\n${d.problem_message}\n\n${action}\n\n${link}\n\nYou get at most one such e-mail a day per connector.`;
  const html = `<p><strong>${escapeHtml(d.company)}</strong> — ${escapeHtml(name)}${d.account ? ` (${escapeHtml(d.account)})` : ""}</p>
<p>${escapeHtml(d.problem_message)}</p><p>${escapeHtml(action)}</p><p><a href="${escapeHtml(link)}">Open the connector</a></p>
<p style="color:#6b7280;font-size:12px">You get at most one such e-mail a day per connector.</p>`;
  return { subject, text, html };
}
