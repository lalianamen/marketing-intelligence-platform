import pg from "pg";
import { createHash, randomBytes } from "node:crypto";
import { addDays, zonedTimeToUtc } from "../../lib/dates";
import { channelOf, type FunnelStage, PAGE_VIEW } from "../../lib/funnel";
import type { PaymentTouch } from "../../lib/channelMoney";
import { type AppDbSnapshot, SYSTEM_SCHEMAS } from "../../lib/appDbNews";
import { type Connector, ConnectorError, type FetchContext, type FetchResult, type ProviderDailyRecord } from "./types";

// "Your app's database" connector (Supabase).
// The customer's database gets a schema `marketing_intel` with views in a fixed
// shape (see docs/CONNECTORS.md → App database). The platform connects as its own
// login role `mi_reader`, which may only read that schema (read-only transactions,
// statement timeout). The role and its password come from a script the platform
// generates; the customer runs it in Supabase → SQL Editor.
// Only Supabase hosts are accepted (no arbitrary hosts → no SSRF into private networks).
//
// Two uses:
//  - fetchDaily: daily totals per event for the dashboard and the connector table
//    (no person-level rows are stored by the platform);
//  - loadFunnel: the Funnel page, computed live in the customer's database.

export const READER_ROLE = "mi_reader";
const SCHEMA = "marketing_intel";

export interface AppDbTarget {
  host: string;
  port: number;
  database: string;
  projectRef: string;
}

/**
 * Reads Supabase's "Connection string" (Connect → Session pooler or Transaction pooler),
 * e.g. postgresql://postgres.abcd…:[YOUR-PASSWORD]@aws-0-us-east-1.pooler.supabase.com:5432/postgres.
 * The password part is ignored: the platform uses its own read-only role.
 */
export function parseSupabaseConnection(raw: string): AppDbTarget | string {
  const s = raw.trim();
  let u: URL;
  try {
    u = new URL(s.replace(/\[YOUR-PASSWORD\]/gi, "x"));
  } catch {
    return "This does not look like a connection string. In Supabase click Connect and copy the Session pooler string.";
  }
  if (!/^postgres(ql)?:$/.test(u.protocol)) return "The connection string should start with postgresql://.";
  const host = u.hostname.toLowerCase();
  if (!/^[a-z0-9-]+\.pooler\.supabase\.com$/.test(host)) {
    return "Please use the pooler connection string (its address ends with pooler.supabase.com): Supabase → Connect → Session pooler.";
  }
  const user = decodeURIComponent(u.username);
  const ref = /^[a-z_]+\.([a-z0-9]{20})$/.exec(user)?.[1];
  if (!ref) return "The connection string has no project id (the user name should look like postgres.abcd…).";
  const port = Number(u.port || 5432);
  if (port !== 5432 && port !== 6543) return "Unexpected port; use the Session pooler string (port 5432).";
  const database = decodeURIComponent(u.pathname.replace(/^\//, "")) || "postgres";
  if (!/^[A-Za-z0-9_]{1,63}$/.test(database)) return "Unexpected database name.";
  return { host, port: 5432, database, projectRef: ref };
}

export function newReaderPassword(): string {
  return randomBytes(24).toString("base64url");
}

/** The script the customer runs once in Supabase → SQL Editor (creates the read-only role). */
export function readerScript(password: string): string {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(password)) throw new Error("bad password");
  return [
    "-- Marketing Intelligence: a login that can ONLY read the schema marketing_intel.",
    "-- Safe to run again (it resets the password). To cut access: drop role mi_reader;",
    "do $$ begin",
    `  if not exists (select 1 from pg_roles where rolname = '${READER_ROLE}') then`,
    `    create role ${READER_ROLE} login password '${password}';`,
    "  else",
    `    alter role ${READER_ROLE} with login password '${password}';`,
    "  end if;",
    "end $$;",
    `alter role ${READER_ROLE} set default_transaction_read_only = on;`,
    `alter role ${READER_ROLE} set statement_timeout = '20s';`,
    `alter role ${READER_ROLE} connection limit 3;`,
    `create schema if not exists ${SCHEMA};`,
    `grant usage on schema ${SCHEMA} to ${READER_ROLE};`,
    `grant select on all tables in schema ${SCHEMA} to ${READER_ROLE};`,
    `grant execute on all functions in schema ${SCHEMA} to ${READER_ROLE};`,
    `alter default privileges in schema ${SCHEMA} grant select on tables to ${READER_ROLE};`,
    "",
  ].join("\n");
}

export interface AppDbSecret {
  target: AppDbTarget;
  password: string;
}

export function encodeSecret(s: AppDbSecret): string {
  return JSON.stringify(s);
}
export function decodeSecret(raw: string): AppDbSecret {
  try {
    const s = JSON.parse(raw) as AppDbSecret;
    if (s?.target?.host && s.password) return s;
  } catch {
    /* fall through */
  }
  throw new ConnectorError("auth_expired", "app database: stored connection is unreadable; connect again");
}

export type ClientFactory = (secret: AppDbSecret) => pg.Client;

const defaultFactory: ClientFactory = (s) =>
  new pg.Client({
    host: s.target.host,
    port: s.target.port,
    database: s.target.database,
    user: `${READER_ROLE}.${s.target.projectRef}`,
    password: s.password,
    // Supabase's pooler presents its own certificate chain; the connection is encrypted.
    ssl: { rejectUnauthorized: false },
    connectionTimeoutMillis: 10_000,
    statement_timeout: 20_000,
    query_timeout: 25_000,
    application_name: "marketing-intelligence",
  });

function mapPgError(err: unknown): ConnectorError {
  const e = err as { code?: string; message?: string };
  const msg = String(e.message ?? "");
  if (e.code === "28P01" || /password authentication failed|authentication failed/i.test(msg))
    return new ConnectorError("auth_expired", "app database: the platform's login was not accepted (run the script again)");
  if (e.code === "42501" || /permission denied/i.test(msg)) return new ConnectorError("permission_denied", "app database: no permission to read marketing_intel");
  if (e.code === "3F000" || e.code === "42P01" || /does not exist/i.test(msg))
    return new ConnectorError("invalid_request", "app database: the schema marketing_intel or one of its views is missing");
  if (e.code === "57014" || /timeout/i.test(msg)) return new ConnectorError("timeout", "app database: the query took too long");
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|Tenant or user not found/i.test(msg))
    return new ConnectorError("unavailable", `app database: could not connect (${msg.slice(0, 80)})`);
  return new ConnectorError("invalid_request", `app database: ${msg.slice(0, 160)}`);
}

export async function withAppDb<T>(secret: AppDbSecret, fn: (c: pg.Client) => Promise<T>, factory: ClientFactory = defaultFactory): Promise<T> {
  const c = factory(secret);
  try {
    await c.connect();
    await c.query("begin read only");
    const out = await fn(c);
    await c.query("rollback");
    return out;
  } catch (err) {
    if (err instanceof ConnectorError) throw err;
    throw mapPgError(err);
  } finally {
    await c.end().catch(() => undefined);
  }
}

/** Checks the login and the views; returns the event names found (for choosing funnel stages). */
export async function checkAppDb(secret: AppDbSecret, factory?: ClientFactory): Promise<{ events: string[]; people: number }> {
  return withAppDb(
    secret,
    async (c) => {
      const missing = (
        await c.query<{ v: string }>(
          `select v from unnest(array['events','page_views','identities','people']) v
            where not exists (select 1 from information_schema.tables t where t.table_schema = $1 and t.table_name = v)`,
          [SCHEMA],
        )
      ).rows.map((r) => r.v);
      if (missing.length) throw new ConnectorError("invalid_request", `app database: marketing_intel is missing: ${missing.join(", ")}`);
      const events = (await c.query<{ event: string }>(`select event from ${SCHEMA}.events where event is not null group by event order by count(*) desc limit 200`)).rows.map((r) => r.event);
      const people = Number((await c.query<{ n: string }>(`select count(*) n from ${SCHEMA}.people`)).rows[0]?.n ?? 0);
      return { events, people };
    },
    factory,
  );
}

/**
 * What the customer's database holds now, for "New in your app's data": event names
 * (with their first day) and the names of tables and columns outside Supabase's own schemas.
 * Only names are read from the Postgres catalog (readable by every login); no rows of
 * those tables are read, and the login still cannot read them.
 */
export async function readAppDbSnapshot(
  secret: AppDbSecret,
  timezone: string,
  factory?: ClientFactory,
): Promise<{ snapshot: AppDbSnapshot; eventFirstDay: Record<string, string> }> {
  return withAppDb(
    secret,
    async (c) => {
      const ev = (
        await c.query<{ event: string; first: string }>(
          `select event, to_char(min(at) at time zone $1, 'YYYY-MM-DD') as first
             from ${SCHEMA}.events where event is not null group by event order by min(at) limit 1000`,
          [timezone],
        )
      ).rows;
      const tb = (
        await c.query<{ t: string; cols: string[] }>(
          `select n.nspname || '.' || c.relname as t, array_agg(a.attname::text order by a.attnum) as cols
             from pg_catalog.pg_class c
             join pg_catalog.pg_namespace n on n.oid = c.relnamespace
             join pg_catalog.pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
            where c.relkind in ('r', 'p', 'v', 'm', 'f') and not c.relispartition
              and n.nspname not like 'pg\\_%' and n.nspname <> all($1::text[])
            group by 1 order by 1 limit 2000`,
          [SYSTEM_SCHEMAS],
        )
      ).rows;
      return {
        snapshot: { v: 1, events: ev.map((r) => r.event), tables: Object.fromEntries(tb.map((r) => [r.t, r.cols])) },
        eventFirstDay: Object.fromEntries(ev.map((r) => [r.event, r.first])),
      };
    },
    factory,
  );
}

export const SIGNUP_EVENTS = ["account_created", "signup", "sign_up"];
export const PAID_EVENTS = ["purchase", "subscription_started"];

export class AppDatabaseConnector implements Connector {
  readonly providerId = "app_database" as const;
  readonly origin = "app_database" as const;
  readonly mode = "live" as const;
  readonly requiredScopes = [] as const;
  readonly finalizationDays = 1;
  readonly lookbackDays = 2;

  constructor(private readonly cfg: { factory?: ClientFactory } = {}) {}

  /** Used after a successful load to find new events, tables and columns (never fails the load). */
  async readSnapshot(ctx: FetchContext): Promise<{ snapshot: AppDbSnapshot; eventFirstDay: Record<string, string> }> {
    if (!ctx.credentials) throw new ConnectorError("auth_expired", "app database: no stored connection");
    return readAppDbSnapshot(decodeSecret(ctx.credentials.refreshToken), ctx.companyTimezone, this.cfg.factory);
  }

  async fetchDaily(ctx: FetchContext): Promise<FetchResult> {
    if (!ctx.credentials) throw new ConnectorError("auth_expired", "app database: no stored connection");
    const secret = decodeSecret(ctx.credentials.refreshToken);
    const tz = ctx.companyTimezone;
    const from = zonedTimeToUtc(ctx.window.from, "00:00", tz).toISOString();
    const to = zonedTimeToUtc(addDays(ctx.window.to, 1), "00:00", tz).toISOString();
    const rows = await withAppDb(
      secret,
      async (c) =>
        (
          await c.query<{ date: string; event: string; n: string; amount: string | null; currency: string | null }>(
            `select to_char(at at time zone $3, 'YYYY-MM-DD') as date, event, count(*)::text as n,
                    sum(amount) filter (where coalesce(livemode, true))::text as amount, max(currency) as currency
               from ${SCHEMA}.events
              where at >= $1 and at < $2 and event is not null
              group by 1, 2
             union all
             select to_char(at at time zone $3, 'YYYY-MM-DD'), '${PAGE_VIEW}', count(*)::text, null, null
               from ${SCHEMA}.page_views where at >= $1 and at < $2 group by 1`,
            [from, to, tz],
          )
        ).rows,
      this.cfg.factory,
    );
    const extra = await withAppDb(secret, (c) => readReconciled(c, from, to, tz), this.cfg.factory);
    rows.push(...extra.rows);
    const nullMetrics = { impressions: null, clicks: null, spend: null, sessions: null, conversions: null, conversion_type: null, leads: null, attributed_revenue: null, billed_revenue: null };
    const byDay = new Map<string, { leads: number; paid: number; revenue: number; currency: string | null }>();
    const records: ProviderDailyRecord[] = [];
    for (const r of rows) {
      const n = Number(r.n);
      const amount = r.amount === null ? 0 : Number(r.amount);
      records.push({
        date: r.date,
        account_id: ctx.externalAccountId,
        account_name: null,
        campaign_id: "app",
        campaign_name: "App events",
        currency: null,
        timezone: tz,
        metrics: nullMetrics,
        raw: { date: r.date, event: r.event, count: n, amount: Math.round(amount * 100) / 100 },
        rawKey: `${r.date}\u001f${r.event}`,
        role: "table",
      });
      const d = byDay.get(r.date) ?? { leads: 0, paid: 0, revenue: 0, currency: null };
      if (SIGNUP_EVENTS.includes(r.event)) d.leads += n;
      if (extra.reconciled) {
        // payments view present: a conversion is a FIRST payment only (renewals are not new customers).
        if (r.event === RECONCILED_FIRST) d.paid += n;
        if (r.event === RECONCILED_FIRST) d.currency = d.currency ?? r.currency;
      } else if (PAID_EVENTS.includes(r.event)) {
        d.paid += r.event === "purchase" ? n : 0;
        d.revenue += r.event === "purchase" ? amount : 0;
        d.currency = d.currency ?? r.currency;
      }
      byDay.set(r.date, d);
    }
    for (const [date, d] of byDay) {
      records.push({
        date,
        account_id: ctx.externalAccountId,
        account_name: null,
        campaign_id: "app",
        campaign_name: "App events",
        currency: d.revenue ? (d.currency ?? "USD") : null,
        timezone: tz,
        // Sign-ups are leads; purchases are the app's own conversions. Revenue is not added
        // here (Stripe already reports the money; adding it twice would double it).
        metrics: { ...nullMetrics, leads: d.leads, conversions: d.paid, conversion_type: "csv_conversion" },
        raw: {},
        role: "dashboard",
      });
    }
    return { records, apiCalls: 1, complete: true, notes: extra.notes };
  }
}

// ---------------------------------------------------------------------------
// Reconciled views (optional). When the customer's marketing_intel has `payments`,
// `subscription_lifecycle` and `reconciliation_checks` (LICENA: supabase/sql/
// marketing-intel-reconciled.sql), the daily table also gets payment rows already
// tied to people (first vs renewal), early cancellations, and every failed self-check
// becomes a data-quality note. Live payments only, testers left out.
// ---------------------------------------------------------------------------

export const RECONCILED_FIRST = "payment_first";
export const RECONCILED_RENEWAL = "payment_renewal";
export const RECONCILED_CANCEL = "subscription_cancelled_reconciled";
export const RECONCILED_CANCEL_30D = "subscription_cancelled_within_30d";

type DailyRow = { date: string; event: string; n: string; amount: string | null; currency: string | null };

export async function readReconciled(c: pg.Client, from: string, to: string, tz: string): Promise<{ reconciled: boolean; rows: DailyRow[]; notes: string[] }> {
  const has = (
    await c.query<{ v: string }>(
      `select v from unnest(array['payments','subscription_lifecycle','reconciliation_checks']) v
        where to_regclass('${SCHEMA}.' || v) is not null`,
    )
  ).rows.map((r) => r.v);
  const rows: DailyRow[] = [];
  const notes: string[] = [];
  const reconciled = has.includes("payments");
  if (reconciled) {
    rows.push(
      ...(
        await c.query<DailyRow>(
          `select to_char(paid_at at time zone $3, 'YYYY-MM-DD') as date,
                  case when payment_kind = 'renewal' then '${RECONCILED_RENEWAL}' else '${RECONCILED_FIRST}' end as event,
                  count(*)::text as n, sum(amount)::text as amount, max(currency) as currency
             from ${SCHEMA}.payments
            where paid_at >= $1 and paid_at < $2 and livemode and not is_tester
            group by 1, 2`,
          [from, to, tz],
        )
      ).rows,
    );
  }
  if (has.includes("subscription_lifecycle")) {
    // Course swaps (a second course bought and the first cancelled within the hour) are not churn.
    rows.push(
      ...(
        await c.query<DailyRow>(
          `select to_char(cancelled_at at time zone $3, 'YYYY-MM-DD') as date, e.event, count(*)::text as n, null as amount, null as currency
             from ${SCHEMA}.subscription_lifecycle s
             cross join lateral (values ('${RECONCILED_CANCEL}', true), ('${RECONCILED_CANCEL_30D}', s.days_to_cancel <= 30)) e(event, keep)
            where s.cancelled_at >= $1 and s.cancelled_at < $2 and s.livemode and not s.is_tester
              and not s.likely_course_swap and e.keep
            group by 1, 2`,
          [from, to, tz],
        )
      ).rows,
    );
  }
  if (has.includes("reconciliation_checks")) {
    const failed = (await c.query<{ check_name: string; rule: string; expected: string; actual: string }>(
      `select check_name, rule, expected::text, actual::text from ${SCHEMA}.reconciliation_checks where status <> 'ok'`,
    )).rows;
    for (const f of failed) notes.push(`app database self-check failed: ${f.check_name} (${f.rule}): expected ${f.expected}, got ${f.actual}`);
  }
  return { reconciled, rows, notes };
}

// ---------------------------------------------------------------------------
// Funnel (computed live in the customer's database; nothing person-level is stored)
// ---------------------------------------------------------------------------

export interface FunnelPerson {
  key: string;
  channel: string;
  source: string | null;
  firstSeen: string;
  reached: (string | null)[];
  revenue: number;
  /** First page they opened (path only). */
  landing: string | null;
  /** Their last recorded action ("page /pricing" or an event name) and when. */
  lastAction: string | null;
  lastAt: string | null;
}

/** People who reached a step but not the next one: what they did last, where they had landed. */
export interface FunnelDropoff {
  from: string;
  to: string;
  reached: number;
  lost: number;
  lastActions: { label: string; count: number }[];
  landings: { label: string; count: number }[];
  /** Typical time between their first visit and their last action (minutes). */
  medianMinutes: number | null;
}

export interface FunnelResult {
  stages: string[];
  totals: number[];
  byChannel: { channel: string; counts: number[]; revenue: number }[];
  bySource: { source: string; channel: string; counts: number[]; revenue: number }[];
  people: FunnelPerson[];
  currency: string | null;
  medianDaysToLast: number | null;
  /** One entry per step transition (step i → i+1). */
  dropoffs: FunnelDropoff[];
  /** Index into dropoffs of the transition that loses the most people (null when nobody is lost). */
  biggestDrop: number | null;
  byLanding: { landing: string; counts: number[]; revenue: number }[];
}

/**
 * People whose first touch falls in [from, to] (company days), with the first time they
 * reached each stage. Devices are merged into people through marketing_intel.identities.
 */
export async function loadFunnel(
  secret: AppDbSecret,
  args: { from: string; to: string; timezone: string; stages: FunnelStage[]; excludeTesters: boolean; ownHost?: string | null },
  factory?: ClientFactory,
): Promise<FunnelResult> {
  // One pass over the visits, no joins between per-person results: Postgres cannot guess how many
  // people the period has, picked nested loops and compared every person with every visit
  // (20 s on 33,000 visits, over the reader's 20 s limit). First time each stage was reached:
  const stageHits = args.stages.map((_, i) => `'${i}', min(at) filter (where event = any($${i + 5}::text[]))`).join(", ");
  const from = zonedTimeToUtc(args.from, "00:00", args.timezone).toISOString();
  const to = zonedTimeToUtc(addDays(args.to, 1), "00:00", args.timezone).toISOString();
  const own = (args.ownHost ?? "").toLowerCase().replace(/^www\./, "");
  const rows = await withAppDb(
    secret,
    async (c) =>
      (
        await c.query<{
          who: string; first_at: Date; ref_host: string | null; src: string | null; hits: Record<string, string> | null; revenue: string | null; currency: string | null;
          landing: string | null; last_at: Date | null; last_event: string | null; last_path: string | null;
        }>(
          `with idmap as (select device_id, min(person_id::text) as person_id from ${SCHEMA}.identities group by device_id),
           touch as (
             select coalesce(e.person_id::text, i.person_id, 'd:' || e.device_id) as who, e.at, e.event, e.ref_host, e.src,
                    case when e.event = 'purchase' and coalesce(e.livemode, true) then e.amount end as amount, e.currency, null::text as path
               from ${SCHEMA}.events e left join idmap i on i.device_id = e.device_id
              where e.person_id is not null or e.device_id is not null
             union all
             select coalesce(p.person_id::text, i.person_id, 'd:' || p.device_id), p.at, '${PAGE_VIEW}', p.ref_host, null, null, null, p.path
               from ${SCHEMA}.page_views p left join idmap i on i.device_id = p.device_id
              where p.person_id is not null or p.device_id is not null
           ),
           testers as (select person_id::text as pid from ${SCHEMA}.people where $3 and is_tester),
           person as (
             select who, min(at) as first_at, max(at) as last_at,
                    jsonb_build_object(${stageHits}) as hits,
                    sum(amount) as revenue, max(currency) filter (where amount is not null) as currency,
                    array_agg(array[ref_host, src] order by at) filter (
                      where (ref_host is not null and ref_host not in ('direct', 'checkout.stripe.com', 'billing.stripe.com', $4)) or src is not null
                    ) as came,
                    array_agg(path order by at) filter (where event = '${PAGE_VIEW}' and path is not null) as pages,
                    array_agg(array[event, path] order by at desc) as recent
               from touch group by who
             having min(at) >= $1 and min(at) < $2 and who not in (select pid from testers)
           )
           select who, first_at, came[1][1] as ref_host, came[1][2] as src, hits, revenue::text as revenue, currency,
                  pages[1] as landing, last_at, recent[1][1] as last_event, recent[1][2] as last_path
             from person`,
          [from, to, args.excludeTesters, own || "-", ...args.stages.map((x) => x.events)],
        )
      ).rows,
    factory,
  );

  const n = args.stages.length;
  const totals = new Array<number>(n).fill(0);
  const channels = new Map<string, { counts: number[]; revenue: number }>();
  const sources = new Map<string, { channel: string; counts: number[]; revenue: number }>();
  const people: FunnelPerson[] = [];
  const land = new Map<string, { counts: number[]; revenue: number }>();
  const days: number[] = [];
  let currency: string | null = null;
  for (const r of rows) {
    const reached = Array.from({ length: n }, (_, i) => (r.hits?.[String(i)] ? new Date(r.hits[String(i)]!).toISOString() : null));
    // A stage counts only if every earlier stage was reached too (a funnel never grows).
    let ok = true;
    const passed = reached.map((d) => (ok = ok && d !== null));
    const host = r.ref_host && r.ref_host !== own ? r.ref_host : null;
    const channel = channelOf(host, r.src);
    const sourceKey = host ?? "(direct / unknown)";
    const revenue = Number(r.revenue) || 0;
    currency = currency ?? r.currency;
    const ch = channels.get(channel) ?? { counts: new Array<number>(n).fill(0), revenue: 0 };
    const so = sources.get(sourceKey) ?? { channel, counts: new Array<number>(n).fill(0), revenue: 0 };
    passed.forEach((p, i) => {
      if (p) {
        totals[i]!++;
        ch.counts[i]!++;
        so.counts[i]!++;
      }
    });
    ch.revenue += revenue;
    so.revenue += revenue;
    channels.set(channel, ch);
    sources.set(sourceKey, so);
    const last = reached[n - 1];
    if (passed[n - 1] && last) days.push((Date.parse(last) - new Date(r.first_at).getTime()) / 86_400_000);
    const landing = r.landing ? cleanPath(r.landing) : null;
    const lp = land.get(landing ?? "(unknown)") ?? { counts: new Array<number>(n).fill(0), revenue: 0 };
    passed.forEach((p, i) => p && lp.counts[i]!++);
    lp.revenue += revenue;
    land.set(landing ?? "(unknown)", lp);
    people.push({
      key: anonKey(r.who),
      channel,
      source: r.src ? `${sourceKey} · ${r.src}` : sourceKey,
      firstSeen: new Date(r.first_at).toISOString(),
      reached: reached.map((d, i) => (passed[i] ? d : null)),
      revenue,
      landing,
      lastAction: r.last_event ? (r.last_event === PAGE_VIEW ? `page ${r.last_path ? cleanPath(r.last_path) : "?"}` : r.last_event) : null,
      lastAt: r.last_at ? new Date(r.last_at).toISOString() : null,
    });
  }
  const dropoffs = dropoffsOf(people, args.stages.map((s) => s.label));
  const biggest = dropoffs.reduce<number | null>((best, d, i) => (d.lost > 0 && (best === null || d.lost > dropoffs[best]!.lost) ? i : best), null);
  days.sort((a, b) => a - b);
  const sortRows = <T extends { counts: number[]; revenue: number }>(a: T, b: T) =>
    b.revenue - a.revenue || b.counts[n - 1]! - a.counts[n - 1]! || b.counts[0]! - a.counts[0]!;
  return {
    stages: args.stages.map((s) => s.label),
    totals,
    byChannel: [...channels.entries()].map(([channel, v]) => ({ channel, ...v })).sort(sortRows),
    bySource: [...sources.entries()].map(([source, v]) => ({ source, ...v })).sort(sortRows).slice(0, 30),
    people: people
      .sort((a, b) => furthest(b) - furthest(a) || b.revenue - a.revenue || b.firstSeen.localeCompare(a.firstSeen))
      .slice(0, 200),
    currency,
    medianDaysToLast: days.length ? Math.round(days[Math.floor(days.length / 2)]! * 10) / 10 : null,
    dropoffs,
    biggestDrop: biggest,
    byLanding: [...land.entries()]
      .map(([landing, v]) => ({ landing, ...v }))
      .sort((a, b) => b.counts[0]! - a.counts[0]! || b.revenue - a.revenue)
      .slice(0, 25),
  };
}

export interface TimelineItem {
  at: string;
  /** "page" for a page view, otherwise the event name. */
  kind: string;
  path: string | null;
  refHost: string | null;
  src: string | null;
  amount: number | null;
  currency: string | null;
}

/**
 * Everything one person did, in order (at most 500 items), found by the anonymous label shown in
 * the Funnel — the label is recomputed in the customer's database, so no id leaves it.
 */
export async function loadPersonTimeline(secret: AppDbSecret, key: string, factory?: ClientFactory): Promise<TimelineItem[]> {
  if (!/^(user|visitor)-[0-9a-f]{8}$/.test(key)) return [];
  return withAppDb(
    secret,
    async (c) =>
      (
        await c.query<{ at: Date; event: string; path: string | null; ref_host: string | null; src: string | null; amount: string | null; currency: string | null }>(
          `with idmap as (select device_id, min(person_id::text) as person_id from ${SCHEMA}.identities group by device_id),
           touch as (
             select coalesce(e.person_id::text, i.person_id, 'd:' || e.device_id) as who, e.at, e.event, null::text as path, e.ref_host, e.src,
                    case when coalesce(e.livemode, true) then e.amount end as amount, e.currency
               from ${SCHEMA}.events e left join idmap i on i.device_id = e.device_id
              where e.person_id is not null or e.device_id is not null
             union all
             select coalesce(p.person_id::text, i.person_id, 'd:' || p.device_id), p.at, '${PAGE_VIEW}', p.path, p.ref_host, null, null, null
               from ${SCHEMA}.page_views p left join idmap i on i.device_id = p.device_id
              where p.person_id is not null or p.device_id is not null
           ),
           target as (
             select who from (select distinct who from touch) x
              where (case when who like 'd:%' then 'visitor-' else 'user-' end) || left(encode(sha256(convert_to(who, 'UTF8')), 'hex'), 8) = $1
              limit 1
           )
           select t.at, t.event, t.path, t.ref_host, t.src, t.amount::text as amount, t.currency
             from touch t join target using (who) order by t.at limit 500`,
          [key],
        )
      ).rows.map((r) => ({
        at: new Date(r.at).toISOString(),
        kind: r.event === PAGE_VIEW ? "page" : r.event,
        path: r.path ? cleanPath(r.path) : null,
        refHost: r.ref_host,
        src: r.src,
        amount: r.amount === null ? null : Number(r.amount),
        currency: r.currency,
      })),
    factory,
  );
}

/**
 * People who first came through one of our tagged links (src = "fb-1a2b3c4d"): how many signed up,
 * how many paid, and all the money they have paid since, renewals included. Each person belongs to
 * the first tag they came with, so nobody is counted for two files. Testers and test payments are out.
 */
export async function loadTaggedResults(
  secret: AppDbSecret,
  keys: string[],
  factory?: ClientFactory,
  /** Only what happened in these days (the person may have come earlier); stages: people per funnel stage. */
  opts: { days?: { from: string; to: string }; timezone?: string; stages?: FunnelStage[] } = {},
): Promise<{ currency: string | null; byTag: Record<string, { visits: null; leads: number; sales: number; revenue: number; steps?: number[] }> }> {
  const stages = opts.stages ?? [];
  const tz = opts.timezone ?? "UTC";
  const from = opts.days ? zonedTimeToUtc(opts.days.from, "00:00", tz).toISOString() : null;
  const to = opts.days ? zonedTimeToUtc(addDays(opts.days.to, 1), "00:00", tz).toISOString() : null;
  const rows = await withAppDb(
    secret,
    async (c) =>
      (
        await c.query<{ tag: string; leads: string; sales: string; revenue: string | null; currency: string | null; steps: string[] }>(
          `with idmap as (select device_id, min(person_id::text) as person_id from ${SCHEMA}.identities group by device_id),
           ev as (
             select coalesce(e.person_id::text, i.person_id, 'd:' || e.device_id) as who, e.at, e.event, e.src,
                    case when e.event = 'purchase' and coalesce(e.livemode, true) then e.amount end as amount, e.currency
               from ${SCHEMA}.events e left join idmap i on i.device_id = e.device_id
              where e.person_id is not null or e.device_id is not null
           ),
           tagged as (
             select who, min(at) as since, (array_agg(src order by at))[1] as tag
               from ev where src ~ '^[a-z]{2,4}-[0-9a-f]{8}$' and right(src, 8) = any($1::text[]) group by who
           )
           select t.tag, count(distinct ev.who) filter (where ev.event = any($2::text[])) as leads,
                  count(distinct ev.who) filter (where ev.amount > 0) as sales, sum(ev.amount)::text as revenue,
                  max(ev.currency) filter (where ev.amount > 0) as currency,
                  array[${stages.map((_, i) => `count(distinct ev.who) filter (where ev.event = any($${i + 5}::text[]))`).join(", ")}]::text[] as steps
             from tagged t join ev on ev.who = t.who and ev.at >= t.since and ($3::timestamptz is null or ev.at >= $3) and ($4::timestamptz is null or ev.at < $4)
            where t.who not in (select person_id::text from ${SCHEMA}.people where is_tester)
            group by t.tag`,
          [keys, SIGNUP_EVENTS, from, to, ...stages.map((s) => s.events)],
        )
      ).rows,
    factory,
  );
  return {
    currency: rows.find((r) => r.currency)?.currency?.toUpperCase() ?? null,
    byTag: Object.fromEntries(rows.map((r) => [r.tag, { visits: null, leads: Number(r.leads), sales: Number(r.sales), revenue: Number(r.revenue ?? 0), ...(stages.length ? { steps: r.steps.map(Number) } : {}) }])),
  };
}

/** Columns `payment_sources` must have to be used (LICENA's view: each payment with its buyer's first touch). */
const PAYMENT_SOURCES = ["paid_at", "payment_kind", "amount", "currency", "livemode", "is_tester", "src", "utm_medium", "utm_campaign", "utm_content", "clid_src", "ref_host"];

/**
 * Real payments of the period, added up by where the buyer first came from. No person leaves the
 * database. Uses the view payment_sources when the company has it (it also knows utm tags and ad click
 * ids), otherwise the purchases and first touches in events and page_views. Testers and test payments are out.
 */
export async function loadPaymentTouches(
  secret: AppDbSecret,
  args: { from: string; to: string; timezone: string; ownHost?: string | null },
  factory?: ClientFactory,
): Promise<PaymentTouch[]> {
  const from = zonedTimeToUtc(args.from, "00:00", args.timezone).toISOString();
  const to = zonedTimeToUtc(addDays(args.to, 1), "00:00", args.timezone).toISOString();
  const own = (args.ownHost ?? "").toLowerCase().replace(/^www\./, "") || "-";
  type Row = { src: string | null; medium: string | null; campaign: string | null; content: string | null; clid: string | null; ref: string | null; currency: string | null; buyers: string; payments: string; revenue: string };
  const rows = await withAppDb(
    secret,
    async (c) => {
      const cols = Number((await c.query<{ n: string }>(`select count(*) n from information_schema.columns where table_schema = $1 and table_name = 'payment_sources' and column_name = any($2::text[])`, [SCHEMA, PAYMENT_SOURCES])).rows[0]?.n ?? 0);
      if (cols === PAYMENT_SOURCES.length) {
        return (
          await c.query<Row>(
            `select src, utm_medium as medium, utm_campaign as campaign, utm_content as content, clid_src as clid, nullif(ref_host, $3) as ref, upper(currency) as currency,
                    count(*) filter (where payment_kind = 'first') as buyers, count(*) as payments, sum(amount)::text as revenue
               from ${SCHEMA}.payment_sources
              where paid_at >= $1 and paid_at < $2 and livemode and not is_tester and amount > 0
              group by 1, 2, 3, 4, 5, 6, 7`,
            [from, to, own],
          )
        ).rows;
      }
      return (
        await c.query<Row>(
          `with idmap as (select device_id, min(person_id::text) as person_id from ${SCHEMA}.identities group by device_id),
           touch as (
             select coalesce(e.person_id::text, i.person_id, 'd:' || e.device_id) as who, e.at, e.ref_host, e.src,
                    case when e.event = 'purchase' and coalesce(e.livemode, true) and e.amount > 0 then e.amount end as amount, e.currency
               from ${SCHEMA}.events e left join idmap i on i.device_id = e.device_id
              where e.person_id is not null or e.device_id is not null
             union all
             select coalesce(p.person_id::text, i.person_id, 'd:' || p.device_id), p.at, p.ref_host, null, null, null
               from ${SCHEMA}.page_views p left join idmap i on i.device_id = p.device_id
              where p.person_id is not null or p.device_id is not null
           ),
           person as (
             select who, min(at) filter (where amount is not null) as first_paid,
                    array_agg(array[ref_host, src] order by at) filter (
                      where (ref_host is not null and ref_host not in ('direct', 'checkout.stripe.com', 'billing.stripe.com', $3)) or src is not null
                    ) as came
               from touch group by who having bool_or(amount is not null)
           )
           select p.came[1][2] as src, null as medium, null as campaign, null as content, null as clid, nullif(p.came[1][1], $3) as ref, upper(t.currency) as currency,
                  count(*) filter (where t.at = p.first_paid) as buyers, count(*) as payments, sum(t.amount)::text as revenue
             from touch t join person p using (who)
            where t.amount is not null and t.at >= $1 and t.at < $2
              and t.who not in (select person_id::text from ${SCHEMA}.people where is_tester)
            group by 1, 6, 7`,
          [from, to, own],
        )
      ).rows;
    },
    factory,
  );
  return rows.map((r) => ({ ...r, buyers: Number(r.buyers), payments: Number(r.payments), revenue: Number(r.revenue) }));
}

/** Path without query or fragment (no personal data in links), max 120 characters. */
export function cleanPath(path: string): string {
  return (path.split(/[?#]/)[0] || "/").slice(0, 120);
}

function top(values: string[], limit = 10): { label: string; count: number }[] {
  const m = new Map<string, number>();
  for (const v of values) m.set(v, (m.get(v) ?? 0) + 1);
  return [...m.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)).slice(0, limit);
}

/** For each step i → i+1: who reached step i but not step i+1, and what they did last. */
export function dropoffsOf(people: FunnelPerson[], stages: string[]): FunnelDropoff[] {
  const out: FunnelDropoff[] = [];
  for (let i = 0; i + 1 < stages.length; i++) {
    const reached = people.filter((p) => p.reached[i]);
    const lost = reached.filter((p) => !p.reached[i + 1]);
    const minutes = lost
      .filter((p) => p.lastAt)
      .map((p) => (Date.parse(p.lastAt!) - Date.parse(p.firstSeen)) / 60_000)
      .sort((a, b) => a - b);
    out.push({
      from: stages[i]!,
      to: stages[i + 1]!,
      reached: reached.length,
      lost: lost.length,
      lastActions: top(lost.map((p) => p.lastAction ?? "(nothing recorded)")),
      landings: top(lost.map((p) => p.landing ?? "(unknown)"), 8),
      medianMinutes: minutes.length ? Math.round(minutes[Math.floor(minutes.length / 2)]!) : null,
    });
  }
  return out;
}

function furthest(p: FunnelPerson): number {
  let i = 0;
  while (i < p.reached.length && p.reached[i]) i++;
  return i;
}

/** A short, stable, non-reversible label instead of the app's user id or device id. */
function anonKey(who: string): string {
  return (who.startsWith("d:") ? "visitor-" : "user-") + createHash("sha256").update(who).digest("hex").slice(0, 8);
}

/** Event names to offer when choosing stages (cheap: one grouped query). */
export async function listAppEvents(secret: AppDbSecret, factory?: ClientFactory): Promise<string[]> {
  return (await checkAppDb(secret, factory)).events;
}
