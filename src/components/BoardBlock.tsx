import type { BlockResult, SeriesResult } from "@/server/analytics/engine";
import type { MetricUnit } from "@/lib/metricCatalog";
import { fmtDelta, fmtInt, fmtMoney, fmtNumber } from "@/lib/format";
import { getT } from "@/server/i18n";
import type { TFunction } from "@/lib/i18n";

// One block of an analytics board, server-rendered. Charts follow the data-viz rules:
// one y-axis only (series in different units are drawn as small multiples), colours in a
// fixed order by series position, a legend for 2+ series, hover titles on every point,
// and the table view for exact numbers.

const COLORS = ["var(--series-1)", "var(--series-2)", "var(--series-3)", "var(--series-4)", "var(--series-5)", "var(--series-6)"];

export function fmtValue(v: number | null, unit: MetricUnit, currency: string | null): string {
  if (v === null || !Number.isFinite(v)) return "—";
  if (unit === "count") return fmtInt(v);
  if (unit === "money") return fmtMoney(v, currency);
  if (unit === "percent") return `${fmtNumber(v, 2)}%`;
  return fmtNumber(v, 2);
}

function change(cur: number | null, prev: number | null): number | null {
  if (cur === null || prev === null || prev === 0) return null;
  return ((cur - prev) / Math.abs(prev)) * 100;
}

function bucketLabel(b: string, grain: string): string {
  if (grain === "month") return b.slice(0, 7);
  return b.slice(5);
}

/** Costs (per click, per lead, per sale…) are better when they go down. */
export function lowerIsBetter(expr: string): boolean {
  return /(^|\.)(cost_per_[a-z_]+|cpc|cpa|cpl|cpm)$/.test(expr.trim());
}

/** "Label (Source)" in the interface language, part by part. */
function translateLabel(label: string, t: TFunction): string {
  const m = /^(.*) \(([^()]*)\)$/.exec(label);
  return m ? `${t(m[1]!)} (${t(m[2]!)})` : t(label);
}

function NumberView({ s, compare, t }: { s: SeriesResult; compare: boolean; t: TFunction }) {
  const raw = fmtDelta(change(s.total, s.previousTotal));
  const d = lowerIsBetter(s.expr) && (raw.tone === "up" || raw.tone === "down") ? { ...raw, tone: raw.tone === "up" ? ("down" as const) : ("up" as const) } : raw;
  return (
    <div>
      <p className="text-4xl font-bold tracking-tight text-gray-900" data-testid="block-number">{fmtValue(s.total, s.unit, s.currency)}</p>
      {compare && (
        <p className={`mt-1 text-sm ${d.tone === "up" ? "text-green-700" : d.tone === "down" ? "text-red-700" : "text-gray-500"}`}>
          {d.tone === "none" ? t("no comparison") : `${d.text} ${t("vs previous period")}`} {s.previousTotal !== null && <span className="text-gray-500">({fmtValue(s.previousTotal, s.unit, s.currency)})</span>}
        </p>
      )}
    </div>
  );
}

function Legend({ series }: { series: SeriesResult[] }) {
  if (series.length < 2) return null;
  return (
    <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-700">
      {series.map((s, i) => (
        <li key={i} className="flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: COLORS[i % COLORS.length] }} aria-hidden />
          {s.label}
        </li>
      ))}
    </ul>
  );
}

function Lines({ series, grain, offset = 0, wide = false, t }: { series: SeriesResult[]; grain: string; offset?: number; wide?: boolean; t: TFunction }) {
  const buckets = series[0]?.points.map((p) => p.bucket) ?? [];
  const vals = series.flatMap((s) => s.points.map((p) => p.value)).filter((v): v is number => v !== null);
  if (!vals.length) return <p className="text-sm text-gray-500">{t("No data in this period.")}</p>;
  // Full-width blocks get a wider canvas, so the chart keeps a sensible height.
  const W = wide ? 1280 : 640, H = 200, P = { l: 64, r: 12, t: 10, b: 26 };
  const max = Math.max(...vals, 0) || 1;
  const min = Math.min(...vals, 0);
  const span = max - min || 1;
  const x = (i: number) => P.l + (buckets.length === 1 ? (W - P.l - P.r) / 2 : (i * (W - P.l - P.r)) / (buckets.length - 1));
  const y = (v: number) => H - P.b - ((v - min) / span) * (H - P.t - P.b);
  const unit = series[0]!.unit;
  const cur = series[0]!.currency;
  const every = Math.max(1, Math.ceil(buckets.length / 6));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`${t("Line chart:")} ${series.map((s) => s.label).join(", ")}`}>
      {[min, min + span / 2, max].map((t) => (
        <g key={t}>
          <line x1={P.l} x2={W - P.r} y1={y(t)} y2={y(t)} style={{ stroke: "var(--color-gray-200)" }} />
          <text x={P.l - 6} y={y(t) + 4} textAnchor="end" fontSize="11" style={{ fill: "var(--color-gray-500)" }}>{fmtValue(t, unit, cur)}</text>
        </g>
      ))}
      {series.map((s, si) => {
        let d = "";
        s.points.forEach((p, i) => {
          if (p.value === null) return;
          d += `${d === "" || s.points[i - 1]?.value === null ? "M" : "L"}${x(i).toFixed(1)},${y(p.value).toFixed(1)} `;
        });
        const color = COLORS[(si + offset) % COLORS.length];
        return (
          <g key={si}>
            <path d={d} fill="none" style={{ stroke: color }} strokeWidth="2" />
            {s.points.map((p, i) =>
              p.value === null ? null : (
                <circle key={p.bucket} cx={x(i)} cy={y(p.value)} r={buckets.length <= 45 || p.partial ? 4 : 2} style={p.partial ? { fill: "var(--color-white)", stroke: color } : { fill: color, stroke: "var(--color-white)" }} strokeWidth="2">
                  <title>{`${s.label} · ${p.bucket}: ${fmtValue(p.value, s.unit, s.currency)}${p.partial ? ` ${t("(part of the week/month only)")}` : ""}`}</title>
                </circle>
              ),
            )}
          </g>
        );
      })}
      {buckets.map((b, i) => (i % every === 0 ? <text key={b} x={x(i)} y={H - 8} textAnchor="middle" fontSize="11" style={{ fill: "var(--color-gray-500)" }}>{bucketLabel(b, grain)}</text> : null))}
    </svg>
  );
}

function Bars({ series }: { series: SeriesResult[] }) {
  // One bar per series: the period totals side by side (e.g. Google vs Bing).
  const max = Math.max(...series.map((s) => Math.abs(s.total ?? 0))) || 1;
  return (
    <ul className="space-y-2">
      {series.map((s, i) => (
        <li key={i}>
          <div className="flex justify-between text-xs text-gray-700"><span>{s.label}</span><span className="font-medium">{fmtValue(s.total, s.unit, s.currency)}</span></div>
          <div className="mt-1 h-2.5 rounded bg-gray-100">
            <div className="h-2.5 rounded" style={{ width: `${(Math.abs(s.total ?? 0) / max) * 100}%`, background: COLORS[i % COLORS.length] }} title={`${s.label}: ${fmtValue(s.total, s.unit, s.currency)}`} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function Share({ series, offset = 0, t }: { series: SeriesResult[]; offset?: number; t: TFunction }) {
  // Each number's part of their sum: one long bar split by colour, then the list with percentages.
  const parts = series.map((s, i) => ({ s, i, v: Math.max(0, s.total ?? 0) }));
  const sum = parts.reduce((a, p) => a + p.v, 0);
  if (sum <= 0) return <p className="text-sm text-gray-500">{t("No data in this period.")}</p>;
  const pct = (v: number) => (v / sum) * 100;
  return (
    <div data-testid="share-chart">
      <div className="flex h-4 w-full overflow-hidden rounded" role="img" aria-label={`${t("Shares:")} ${parts.map((p) => `${p.s.label} ${fmtNumber(pct(p.v), 0)}%`).join(", ")}`}>
        {parts.map((p) =>
          p.v > 0 ? <div key={p.i} style={{ width: `${pct(p.v)}%`, background: COLORS[(p.i + offset) % COLORS.length] }} title={`${p.s.label}: ${fmtValue(p.s.total, p.s.unit, p.s.currency)} · ${fmtNumber(pct(p.v), 1)}%`} /> : null,
        )}
      </div>
      <ul className="mt-2 space-y-1 text-sm">
        {parts.map((p) => (
          <li key={p.i} className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-1.5 text-gray-700">
              <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: COLORS[(p.i + offset) % COLORS.length] }} aria-hidden />
              {p.s.label}
            </span>
            <span className="tabular-nums text-gray-900">
              <span className="font-medium">{fmtNumber(pct(p.v), 1)}%</span> <span className="text-xs text-gray-500">{fmtValue(p.s.total, p.s.unit, p.s.currency)}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function BucketBars({ s, grain, wide = false, t }: { s: SeriesResult; grain: string; wide?: boolean; t: TFunction }) {
  // A single series over time as columns.
  const vals = s.points.map((p) => p.value ?? 0);
  const max = Math.max(...vals.map(Math.abs)) || 1;
  const W = wide ? 1280 : 640, H = 200, P = { l: 64, r: 12, t: 10, b: 26 };
  const bw = (W - P.l - P.r) / Math.max(1, s.points.length);
  const every = Math.max(1, Math.ceil(s.points.length / 6));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`${t("Column chart:")} ${s.label}`}>
      <line x1={P.l} x2={W - P.r} y1={H - P.b} y2={H - P.b} style={{ stroke: "var(--color-gray-300)" }} />
      <text x={P.l - 6} y={P.t + 8} textAnchor="end" fontSize="11" style={{ fill: "var(--color-gray-500)" }}>{fmtValue(max, s.unit, s.currency)}</text>
      {s.points.map((p, i) => {
        const h = ((Math.abs(p.value ?? 0)) / max) * (H - P.t - P.b);
        return (
          <g key={p.bucket}>
            <rect x={P.l + i * bw + 1} y={H - P.b - h} width={Math.max(1, bw - 2)} height={h} rx="2" style={p.partial ? { fill: "var(--color-white)", stroke: "var(--series-1)" } : { fill: "var(--series-1)" }} strokeWidth="2">
              <title>{`${p.bucket}: ${fmtValue(p.value, s.unit, s.currency)}${p.partial ? ` ${t("(part of the week/month only)")}` : ""}`}</title>
            </rect>
            {i % every === 0 && <text x={P.l + i * bw + bw / 2} y={H - 8} textAnchor="middle" fontSize="11" style={{ fill: "var(--color-gray-500)" }}>{bucketLabel(p.bucket, grain)}</text>}
          </g>
        );
      })}
    </svg>
  );
}

function GroupedColumns({ series, grain, wide = false, offset = 0, t }: { series: SeriesResult[]; grain: string; wide?: boolean; offset?: number; t: TFunction }) {
  // Several series (same unit) over time: columns side by side per bucket (e.g. spent vs got back per week).
  const buckets = series[0]?.points.map((p) => p.bucket) ?? [];
  const vals = series.flatMap((s) => s.points.map((p) => Math.abs(p.value ?? 0)));
  if (!vals.some((v) => v > 0)) return <p className="text-sm text-gray-500">{t("No data in this period.")}</p>;
  const max = Math.max(...vals) || 1;
  const W = wide ? 1280 : 640, H = 200, P = { l: 64, r: 12, t: 10, b: 26 };
  const gw = (W - P.l - P.r) / Math.max(1, buckets.length);
  const bw = Math.max(1, (gw - 6) / series.length);
  const every = Math.max(1, Math.ceil(buckets.length / 6));
  const unit = series[0]!.unit;
  const cur = series[0]!.currency;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`${t("Column chart:")} ${series.map((s) => s.label).join(", ")}`}>
      <line x1={P.l} x2={W - P.r} y1={H - P.b} y2={H - P.b} style={{ stroke: "var(--color-gray-300)" }} />
      <text x={P.l - 6} y={P.t + 8} textAnchor="end" fontSize="11" style={{ fill: "var(--color-gray-500)" }}>{fmtValue(max, unit, cur)}</text>
      {buckets.map((b, i) => (
        <g key={b}>
          {series.map((s, si) => {
            const p = s.points[i];
            const h = (Math.abs(p?.value ?? 0) / max) * (H - P.t - P.b);
            const color = COLORS[(offset + si) % COLORS.length];
            return (
              <rect key={si} x={P.l + i * gw + 3 + si * bw} y={H - P.b - h} width={Math.max(1, bw - 2)} height={h} rx="2" style={p?.partial ? { fill: "var(--color-white)", stroke: color } : { fill: color }} strokeWidth="2">
                <title>{`${s.label} · ${b}: ${fmtValue(p?.value ?? null, s.unit, s.currency)}${p?.partial ? ` ${t("(part of the week/month only)")}` : ""}`}</title>
              </rect>
            );
          })}
          {i % every === 0 && <text x={P.l + i * gw + gw / 2} y={H - 8} textAnchor="middle" fontSize="11" style={{ fill: "var(--color-gray-500)" }}>{bucketLabel(b, grain)}</text>}
        </g>
      ))}
    </svg>
  );
}

function Table({ series, grain, t }: { series: SeriesResult[]; grain: string; t: TFunction }) {
  const buckets = series[0]?.points.map((p) => p.bucket) ?? [];
  return (
    <div className="max-h-80 overflow-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-gray-500">
            <th className="py-1 pr-3">{grain === "day" ? t("Day") : grain === "week" ? t("Week of") : t("Month")}</th>
            {series.map((s, i) => <th key={i} className="py-1 pr-3 text-right">{s.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {buckets.map((b, bi) => (
            <tr key={b} className="border-t border-gray-100">
              <td className="py-1 pr-3 text-gray-700">{grain === "month" ? b.slice(0, 7) : b}</td>
              {series.map((s, i) => <td key={i} className="py-1 pr-3 text-right tabular-nums">{fmtValue(s.points[bi]?.value ?? null, s.unit, s.currency)}</td>)}
            </tr>
          ))}
          <tr className="border-t border-gray-300 font-medium">
            <td className="py-1 pr-3">{t("Total")}</td>
            {series.map((s, i) => <td key={i} className="py-1 pr-3 text-right tabular-nums">{fmtValue(s.total, s.unit, s.currency)}</td>)}
          </tr>
        </tbody>
      </table>
    </div>
  );
}

/** Groups series by unit: one chart per unit, so there is never a second y-axis. */
function byUnit(series: SeriesResult[]): SeriesResult[][] {
  const groups = new Map<string, SeriesResult[]>();
  for (const s of series) {
    const k = `${s.unit}|${s.currency ?? ""}`;
    groups.set(k, [...(groups.get(k) ?? []), s]);
  }
  return [...groups.values()];
}

export async function BlockView({ r }: { r: BlockResult }) {
  const t = await getT();
  const b = r.block;
  // Metric names and notes in the interface language.
  const series = r.series.map((s) => ({ ...s, label: translateLabel(s.label, t), notes: s.notes.map((n) => t(n)) }));
  const ok = series.filter((s) => s.missing.length === 0);
  const notes = [...new Set(ok.flatMap((s) => s.notes))];
  const missing = [...new Set(series.flatMap((s) => s.missing))];
  return (
    <div data-testid="board-block" data-block-title={b.title}>
      {b.chart === "number" ? (
        <div className={ok.length > 1 ? "grid gap-3 sm:grid-cols-2" : ""}>
          {ok.map((s, i) => (
            <div key={i}>
              {ok.length > 1 && <p className="text-xs text-gray-500">{s.label}</p>}
              <NumberView s={s} compare={b.compare} t={t} />
            </div>
          ))}
        </div>
      ) : b.chart === "share" ? (
        byUnit(ok).map((g, gi) => <div key={gi} className={gi ? "mt-3" : ""}><Share series={g} offset={ok.indexOf(g[0]!)} t={t} /></div>)
      ) : b.chart === "table" ? (
        <Table series={ok} grain={b.grain} t={t} />
      ) : (b.chart === "bar" || b.chart === "columns") && ok.length === 1 ? (
        <BucketBars s={ok[0]!} grain={b.grain} wide={b.width === "full"} t={t} />
      ) : b.chart === "columns" ? (
        byUnit(ok).map((g, gi) => (
          <div key={gi} className={gi ? "mt-3" : ""}>
            <Legend series={g} />
            <GroupedColumns series={g} grain={b.grain} wide={b.width === "full"} offset={ok.indexOf(g[0]!)} t={t} />
          </div>
        ))
      ) : b.chart === "bar" ? (
        byUnit(ok).map((g, gi) => <div key={gi} className={gi ? "mt-3" : ""}><Bars series={g} /></div>)
      ) : (
        byUnit(ok).map((g, gi) => (
          <div key={gi} className={gi ? "mt-3" : ""}>
            <Legend series={g} />
            <Lines series={g} grain={b.grain} offset={ok.indexOf(g[0]!)} wide={b.width === "full"} t={t} />
          </div>
        ))
      )}
      {b.compare && b.chart !== "number" && ok.length > 0 && (
        <p className="mt-2 text-xs text-gray-500">
          {t("Total:")} {ok.map((s) => `${s.label} ${fmtValue(s.total, s.unit, s.currency)} (${t(fmtDelta(change(s.total, s.previousTotal)).text)})`).join(" · ")}
        </p>
      )}
      {(b.chart === "line" || b.chart === "columns" || b.chart === "table" || (b.chart === "bar" && ok.length === 1)) && ok.some((s) => s.points.some((p) => p.partial)) && (
        <p className="mt-1 text-xs text-gray-500">{b.grain === "week" ? t("Hollow points: the week is only partly inside the chosen period, so its value is lower.") : b.grain === "month" ? t("Hollow points: the month is only partly inside the chosen period, so its value is lower.") : t("Hollow points: the day is only partly inside the chosen period, so its value is lower.")}</p>
      )}
      {missing.length > 0 && <p className="mt-2 text-xs text-amber-800">{t("Not connected here:")} {missing.join(", ")}</p>}
      {notes.map((n) => <p key={n} className="mt-1 text-xs text-gray-500">{n}</p>)}
    </div>
  );
}
