"use client";

import { useMemo, useState } from "react";
import { dashboardAction } from "@/app/app/dashboard-actions";
import { type Block, type ChartKind, type Grain, MAX_OWN, MAX_SERIES, nextOwnKey, type OwnSeries, ownPointsText, parseOwnPoints, validFormula } from "@/lib/boards";
import { useT } from "./I18nProvider";

// Settings of the dashboard's universal block: the person picks any numbers the company has,
// adds their own numbers (typed or pasted from Excel / Google Sheets), writes formulas, and
// chooses how to show them. Checked here first so a typo never loses pasted data; the server
// checks everything again.

export interface MetricOption {
  id: string;
  /** Already translated. */
  label: string;
  source: string;
  /** What the number means, already translated. */
  help: string;
}

type Row = { expr: string; label: string; formula: boolean };
type OwnDraft = { key: string; name: string; unit: OwnSeries["unit"]; agg: OwnSeries["agg"]; currency: string; text: string };

const FORMULA = "__formula__";

export function UniversalBlockEditor({ block, options, companyId, period, open }: { block: Block; options: MetricOption[]; companyId: string; period: string; open: boolean }) {
  const t = useT();
  const known = useMemo(() => new Set(options.map((o) => o.id)), [options]);
  const [title, setTitle] = useState(block.title);
  const [own, setOwn] = useState<OwnDraft[]>(
    (block.own ?? []).map((o) => ({ key: o.key, name: o.name, unit: o.unit, agg: o.agg, currency: o.currency ?? "USD", text: ownPointsText(o.points) })),
  );
  const [rows, setRows] = useState<Row[]>(() => {
    const r = block.series.map((s) => ({ expr: s.expr, label: s.label ?? "", formula: !known.has(s.expr) && !/^my\.d\d+$/.test(s.expr) }));
    return r.length ? r : [{ expr: options[0]?.id ?? "", label: "", formula: false }];
  });
  const [kind, setKind] = useState<"numbers" | "journey" | "channels">(block.chart === "journey" || block.chart === "channels" ? block.chart : "numbers");
  const journey = kind !== "numbers";
  const [chart, setChart] = useState<ChartKind>(journey ? "line" : block.chart);
  const [grain, setGrain] = useState<Grain>(block.grain);
  const [compare, setCompare] = useState(block.compare);
  const [width, setWidth] = useState(block.width);
  const [error, setError] = useState<string | null>(null);

  const bySource = useMemo(() => {
    const m = new Map<string, MetricOption[]>();
    for (const o of options) m.set(o.source, [...(m.get(o.source) ?? []), o]);
    return [...m];
  }, [options]);

  const setRow = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const setOwnAt = (i: number, patch: Partial<OwnDraft>) => setOwn((os) => os.map((o, j) => (j === i ? { ...o, ...patch } : o)));

  const addOwn = () => {
    const key = nextOwnKey(own.map((o) => ({ key: o.key }) as OwnSeries));
    setOwn((os) => [...os, { key, name: "", unit: "count", agg: "sum", currency: "USD", text: "" }]);
    // Show the new data at once (replaces an untouched first row).
    setRows((rs) => {
      const blank = rs.length === 1 && !block.series.length && !rs[0]!.label;
      const row = { expr: `my.${key}`, label: "", formula: false };
      return blank ? [row] : rs.length < MAX_SERIES ? [...rs, row] : rs;
    });
  };
  const removeOwn = (i: number) => {
    const key = own[i]!.key;
    setOwn((os) => os.filter((_, j) => j !== i));
    setRows((rs) => rs.filter((r) => r.expr !== `my.${key}`));
  };

  const payload = () => ({
    title,
    series: journey ? [] : rows.filter((r) => r.expr.trim()).map((r) => ({ expr: r.expr.trim(), label: r.label })),
    own: journey ? [] : own.map((o) => ({ key: o.key, name: o.name, unit: o.unit, agg: o.agg, currency: o.currency, text: o.text })),
    chart: journey ? kind : chart,
    grain,
    compare,
    width,
  });

  const check = (): string | null => {
    if (journey) return null;
    for (const o of own) {
      if (!o.text.trim()) continue;
      const p = parseOwnPoints(o.text);
      if (!p.points.length) return t("\"{name}\": no numbers found. Put a date and a number on each line, e.g. 2026-12-01 15.", { name: o.name || t("My data") });
      // The first line may be a header row (e.g. "Date  Calls").
      const bad = p.skipped.filter((n) => n > 1);
      if (bad.length) return t("\"{name}\": lines {lines} are not \"date number\". Fix them or delete them.", { name: o.name || t("My data"), lines: bad.slice(0, 8).join(", ") });
    }
    for (const r of rows) if (r.expr.trim() && !validFormula(r.expr.trim())) return t("The formula is not valid. Use metric names from the list, numbers, + − × ÷ and brackets.");
    if (!rows.some((r) => r.expr.trim())) return t("Choose at least one number to show.");
    return null;
  };

  const ownName = (key: string) => own.find((o) => `my.${o.key}` === key)?.name || t("My data");
  const input = "mt-1 block w-full rounded-xl border border-gray-300 bg-white min-h-11 px-3 py-2 text-[15px]";
  const small = "inline-flex items-center justify-center min-h-11 rounded-xl bg-white px-4 py-2 text-[15px] text-gray-900 ring-1 ring-gray-300 hover:bg-gray-50 disabled:opacity-40";

  return (
    <details className="mt-3 border-t border-gray-200 pt-3 text-gray-900" open={open} data-testid="universal-editor">
      <summary className="cursor-pointer text-sm font-medium text-brand-700">{t("Set up: data and look")}</summary>
      <form
        action={dashboardAction}
        onSubmit={(e) => {
          const problem = check();
          setError(problem);
          if (problem) e.preventDefault();
        }}
        className="mt-3 space-y-4 text-sm"
      >
        <input type="hidden" name="company_id" value={companyId} />
        <input type="hidden" name="p" value={period} />
        <input type="hidden" name="op" value="save_block" />
        <input type="hidden" name="block_id" value={block.id} />
        <input type="hidden" name="block" value={JSON.stringify(payload())} />

        <label className="block text-xs text-gray-600">
          {t("Title")}
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} className={input} />
        </label>

        {/* What kind of block: numbers and charts, or the buyer journey */}
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t("What this block shows")}>
          {(
            [
              ["numbers", t("Numbers and charts")],
              ["channels", t("Purchases by channel")],
              ["journey", t("Buyer path: where they saw you → where they bought")],
            ] as ["numbers" | "journey" | "channels", string][]
          ).map(([k, label]) => (
            <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)} className={`rounded-lg px-2.5 py-1 text-xs ring-1 ${kind === k ? "bg-brand-600 text-white ring-brand-600" : "bg-white text-gray-800 ring-gray-300 hover:bg-gray-50"}`} data-testid={`kind-${k}`}>
              {label}
            </button>
          ))}
        </div>
        {kind === "channels" && (
          <p className="text-xs text-gray-600" data-testid="channels-hint">
            {t("For every channel: ad spend, buyers, what they paid and the profit. Sales come from your own payments when your database is connected, otherwise from Google Analytics.")}
          </p>
        )}
        {kind === "journey" && (
          <p className="text-xs text-gray-600" data-testid="journey-hint">
            {t("From Google Analytics: for every purchase or lead, the channel where the person first came to the site and the channel they came from when they bought. You choose purchases, revenue, leads or visits right in the block.")}
          </p>
        )}

        {!journey && (<>
        {/* 1. Own data */}
        <fieldset className="space-y-2 rounded-lg border border-gray-200 p-3">
          <legend className="px-1 text-xs font-semibold text-gray-700">{t("1. Your own numbers (optional)")}</legend>
          <p className="text-xs text-gray-500">{t("Numbers that are not in any connector: calls from Yelp, jobs done, a competitor's price, the weather… Paste two columns from Excel or Google Sheets: date and number. A month (2026-12) is fine too.")}</p>
          {own.map((o, i) => (
            <div key={o.key} className="space-y-2 rounded border border-gray-200 bg-gray-50 p-2" data-testid="own-data">
              <div className="flex flex-wrap items-end gap-2">
                <label className="block min-w-40 flex-1 text-xs text-gray-600">
                  {t("Name")}
                  <input value={o.name} onChange={(e) => setOwnAt(i, { name: e.target.value })} maxLength={60} placeholder={t("e.g. Calls from Yelp")} className={input} data-testid="own-name" />
                </label>
                <label className="block text-xs text-gray-600">
                  {t("What it is")}
                  <select value={o.unit} onChange={(e) => { const unit = e.target.value as OwnSeries["unit"]; setOwnAt(i, { unit, agg: unit === "count" || unit === "money" ? "sum" : "avg" }); }} className={input}>
                    <option value="count">{t("Count")}</option>
                    <option value="money">{t("Money")}</option>
                    <option value="percent">{t("Percent")}</option>
                    <option value="number">{t("Other number")}</option>
                  </select>
                </label>
                <label className="block text-xs text-gray-600">
                  {t("For a period, take")}
                  <select value={o.agg} onChange={(e) => setOwnAt(i, { agg: e.target.value as OwnSeries["agg"] })} className={input}>
                    <option value="sum">{t("the sum")}</option>
                    <option value="avg">{t("the average")}</option>
                    <option value="last">{t("the latest number")}</option>
                  </select>
                </label>
                {o.unit === "money" && (
                  <label className="block text-xs text-gray-600">
                    {t("Currency")}
                    <input value={o.currency} onChange={(e) => setOwnAt(i, { currency: e.target.value.toUpperCase() })} maxLength={3} className={`${input} w-16 uppercase`} />
                  </label>
                )}
                <button type="button" onClick={() => removeOwn(i)} className={`${small} text-red-700`}>{t("Remove")}</button>
              </div>
              <textarea
                value={o.text}
                onChange={(e) => setOwnAt(i, { text: e.target.value })}
                rows={5}
                placeholder={"2026-12-01\t15\n2026-12-02\t18\n2026-11\t420"}
                className={`${input} font-mono text-xs`}
                data-testid="own-text"
              />
              <p className="text-xs text-gray-500">
                {t("{n} numbers", { n: parseOwnPoints(o.text).points.length })} · {t("in formulas:")} <code className="rounded bg-white px-1">my.{o.key}</code>
              </p>
            </div>
          ))}
          <button type="button" onClick={addOwn} disabled={own.length >= MAX_OWN} className={small} data-testid="add-own">+ {t("Add your own numbers")}</button>
        </fieldset>

        {/* 2. What to show */}
        <fieldset className="space-y-2 rounded-lg border border-gray-200 p-3">
          <legend className="px-1 text-xs font-semibold text-gray-700">{t("2. What to show and compare (up to {n})", { n: MAX_SERIES })}</legend>
          {rows.map((r, i) => (
            <div key={i} className="flex flex-wrap items-end gap-2" data-testid="series-row">
              <label className="block min-w-48 flex-[2] text-xs text-gray-600">
                {t("Number")}
                <select
                  value={r.formula ? FORMULA : r.expr}
                  onChange={(e) => (e.target.value === FORMULA ? setRow(i, { formula: true, expr: r.formula ? r.expr : "" }) : setRow(i, { formula: false, expr: e.target.value }))}
                  className={input}
                  data-testid="series-select"
                >
                  {!r.formula && r.expr && !known.has(r.expr) && !own.some((o) => `my.${o.key}` === r.expr) && <option value={r.expr}>{r.expr}</option>}
                  {own.length > 0 && (
                    <optgroup label={t("My data")}>
                      {own.map((o) => <option key={o.key} value={`my.${o.key}`}>{o.name || t("My data")}</option>)}
                    </optgroup>
                  )}
                  {bySource.map(([source, ms]) => (
                    <optgroup key={source} label={source}>
                      {ms.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                    </optgroup>
                  ))}
                  <option value={FORMULA}>{t("Formula…")}</option>
                </select>
              </label>
              {r.formula && (
                <label className="block min-w-48 flex-[2] text-xs text-gray-600">
                  {t("Formula")}
                  <input value={r.expr} onChange={(e) => setRow(i, { expr: e.target.value })} maxLength={300} placeholder="x.revenue / my.d1" className={`${input} font-mono text-xs`} data-testid="series-formula" />
                </label>
              )}
              <label className="block min-w-32 flex-1 text-xs text-gray-600">
                {t("Own name (optional)")}
                <input value={r.label} onChange={(e) => setRow(i, { label: e.target.value })} maxLength={60} placeholder={/^my\.d\d+$/.test(r.expr) ? ownName(r.expr) : ""} className={input} />
              </label>
              <button type="button" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))} disabled={rows.length === 1} className={`${small} text-red-700`} aria-label={t("Remove")}>✕</button>
              {!r.formula && known.has(r.expr) && <p className="basis-full text-xs text-gray-500" data-testid="series-help">{options.find((o) => o.id === r.expr)?.help}</p>}
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => setRows((rs) => [...rs, { expr: options[0]?.id ?? "", label: "", formula: false }])} disabled={rows.length >= MAX_SERIES} className={small} data-testid="add-series">+ {t("Add a number")}</button>
            <span className="text-xs text-gray-500">{t("In a formula use names like x.revenue, x.ad_spend, ga4.sessions, my.d1 and + − × ÷ ( ).")}</span>
          </div>
          {rows.some((r) => !r.formula && r.expr) && (
            <p className="text-xs text-gray-500">
              {t("Names for formulas:")} {rows.filter((r) => !r.formula && r.expr).map((r) => <code key={r.expr} className="mr-1 rounded bg-gray-100 px-1">{r.expr}</code>)}
            </p>
          )}
        </fieldset>

        </>)}

        {/* 3. Look */}
        <fieldset className="space-y-2 rounded-lg border border-gray-200 p-3">
          <legend className="px-1 text-xs font-semibold text-gray-700">{t("3. How to show")}</legend>
          {!journey && <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t("Show as")}>
            {(
              [
                ["number", t("Number (total)")],
                ["line", t("Lines")],
                ["columns", t("Columns over time")],
                ["bar", t("Totals side by side")],
                ["share", t("Shares (%)")],
                ["table", t("Table")],
              ] as [ChartKind, string][]
            ).map(([k, label]) => (
              <button key={k} type="button" role="radio" aria-checked={chart === k} onClick={() => setChart(k)} className={`rounded-lg px-2.5 py-1 text-xs ring-1 ${chart === k ? "bg-brand-600 text-white ring-brand-600" : "bg-white text-gray-800 ring-gray-300 hover:bg-gray-50"}`} data-testid={`chart-${k}`}>
                {label}
              </button>
            ))}
          </div>}
          <div className="flex flex-wrap items-end gap-3">
            {!journey && (chart === "line" || chart === "columns" || chart === "table") && (
              <label className="block text-xs text-gray-600">
                {t("Per")}
                <select value={grain} onChange={(e) => setGrain(e.target.value as Grain)} className={input}>
                  <option value="day">{t("Day")}</option>
                  <option value="week">{t("Week")}</option>
                  <option value="month">{t("Month")}</option>
                </select>
              </label>
            )}
            <label className="block text-xs text-gray-600">
              {t("Width")}
              <select value={width} onChange={(e) => setWidth(e.target.value as Block["width"])} className={input}>
                <option value="quarter">{t("¼ width")}</option>
                <option value="third">{t("⅓ width")}</option>
                <option value="half">{t("½ width")}</option>
                <option value="two_thirds">{t("⅔ width")}</option>
                <option value="three_quarters">{t("¾ width")}</option>
                <option value="full">{t("Full width")}</option>
              </select>
            </label>
            {!journey && <label className="flex items-center gap-1.5 pb-1 text-xs text-gray-700">
              <input type="checkbox" checked={compare} onChange={(e) => setCompare(e.target.checked)} />
              {t("Compare with the previous period")}
            </label>}
          </div>
        </fieldset>

        {error && <p role="alert" className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">{error}</p>}
        <button className="inline-flex items-center justify-center rounded-xl bg-brand-600 px-4 py-2 text-[15px] font-semibold text-white hover:bg-brand-700 min-h-11" data-testid="save-universal">{t("Save")}</button>
      </form>
    </details>
  );
}
