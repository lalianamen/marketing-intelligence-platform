import "server-only";
import type { Queryable } from "../db";
import { loadConfig } from "../config";
import { decryptSecret } from "../crypto";
import { requireCompanyAccess, requireTab } from "../auth/authz";
import { loadBoardData } from "../analytics/engine";
import { getDashboardData, resolveRange } from "../metrics/dashboard";
import { loadChecks } from "../checks/view";
import { decodeSecret, loadFunnel } from "../connectors/appDatabase";
import type { Warehouse, WarehouseProvider } from "../warehouse/types";
import { type Block, validFormula } from "../../lib/boards";

const MAX_SERIES = 12;
import { sanitizeStages } from "../../lib/funnel";

// The Assistant's data tools: the same for every AI provider. All read-only, all for ONE company
// the person can open (access is checked again on every call), all through the platform's own
// code paths (catalog, formulas, funnel), so the AI sees the same numbers as the pages.
// No free SQL: cheaper, safer, and BigQuery costs stay bounded.

export interface ToolContext {
  db: Queryable;
  getWarehouse: (p: WarehouseProvider) => Promise<Warehouse>;
  userId: string;
  company: { id: string; name: string; timezone: string; website: string | null };
}

export interface ToolDef {
  name: string;
  description: string;
  input_schema: { type: "object"; properties: Record<string, unknown>; required: string[]; additionalProperties: false };
  /** Short status shown while the tool runs. */
  status: string;
}

const DATE = { type: "string", description: "Day in the company's time zone, YYYY-MM-DD." };
const PERIOD = {
  from: { ...DATE, description: "First day (YYYY-MM-DD). Default: 28 days before `to`." },
  to: { ...DATE, description: "Last day (YYYY-MM-DD). Default: yesterday." },
};

export const TOOLS: ToolDef[] = [
  {
    name: "list_metrics",
    status: "Looking at the connected sources",
    description:
      "Lists every metric this company has (ids like 'ga4.sessions', 'gsc.clicks', 'stripe.revenue', plus ready-made formulas) with source, unit and meaning, and the connected data sources. Call this first to learn which metric ids exist.",
    input_schema: { type: "object", properties: {}, required: [], additionalProperties: false },
  },
  {
    name: "get_metrics",
    status: "Calculating numbers",
    description:
      "Numbers for up to 12 metrics or formulas for a period. Each item in `metrics` is a metric id from list_metrics or a formula over ids (e.g. 'stripe.revenue / ga4.sessions'). Rates are always computed from period sums. Returns the total, the previous period of the same length (when compare is true) and, unless grain is 'total', values per day/week/month (partial weeks/months are marked).",
    input_schema: {
      type: "object",
      properties: {
        metrics: { type: "array", items: { type: "string" }, description: "1 to 12 metric ids or formulas." },
        ...PERIOD,
        grain: { type: "string", enum: ["total", "day", "week", "month"], description: "'total' = only totals (default)." },
        compare: { type: "boolean", description: "Also return the previous period of the same length (default true)." },
      },
      required: ["metrics"],
      additionalProperties: false,
    },
  },
  {
    name: "get_campaigns",
    status: "Looking at campaigns and sources",
    description:
      "Totals per campaign / traffic source for a period (impressions, clicks, spend, sessions, conversions, leads, revenue), from ads, GA4 and uploaded files. Sorted by the largest numbers first.",
    input_schema: {
      type: "object",
      properties: { ...PERIOD, limit: { type: "integer", description: "How many rows (1-50, default 25)." } },
      required: [],
      additionalProperties: false,
    },
  },
  {
    name: "get_funnel",
    status: "Looking at the funnel",
    description:
      "The company's own funnel from its app database (only if connected): people grouped by where they first came from, how many reached each step, where most people stop, their last action before leaving, and first pages. People are anonymous; no names or emails.",
    input_schema: { type: "object", properties: { ...PERIOD }, required: [], additionalProperties: false },
  },
  {
    name: "get_data_status",
    status: "Checking data freshness",
    description:
      "Which data sources are connected, until which day data is loaded, and the latest automatic data check (e.g. 'numbers don't match GA4 by 3%' or 'sign-in expired'). Use it before drawing conclusions about recent days.",
    input_schema: { type: "object", properties: {}, required: [], additionalProperties: false },
  },
];

export class ToolInputError extends Error {}

const MAX_RESULT_CHARS = 80_000;

function period(input: Record<string, unknown>, tz: string): { from: string; to: string } {
  const s = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  return resolveRange({ from: s(input.from), to: s(input.to), days: 28 }, tz);
}

const round = (n: number | null) => (n === null || !Number.isFinite(n) ? n : Math.round(n * 100) / 100);

/** Runs one tool and returns JSON text for the AI. Errors the AI can fix come back as { error }. */
export async function runTool(ctx: ToolContext, name: string, rawInput: unknown): Promise<string> {
  const input = rawInput && typeof rawInput === "object" && !Array.isArray(rawInput) ? (rawInput as Record<string, unknown>) : {};
  let result: unknown;
  try {
    result = await dispatch(ctx, name, input);
  } catch (err) {
    if (err instanceof ToolInputError) result = { error: err.message };
    else throw err;
  }
  const text = JSON.stringify(result);
  return text.length > MAX_RESULT_CHARS ? JSON.stringify({ error: "Result too large. Ask for a shorter period, fewer metrics or a coarser grain." }) : text;
}

async function dispatch(ctx: ToolContext, name: string, input: Record<string, unknown>): Promise<unknown> {
  await requireCompanyAccess(ctx.db, ctx.userId, ctx.company.id, "read");
  await requireTab(ctx.db, ctx.userId, ctx.company.id, ["assistant"]);
  switch (name) {
    case "list_metrics":
      return listMetrics(ctx);
    case "get_metrics":
      return getMetrics(ctx, input);
    case "get_campaigns":
      return getCampaigns(ctx, input);
    case "get_funnel":
      return getFunnel(ctx, input);
    case "get_data_status":
      return getDataStatus(ctx);
    default:
      throw new ToolInputError(`Unknown tool ${name}`);
  }
}

async function listMetrics(ctx: ToolContext) {
  const range = period({}, ctx.company.timezone);
  const data = await loadBoardData(ctx.db, ctx.getWarehouse, ctx.userId, ctx.company.id, range, []);
  if (data.status !== "ready") return { status: data.status, note: "The company's data space is not ready yet." };
  const sources = [...new Set(data.catalog.map((m) => m.source))];
  return {
    sources,
    metrics: data.catalog.map((m) => ({ id: m.id, label: m.label, source: m.source, unit: m.unit, meaning: m.description, ...(m.expr ? { formula: m.expr } : {}) })),
  };
}

async function getMetrics(ctx: ToolContext, input: Record<string, unknown>) {
  const list = Array.isArray(input.metrics) ? input.metrics.filter((x): x is string => typeof x === "string").map((x) => x.trim()).filter(Boolean) : [];
  if (list.length === 0) throw new ToolInputError("Give 1 to 12 metric ids or formulas in `metrics`.");
  if (list.length > MAX_SERIES) throw new ToolInputError(`At most ${MAX_SERIES} metrics per call.`);
  for (const expr of list) {
    if (expr.length > 300 || !validFormula(expr)) throw new ToolInputError(`'${expr}' is not a metric id or a valid formula. Use ids from list_metrics.`);
  }
  const grainIn = typeof input.grain === "string" ? input.grain : "total";
  const grain = grainIn === "day" || grainIn === "week" || grainIn === "month" ? grainIn : "total";
  const compare = input.compare !== false;
  const range = period(input, ctx.company.timezone);
  const block: Block = {
    id: "assistant",
    type: "metric",
    title: "Assistant",
    series: list.map((expr) => ({ expr })),
    chart: grain === "total" ? "number" : "line",
    grain: grain === "total" ? "day" : grain,
    compare,
    width: "full",
  };
  const data = await loadBoardData(ctx.db, ctx.getWarehouse, ctx.userId, ctx.company.id, range, [block]);
  if (data.status !== "ready") return { status: data.status, note: "The company's data space is not ready yet." };
  const res = data.blocks[0]!;
  return {
    period: range,
    series: res.series.map((s) => ({
      metric: s.expr,
      label: s.label,
      unit: s.unit,
      currency: s.currency,
      total: round(s.total),
      ...(compare ? { previous_period_total: round(s.previousTotal) } : {}),
      ...(grain !== "total" ? { points: s.points.map((p) => ({ [grain]: p.bucket, value: round(p.value), ...(p.partial ? { partial: true } : {}) })) } : {}),
      ...(s.missing.length ? { not_available: s.missing } : {}),
      ...(s.notes.length ? { notes: s.notes } : {}),
    })),
  };
}

async function getCampaigns(ctx: ToolContext, input: Record<string, unknown>) {
  const range = period(input, ctx.company.timezone);
  const limit = Math.min(50, Math.max(1, Number.isInteger(input.limit) ? (input.limit as number) : 25));
  const data = await getDashboardData(ctx.db, ctx.getWarehouse, ctx.userId, ctx.company.id, range);
  if (data.status !== "ready") return { status: data.status, note: "The company's data space is not ready yet." };
  return {
    period: range,
    rows: data.campaigns.slice(0, limit).map((c) => ({
      source: c.source,
      account: c.account_name ?? c.account_id,
      campaign: c.campaign_name ?? c.campaign_id,
      currency: c.currency,
      impressions: c.impressions,
      clicks: c.clicks,
      spend: round(c.spend),
      sessions: c.sessions,
      conversions: c.conversions,
      ...(c.is_simulated ? { sample_data: true } : {}),
    })),
    total_rows: data.campaigns.length,
  };
}

async function getFunnel(ctx: ToolContext, input: Record<string, unknown>) {
  const cfg = loadConfig();
  const conn = (
    await ctx.db.query<{ id: string; ciphertext: string; settings: Record<string, unknown> | null }>(
      `select c.id, s.ciphertext, c.settings from public.company_connections c join public.connection_secrets s on s.connection_id = c.id
        where c.company_id = $1 and c.provider_id = 'app_database' and c.mode = 'live' and c.status in ('connected', 'error')
        order by c.created_at limit 1`,
      [ctx.company.id],
    )
  ).rows[0];
  if (!conn || !cfg.tokenEncryptionKey) return { connected: false, note: "The app database (Supabase) is not connected, so there is no funnel." };
  const range = period(input, ctx.company.timezone);
  const secret = decodeSecret(decryptSecret(conn.ciphertext, cfg.tokenEncryptionKey, conn.id));
  let ownHost: string | null = null;
  try {
    const w = ctx.company.website;
    ownHost = w ? new URL(/^https?:/.test(w) ? w : `https://${w}`).hostname : null;
  } catch {
    ownHost = null;
  }
  const f = await loadFunnel(secret, { from: range.from, to: range.to, timezone: ctx.company.timezone, stages: sanitizeStages(conn.settings?.funnel_stages), excludeTesters: true, ownHost });
  return {
    period: range,
    note: "People are counted by their first visit in the period. Testers excluded.",
    steps: f.stages,
    people_per_step: f.totals,
    currency: f.currency,
    by_channel: f.byChannel.slice(0, 15),
    by_source: f.bySource.slice(0, 15),
    by_first_page: f.byLanding.slice(0, 15),
    where_people_stop: f.dropoffs.map((d) => ({ ...d, lastActions: d.lastActions.slice(0, 8), landings: d.landings.slice(0, 8) })),
    biggest_drop: f.biggestDrop === null ? null : f.dropoffs[f.biggestDrop] ? `${f.dropoffs[f.biggestDrop]!.from} → ${f.dropoffs[f.biggestDrop]!.to}` : null,
    median_days_to_last_action: f.medianDaysToLast,
  };
}

async function getDataStatus(ctx: ToolContext) {
  const conns = (
    await ctx.db.query<{ id: string; name: string; mode: string; status: string; data_as_of: string | null; last_synced_at: Date | null }>(
      `select c.id, p.display_name as name, c.mode, c.status, to_char(c.data_as_of, 'YYYY-MM-DD') as data_as_of, c.last_synced_at
         from public.company_connections c join public.connector_providers p on p.id = c.provider_id
        where c.company_id = $1 and c.status <> 'disconnected' order by p.display_name`,
      [ctx.company.id],
    )
  ).rows;
  const checks = await loadChecks(ctx.db, ctx.company.id);
  return {
    sources: conns.map((c) => {
      const ch = checks.get(c.id);
      return {
        source: c.name,
        mode: c.mode === "simulated" ? "sample data (not real)" : c.mode,
        status: c.status,
        data_until: c.data_as_of,
        last_load: c.last_synced_at ? new Date(c.last_synced_at).toISOString() : null,
        ...(ch ? { data_check: ch.status === "ok" ? `verified ${ch.checked_at.slice(0, 10)}` : `problem: ${ch.problem_message ?? ch.problem_code}${ch.problem_from ? ` (${ch.problem_from} – ${ch.problem_to})` : ""}` } : {}),
      };
    }),
  };
}
