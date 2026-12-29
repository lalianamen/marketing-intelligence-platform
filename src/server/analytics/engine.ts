import { requireCompanyAccess, requireTab } from "../auth/authz";
import type { Queryable } from "../db";
import { getResourceForCompany, toDatasetRef } from "../registry/registry";
import type { Warehouse, WarehouseProvider } from "../warehouse/types";
import { enumerateDates, previousPeriod } from "../../lib/dates";
import { type Expr, evalFormula, formulaRefs, parseFormula } from "../../lib/formula";
import { type Block, bucketOf, type Grain, type OwnSeries } from "../../lib/boards";
import { buildCatalog, eventKey, type MetricDef, type MetricUnit } from "../../lib/metricCatalog";
import type { MartRow, Origin } from "../../lib/model";

// Computes the blocks of a board for a period: every series is a formula over metric SUMS
// (per bucket for charts, per whole period for totals), so a ratio is never an average of
// daily ratios. Reads only the company's own dataset, after the access check.

export interface SeriesResult {
  label: string;
  expr: string;
  unit: MetricUnit;
  currency: string | null;
  total: number | null;
  previousTotal: number | null;
  /** partial: the week or month is not fully inside the period (fewer days, so a lower value). */
  points: { bucket: string; value: number | null; partial?: boolean }[];
  /** Metric ids in the formula that this company does not have. */
  missing: string[];
  notes: string[];
}

export interface BlockResult {
  block: Block;
  /** false: none of the block's metrics exist for this company (e.g. Stripe not connected). */
  available: boolean;
  series: SeriesResult[];
}

export interface BoardData {
  status: "ready" | "no_dataset" | "preparing" | "failed";
  catalog: MetricDef[];
  blocks: BlockResult[];
  range: { from: string; to: string };
}

type DayValues = Map<string, Map<string, number>>; // metric id → day → sum

interface Loaded {
  catalog: Map<string, MetricDef>;
  current: DayValues;
  previous: DayValues;
  /** Metric ids that have at least one row in the period (else the value is "no data", not 0). */
  present: Set<string>;
  presentPrev: Set<string>;
  currencies: Map<string, Set<string>>;
  sample: Set<string>;
}

const PROVIDER_ORIGIN: Record<string, Origin> = {
  csv: "csv",
  ga4: "ga4",
  google_ads: "google_ads",
  google_search_console: "google_search_console",
  microsoft_clarity: "microsoft_clarity",
  stripe: "stripe",
  bing_webmaster: "bing_webmaster",
  meta_ads: "meta_ads",
  app_database: "app_database",
  yelp_ads: "yelp_ads",
  google_business_profile: "google_business_profile",
  callrail: "callrail",
  shopify: "shopify",
  woocommerce: "woocommerce",
  amazon_seller: "amazon_seller",
  walmart_seller: "walmart_seller",
  mirakl: "mirakl",
  google_merchant_center: "google_merchant_center",
  ebay: "ebay",
  etsy: "etsy",
  facebook_page: "facebook_page",
  instagram: "instagram",
  x_twitter: "x_twitter",
  microsoft_ads: "microsoft_ads",
};

/** Adds the mart rows into per-metric day sums; real rows win over sample rows per origin. */
function fold(rows: MartRow[], catalog: MetricDef[], into: DayValues, present: Set<string>, currencies?: Map<string, Set<string>>, sample?: Set<string>): void {
  const realOrigins = new Set(rows.filter((r) => !r.is_simulated).map((r) => r.origin));
  for (const m of catalog) {
    if (!m.base) continue;
    const useSample = !realOrigins.has(m.base.origin);
    for (const r of rows) {
      if (r.origin !== m.base.origin || r.is_simulated !== useSample) continue;
      const v = r[m.base.field];
      if (v === null || v === undefined) continue;
      const day = into.get(m.id) ?? new Map<string, number>();
      day.set(r.metric_date, (day.get(r.metric_date) ?? 0) + Number(v));
      into.set(m.id, day);
      present.add(m.id);
      if (m.unit === "money" && r.currency && currencies) {
        const c = currencies.get(m.id) ?? new Set<string>();
        c.add(r.currency);
        currencies.set(m.id, c);
      }
      if (useSample && sample) sample.add(m.id);
    }
  }
}

/** Numbers that live only in the connector's own rows (followers, interactions): summed per day. */
async function rawFieldValues(wh: Warehouse, ref: ReturnType<typeof toDatasetRef>, runIds: string[], m: MetricDef, range: { from: string; to: string }, into: DayValues, present: Set<string>): Promise<void> {
  if (!m.raw || runIds.length === 0) return;
  const rows = await wh.rawDailySum(ref, { syncRunIds: runIds, source: m.raw.origin, field: m.raw.field, range });
  if (!rows.length) return;
  into.set(m.id, new Map(rows.map((r) => [r.date, r.value])));
  present.add(m.id);
}

async function appEventValues(wh: Warehouse, ref: ReturnType<typeof toDatasetRef>, runIds: string[], m: MetricDef, range: { from: string; to: string }, into: DayValues, present: Set<string>): Promise<void> {
  if (!m.appEvent || runIds.length === 0) return;
  const rows = await wh.rawDailySum(ref, { syncRunIds: runIds, source: "app_database", field: m.appEvent.value, range, where: { field: "event", eq: m.appEvent.event } });
  if (!rows.length) return;
  const day = new Map<string, number>();
  for (const r of rows) day.set(r.date, r.value);
  into.set(m.id, day);
  present.add(m.id);
}

export interface ManualMonth {
  month: string; // YYYY-MM-01
  leads: number | null;
  sales: number | null;
  revenue: number | null;
  currency: string | null;
}

/** Hand-entered monthly results of a company (newest first). Caller has checked access. */
export async function loadManualResults(db: Queryable, companyId: string): Promise<ManualMonth[]> {
  const r = await db.query<{ month: string; leads: number | null; sales: number | null; revenue: string | null; currency: string | null }>(
    `select to_char(month, 'YYYY-MM-DD') as month, leads, sales, revenue::text as revenue, currency
       from public.company_results where company_id = $1 order by month desc limit 120`,
    [companyId],
  );
  return r.rows.map((x) => ({ month: x.month, leads: x.leads, sales: x.sales, revenue: x.revenue === null ? null : Number(x.revenue), currency: x.currency }));
}

/**
 * Spreads each month's typed-in numbers evenly over its days, so any period (a whole month,
 * the last 28 days) gets its share. A month without a number adds nothing (not zero).
 */
export function foldManual(months: ManualMonth[], range: { from: string; to: string }, into: DayValues, present: Set<string>, currencies?: Map<string, Set<string>>): void {
  const fields = [["leads", "manual.leads"], ["sales", "manual.sales"], ["revenue", "manual.revenue"]] as const;
  for (const mo of months) {
    const start = mo.month;
    const d = new Date(`${start}T00:00:00Z`);
    const n = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    const end = `${start.slice(0, 8)}${String(n).padStart(2, "0")}`;
    if (end < range.from || start > range.to) continue;
    const days = enumerateDates(start > range.from ? start : range.from, end < range.to ? end : range.to);
    for (const [field, id] of fields) {
      const v = mo[field];
      if (v === null || v === undefined) continue;
      const map = into.get(id) ?? new Map<string, number>();
      for (const day of days) map.set(day, (map.get(day) ?? 0) + v / n);
      into.set(id, map);
      present.add(id);
      if (field === "revenue" && mo.currency && currencies) {
        const c = currencies.get(id) ?? new Set<string>();
        c.add(mo.currency);
        currencies.set(id, c);
      }
    }
  }
}

/** Value of a formula over the given days (sum of each metric over those days, then the formula). */
function evaluate(expr: Expr, days: string[], values: DayValues, present: Set<string>, catalog: Map<string, MetricDef>, depth = 0): number | null {
  return evalFormula(expr, (id) => {
    const m = catalog.get(id);
    if (!m) return null;
    if (m.expr) return depth > 5 ? null : evaluate(parseFormula(m.expr), days, values, present, catalog, depth + 1);
    if (m.sumOf) {
      if (depth > 5) return null;
      let total: number | null = null;
      for (const p of m.sumOf) {
        const v = evaluate(parseFormula(p), days, values, present, catalog, depth + 1);
        if (v !== null) total = (total ?? 0) + v;
      }
      return total;
    }
    if (!present.has(id)) return null;
    const d = values.get(id);
    if (m.agg === "avg") {
      let s = 0, n = 0;
      for (const day of days) {
        const v = d?.get(day);
        if (v !== undefined) (s += v), n++;
      }
      return n ? s / n : null;
    }
    if (m.agg === "last") {
      for (let i = days.length - 1; i >= 0; i--) {
        const v = d?.get(days[i]!);
        if (v !== undefined) return v;
      }
      return null;
    }
    let s = 0;
    for (const day of days) s += d?.get(day) ?? 0;
    return s;
  });
}

function unitOf(expr: Expr, catalog: Map<string, MetricDef>): MetricUnit {
  if (expr.t === "ref") return catalog.get(expr.id)?.unit ?? "number";
  return "number";
}

function expandRefs(expr: Expr, catalog: Map<string, MetricDef>, depth = 0): Set<string> {
  const out = new Set<string>();
  for (const r of formulaRefs(expr)) {
    out.add(r);
    const m = catalog.get(r);
    if (m?.expr && depth < 5) for (const x of expandRefs(parseFormula(m.expr), catalog, depth + 1)) out.add(x);
    if (m?.sumOf && depth < 5) for (const p of m.sumOf) for (const x of expandRefs(parseFormula(p), catalog, depth + 1)) out.add(x);
  }
  return out;
}

/** Days in a whole week (7) or month (28–31) starting at the bucket. */
function bucketDays(bucket: string, grain: Grain): number {
  if (grain === "week") return 7;
  if (grain === "month") {
    const d = new Date(`${bucket}T00:00:00Z`);
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  }
  return 1;
}

/**
 * A universal block's own numbers as day values. Summed numbers: a month value is spread evenly
 * over its days. Averaged / latest numbers: a month value stands for each of its days.
 */
export function foldOwn(own: OwnSeries, range: { from: string; to: string }, into: DayValues, present: Set<string>, id: string): void {
  const map = new Map<string, number>();
  const typedDays = new Set(own.points.map(([x]) => x).filter((x) => x.length === 10));
  for (const [date, v] of own.points) {
    if (date.length === 10) {
      if (date >= range.from && date <= range.to) map.set(date, (map.get(date) ?? 0) + v);
      continue;
    }
    const start = `${date}-01`;
    const d = new Date(`${start}T00:00:00Z`);
    const n = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    const end = `${date}-${String(n).padStart(2, "0")}`;
    if (end < range.from || start > range.to) continue;
    for (const day of enumerateDates(start > range.from ? start : range.from, end < range.to ? end : range.to)) {
      // A day typed in by itself wins over its month's share.
      if (typedDays.has(day)) continue;
      map.set(day, (map.get(day) ?? 0) + (own.agg === "sum" ? v / n : v));
    }
  }
  if (map.size) {
    into.set(id, map);
    present.add(id);
  }
}

/** The loaded data plus the block's own numbers (my.<key>), without changing the shared data. */
function withOwn(block: Block, loaded: Loaded, range: { from: string; to: string }): Loaded {
  if (!block.own?.length) return loaded;
  const prev = previousPeriod(range.from, range.to);
  const next: Loaded = {
    catalog: new Map(loaded.catalog),
    current: new Map(loaded.current),
    previous: new Map(loaded.previous),
    present: new Set(loaded.present),
    presentPrev: new Set(loaded.presentPrev),
    currencies: new Map(loaded.currencies),
    sample: loaded.sample,
  };
  for (const o of block.own) {
    const id = `my.${o.key}`;
    next.catalog.set(id, { id, label: o.name, source: "My data", unit: o.unit, description: "Typed in by hand in this block.", ...(o.agg === "sum" ? {} : { agg: o.agg }) });
    next.current.delete(id);
    next.previous.delete(id);
    foldOwn(o, range, next.current, next.present, id);
    foldOwn(o, prev, next.previous, next.presentPrev, id);
    if (o.currency) next.currencies.set(id, new Set([o.currency]));
  }
  return next;
}

export function computeBlock(block: Block, base: Loaded, range: { from: string; to: string }): BlockResult {
  const loaded = withOwn(block, base, range);
  const days = enumerateDates(range.from, range.to);
  const prevRange = previousPeriod(range.from, range.to);
  const prevDays = enumerateDates(prevRange.from, prevRange.to);
  const buckets = new Map<string, string[]>();
  for (const d of days) {
    const b = bucketOf(d, block.grain as Grain);
    buckets.set(b, [...(buckets.get(b) ?? []), d]);
  }
  const series: SeriesResult[] = [];
  for (const s of block.series) {
    let expr: Expr;
    try {
      expr = parseFormula(s.expr);
    } catch {
      continue;
    }
    const refs = expandRefs(expr, loaded.catalog);
    const missing = [...formulaRefs(expr)].filter((r) => !loaded.catalog.has(r));
    const def = expr.t === "ref" ? loaded.catalog.get(expr.id) : undefined;
    const unit = unitOf(expr, loaded.catalog);
    const notes: string[] = [];
    const currencies = new Set<string>();
    for (const r of refs) for (const c of loaded.currencies.get(r) ?? []) currencies.add(c);
    if (currencies.size > 1) notes.push(`Mixed currencies (${[...currencies].join(", ")}): amounts are added as they are.`);
    if ([...refs].some((r) => loaded.sample.has(r))) notes.push("Sample data.");
    // Search Console, Bing, Facebook Pages and Instagram count days in Pacific Time; other sources in the company's time zone.
    const pacific = (r: string) => /^(gsc|bing|fb|ig)\./.test(r);
    const bases = [...refs].filter((r) => loaded.catalog.get(r)?.base || loaded.catalog.get(r)?.raw);
    if (bases.some(pacific) && bases.some((r) => !pacific(r))) {
      notes.push("Search Console, Bing, Facebook Page and Instagram count days in Pacific Time; the other sources use the company's time zone.");
    }
    series.push({
      label: s.label || (def ? `${def.label} (${def.source})` : s.expr),
      expr: s.expr,
      unit,
      currency: currencies.size === 1 ? [...currencies][0]! : null,
      total: missing.length ? null : evaluate(expr, days, loaded.current, loaded.present, loaded.catalog),
      previousTotal: missing.length || !block.compare ? null : evaluate(expr, prevDays, loaded.previous, loaded.presentPrev, loaded.catalog),
      points: missing.length
        ? []
        : [...buckets].map(([bucket, ds]) => {
            const value = evaluate(expr, ds, loaded.current, loaded.present, loaded.catalog);
            const full = block.grain === "day" || ds.length === bucketDays(bucket, block.grain as Grain);
            return full ? { bucket, value } : { bucket, value, partial: true };
          }),
      missing,
      notes,
    });
  }
  const ok = (s: SeriesResult) => s.missing.length === 0;
  const available =
    block.type === "overview" || block.type === "note" || block.type === "sources" || block.type === "map" || block.type === "reach" || block.type === "zones" || block.chart === "journey" || block.chart === "channels"
      ? true
      : block.type === "hero"
        ? series.length >= 2 && ok(series[0]!) && ok(series[1]!)
        : series.some(ok);
  return { block, available, series };
}

/** Event names (and whether they carry money) the app connector has loaded, for the catalog. */
async function appEvents(wh: Warehouse, ref: ReturnType<typeof toDatasetRef>, runIds: string[]): Promise<{ event: string; hasAmount: boolean }[]> {
  if (runIds.length === 0) return [];
  const names = await wh.rawValues(ref, { syncRunIds: runIds, source: "app_database", path: ["event"], limit: 200 });
  return names.map((event) => ({ event, hasAmount: /purchase|subscription|payment|refund|invoice|order/i.test(event) }));
}

export async function loadBoardData(
  db: Queryable,
  getWarehouse: (p: WarehouseProvider) => Promise<Warehouse>,
  userId: string,
  companyId: string,
  range: { from: string; to: string },
  blocks: Block[],
): Promise<BoardData> {
  await requireCompanyAccess(db, userId, companyId, "read");
  await requireTab(db, userId, companyId, ["dashboard", "analytics"]);
  const resource = await getResourceForCompany(db, companyId);
  if (!resource) return { status: "no_dataset", catalog: [], blocks: [], range };
  if (resource.status !== "ready") return { status: resource.status as BoardData["status"], catalog: [], blocks: [], range };
  const wh = await getWarehouse(resource.provider);
  const ref = toDatasetRef(resource);

  const conns = (
    await db.query<{ id: string; provider_id: string }>(
      `select id, provider_id from public.company_connections where company_id = $1 and status <> 'disconnected'`,
      [companyId],
    )
  ).rows;
  const appConn = conns.find((c) => c.provider_id === "app_database");
  const appRunIds = appConn ? (await db.query<{ id: string }>(`select id from public.sync_runs where connection_id = $1`, [appConn.id])).rows.map((r) => r.id) : [];
  const prev = previousPeriod(range.from, range.to);
  const [cur, old, events, manual] = await Promise.all([wh.queryDaily(ref, range), wh.queryDaily(ref, prev), appEvents(wh, ref, appRunIds), loadManualResults(db, companyId)]);
  const origins = [...new Set([...conns.map((c) => PROVIDER_ORIGIN[c.provider_id]).filter((o): o is Origin => Boolean(o)), ...cur.rows.map((r) => r.origin)])];
  const catalogList = buildCatalog(origins, events, { manual: manual.length > 0 });
  const catalog = new Map(catalogList.map((m) => [m.id, m]));

  const loaded: Loaded = { catalog, current: new Map(), previous: new Map(), present: new Set(), presentPrev: new Set(), currencies: new Map(), sample: new Set() };
  fold(cur.rows, catalogList, loaded.current, loaded.present, loaded.currencies, loaded.sample);
  fold(old.rows, catalogList, loaded.previous, loaded.presentPrev);
  foldManual(manual, range, loaded.current, loaded.present, loaded.currencies);
  foldManual(manual, prev, loaded.previous, loaded.presentPrev);

  // App event metrics used by any block (only those are read).
  const used = new Set<string>();
  for (const b of blocks) for (const s of b.series) {
    try {
      for (const r of expandRefs(parseFormula(s.expr), catalog)) used.add(r);
    } catch {
      /* invalid formulas are skipped */
    }
  }
  const eventMetrics = catalogList.filter((m) => m.appEvent && used.has(m.id));
  const rawMetrics = catalogList.filter((m) => m.raw && used.has(m.id));
  const rawConns = conns.filter((c) => rawMetrics.some((m) => m.raw!.origin === PROVIDER_ORIGIN[c.provider_id]));
  const rawRuns = rawConns.length
    ? (await db.query<{ id: string; connection_id: string }>(`select id, connection_id from public.sync_runs where connection_id = any($1::uuid[])`, [rawConns.map((c) => c.id)])).rows
    : [];
  const runsOf = (origin: Origin) => {
    const ids = new Set(rawConns.filter((c) => PROVIDER_ORIGIN[c.provider_id] === origin).map((c) => c.id));
    return rawRuns.filter((r) => ids.has(r.connection_id)).map((r) => r.id);
  };
  await Promise.all([
    ...eventMetrics.flatMap((m) => [
      appEventValues(wh, ref, appRunIds, m, range, loaded.current, loaded.present),
      appEventValues(wh, ref, appRunIds, m, prev, loaded.previous, loaded.presentPrev),
    ]),
    ...rawMetrics.flatMap((m) => [
      rawFieldValues(wh, ref, runsOf(m.raw!.origin), m, range, loaded.current, loaded.present),
      rawFieldValues(wh, ref, runsOf(m.raw!.origin), m, prev, loaded.previous, loaded.presentPrev),
    ]),
  ]);
  return { status: "ready", catalog: catalogList, blocks: blocks.map((b) => computeBlock(b, loaded, range)), range };
}

export { eventKey };
