import { addDays, enumerateDates } from "./dates";

// Automatic data checks: pure rules (no I/O), shared by the server and tests.
// Principle: first the data is written correctly and verified, then analytics.
// No false alarms because of a provider's normal delay.

/**
 * Normal delay of each provider in days after "yesterday": days inside it are not yet
 * expected to have data (Bing 1–2, Search Console 2–3, GA4 1–2, Stripe 0–1; Clarity only
 * ever gives yesterday, but the daily load may not have run yet today).
 */
export const PROVIDER_DELAY_DAYS: Record<string, number> = {
  bing_webmaster: 2,
  google_search_console: 3,
  ga4: 2,
  stripe: 1,
  microsoft_clarity: 1,
};
export const DEFAULT_DELAY_DAYS = 3;
export function providerDelay(providerId: string): number {
  return PROVIDER_DELAY_DAYS[providerId] ?? DEFAULT_DELAY_DAYS;
}

/** Days with no data on purpose (no payments that day) are normal: freshness then follows completed loads, not rows. */
export const ROWS_MAY_BE_EMPTY = new Set(["stripe"]);

/** How far back lost days are looked for. Clarity cannot load past days, so only a short window matters. */
export function completenessLookback(providerId: string): number {
  return providerId === "microsoft_clarity" ? 7 : 90;
}

export type Totals = Partial<Record<CheckedMetric, number>>;
export type CheckedMetric = "sessions" | "conversions" | "attributed_revenue" | "billed_revenue" | "clicks" | "impressions" | "transactions";

/** Allowed difference: |a − b| ≤ max(abs, rel × max(|a|, |b|)). */
export interface Tolerance {
  rel: number;
  abs: number;
}

/** Comparing two independent requests to the source. */
export const SOURCE_TOLERANCE: Record<CheckedMetric, Tolerance> = {
  // GA4 estimates sessions with HyperLogLog++ (Google: "Session and User metrics are calculated
  // through an estimation"), so separate requests can differ slightly.
  sessions: { rel: 0.02, abs: 2 },
  // Event counts and revenue are added up, not estimated.
  conversions: { rel: 0.01, abs: 1 },
  attributed_revenue: { rel: 0.01, abs: 1 },
  billed_revenue: { rel: 0.001, abs: 0.02 },
  clicks: { rel: 0.01, abs: 1 },
  impressions: { rel: 0.01, abs: 1 },
  transactions: { rel: 0, abs: 0 },
};

/** Comparing what was fetched with what was written in the same load: must be equal (rounding only). */
export const WRITE_TOLERANCE: Tolerance = { rel: 1e-6, abs: 0.005 };

export const METRIC_LABEL: Record<CheckedMetric, string> = {
  sessions: "sessions",
  conversions: "key events",
  attributed_revenue: "revenue",
  billed_revenue: "revenue",
  clicks: "clicks",
  impressions: "impressions",
  transactions: "transactions",
};

export interface Mismatch {
  metric: CheckedMetric;
  stored: number;
  source: number;
  /** Relative difference in percent (rounded up, at least 1). */
  pct: number;
}

export function compareTotals(stored: Totals, source: Totals, tolerance: Tolerance | Record<CheckedMetric, Tolerance>): Mismatch[] {
  const out: Mismatch[] = [];
  for (const m of Object.keys(source) as CheckedMetric[]) {
    const b = source[m];
    if (b === undefined || b === null || !Number.isFinite(b)) continue;
    const a = stored[m] ?? 0;
    const t = "rel" in tolerance ? (tolerance as Tolerance) : (tolerance as Record<CheckedMetric, Tolerance>)[m];
    const diff = Math.abs(a - b);
    const base = Math.max(Math.abs(a), Math.abs(b));
    if (diff > Math.max(t.abs, t.rel * base)) {
      out.push({ metric: m, stored: a, source: b, pct: base === 0 ? 100 : Math.max(1, Math.round((diff / base) * 100)) });
    }
  }
  return out.sort((x, y) => y.pct - x.pct);
}

export function sumTotals(rows: Totals[]): Totals {
  const out: Totals = {};
  for (const r of rows) {
    for (const [k, v] of Object.entries(r) as [CheckedMetric, number | undefined][]) {
      if (v === undefined || v === null) continue;
      out[k] = (out[k] ?? 0) + Number(v);
    }
  }
  return out;
}

/** Only the metrics a provider fills (others are null/0 on both sides). */
export function pick(t: Totals, metrics: CheckedMetric[]): Totals {
  const out: Totals = {};
  for (const m of metrics) out[m] = t[m] ?? 0;
  return out;
}

/** Days in [from, to] that no successful load covered. */
export function uncoveredDays(windows: { from: string; to: string }[], from: string, to: string): string[] {
  if (from > to) return [];
  return enumerateDates(from, to).filter((d) => !windows.some((w) => w.from <= d && d <= w.to));
}

/** Last day that must already have data: yesterday minus the provider's normal delay. */
export function expectedUpTo(today: string, providerId: string): string {
  return addDays(today, -1 - providerDelay(providerId));
}

/** Contiguous ranges of sorted days, e.g. for reloading only what is missing. */
export function toRanges(days: string[], maxLen = 31): { from: string; to: string }[] {
  const sorted = [...new Set(days)].sort();
  const out: { from: string; to: string }[] = [];
  for (const d of sorted) {
    const last = out[out.length - 1];
    if (last && addDays(last.to, 1) === d && enumerateDates(last.from, d).length <= maxLen) last.to = d;
    else out.push({ from: d, to: d });
  }
  return out;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function shortDay(d: string): string {
  return `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;
}
export function dayRange(from: string, to: string): string {
  return from === to ? shortDay(from) : `${shortDay(from)} – ${shortDay(to)}`;
}

export function mismatchMessage(source: string, mismatches: Mismatch[], range: { from: string; to: string }): string {
  const top = mismatches[0]!;
  const what = [...new Set(mismatches.map((m) => METRIC_LABEL[m.metric]))].join(", ");
  return `Numbers don't match ${source} by ${top.pct}% (${what}, ${dayRange(range.from, range.to)})`;
}

export function missingDaysMessage(days: string[], canReload: boolean): string {
  const n = days.length;
  const r = toRanges(days, 10_000);
  const where = r.length === 1 ? dayRange(r[0]!.from, r[0]!.to) : `${dayRange(r[0]!.from, r[0]!.to)} and ${r.length - 1} more`;
  return `${n} day${n === 1 ? "" : "s"} missing (${where})${canReload ? "" : " — this source cannot send past days"}`;
}

export function staleMessage(lastDay: string | null, expected: string): string {
  return lastDay ? `Data stops at ${shortDay(lastDay)}; expected up to ${shortDay(expected)}` : `No data yet; expected up to ${shortDay(expected)}`;
}

export type ProblemCode = "auth_expired" | "load_failed" | "mismatch" | "missing_days" | "stale";

/** Which problem is shown first when there are several. */
export const PROBLEM_RANK: Record<ProblemCode, number> = { auth_expired: 0, load_failed: 1, mismatch: 2, missing_days: 3, stale: 4 };
