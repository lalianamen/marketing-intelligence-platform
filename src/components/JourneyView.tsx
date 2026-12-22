"use client";

import { useMemo, useState } from "react";
import { useT } from "./I18nProvider";
import { enableJourneyDataAction } from "@/app/app/dashboard-actions";
import { fmtInt, fmtMoney } from "@/lib/format";
import { channelTotals, defaultMetric, JOURNEY_METRICS, summarize, type JourneyData, type JourneyMetric } from "@/lib/journey";

// "Where they saw you → where they bought": the channel that first brought each buyer and the
// channel they came from on the visit with the purchase. Two columns of bars (first channel,
// buying channel) and the pairs between them; a click on a channel filters the pairs.

const BAR_FIRST = "#2563eb";
const BAR_LAST = "#16a34a";

/** mode "channels": one table of purchases, revenue and visits per channel instead of the path view. */
export function JourneyView({ data, enable = null, mode = "path" }: { data: JourneyData; enable?: { companyId: string; period: string } | null; mode?: "path" | "channels" }) {
  const t = useT();
  const has = (m: JourneyMetric) => data.rows.some((r) => r.m[m] > 0);
  const available = JOURNEY_METRICS.filter((m) => has(m.id));
  const [metric, setMetric] = useState<JourneyMetric>(defaultMetric(data.rows));
  const [filter, setFilter] = useState<{ first?: string; last?: string }>({});
  const [showAll, setShowAll] = useState(false);
  const [side, setSide] = useState<"first" | "last">("last");
  const byChannel = useMemo(() => {
    const list = channelTotals(data.rows, side).map((c) => ({ ...c, spend: data.spend?.[c.channel] ?? 0 }));
    for (const [channel, spend] of Object.entries(data.spend ?? {})) {
      if (spend > 0 && !list.some((c) => c.channel === channel)) list.push({ channel, m: { purchases: 0, revenue: 0, actions: 0, visits: 0 }, spend });
    }
    return list;
  }, [data.rows, data.spend, side]);
  const all = useMemo(() => summarize(data.rows, metric), [data.rows, metric]);
  const view = useMemo(() => summarize(data.rows, metric, filter), [data.rows, metric, filter]);
  const def = JOURNEY_METRICS.find((m) => m.id === metric)!;
  const fmt = (v: number) => (def.money ? fmtMoney(v, data.currency) : fmtInt(v));
  const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);
  const ga4 = data.ga4;
  const offerSet = Boolean(ga4 && !ga4.setOn);
  const waiting = Boolean(ga4 && ga4.setOn && !ga4.hasData);
  const filtered = Boolean(filter.first || filter.last);

  const column = (title: string, hint: string, items: { channel: string; value: number }[], side: "first" | "last", color: string) => {
    const max = items[0]?.value ?? 0;
    return (
      <div className="min-w-0 flex-1">
        <h3 className="text-sm font-medium text-gray-800">{title}</h3>
        <p className="mb-2 text-xs text-gray-500">{hint}</p>
        <ul className="space-y-1.5">
          {items.slice(0, 10).map((it) => {
            const active = filter[side] === it.channel;
            return (
              <li key={it.channel}>
                <button
                  type="button"
                  onClick={() => setFilter((f) => ({ ...f, [side]: active ? undefined : it.channel }))}
                  className={`w-full rounded-md px-1.5 py-1 text-left hover:bg-gray-50 ${active ? "bg-brand-50 ring-1 ring-brand-300" : ""}`}
                  aria-pressed={active}
                  data-testid={`journey-${side}`}
                >
                  <div className="flex items-baseline justify-between gap-2 text-sm">
                    <span className="truncate text-gray-800">{t(it.channel)}</span>
                    <span className="shrink-0 tabular-nums text-gray-900">
                      {fmt(it.value)} <span className="text-xs text-gray-500">{pct(it.value, view.total)}%</span>
                    </span>
                  </div>
                  <div className="mt-1 h-1.5 w-full rounded bg-gray-100">
                    <div className="h-1.5 rounded" style={{ width: `${max > 0 ? Math.max(2, (it.value / max) * 100) : 0}%`, background: color }} />
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    );
  };

  const pairs = showAll ? view.pairs.slice(0, 60) : view.pairs.slice(0, 8);

  return (
    <div className="space-y-3" data-testid="journey">
      {offerSet && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 text-sm" data-testid="journey-enable-set">
          <p className="max-w-3xl text-gray-800">
            {t("Switch on buyer journey data from Google Analytics: for every visit, where the person first came from and where they came from this time, with leads and purchases. The last 90 days load right away.")}
          </p>
          {enable ? (
            <form action={enableJourneyDataAction}>
              <input type="hidden" name="company_id" value={enable.companyId} />
              <input type="hidden" name="connection_id" value={ga4!.connectionId} />
              <input type="hidden" name="p" value={enable.period} />
              <button className="rounded-xl bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 min-h-10" data-testid="journey-enable-button">{t("Switch on buyer journey data")}</button>
            </form>
          ) : (
            <p className="text-xs text-gray-600">{t("The agency can switch this on.")}</p>
          )}
        </div>
      )}
      {!ga4 && <p className="text-sm text-gray-600">{t("Connect Google Analytics (GA4) to see where buyers first saw you and where they bought.")}</p>}
      {waiting && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">{t("Buyer journey data is loading. The block fills in within a few minutes; refresh the page.")}</p>}

      {ga4?.hasData && mode === "channels" && (() => {
        const tot = byChannel.reduce((a, c) => ({ purchases: a.purchases + c.m.purchases, revenue: a.revenue + c.m.revenue, actions: a.actions + c.m.actions, visits: a.visits + c.m.visits, spend: a.spend + c.spend }), { purchases: 0, revenue: 0, actions: 0, visits: 0, spend: 0 });
        const main: JourneyMetric = tot.purchases > 0 ? "purchases" : tot.actions > 0 ? "actions" : "visits";
        const max = byChannel.reduce((a, c) => Math.max(a, c.m[main]), 0);
        const shown = byChannel.filter((c) => c.spend > 0 || c.m.purchases > 0 || c.m.revenue > 0 || c.m.actions > 0 || c.m.visits > 0);
        const money = (v: number) => fmtMoney(v, data.currency);
        const list = showAll ? shown : shown.slice(0, 12);
        return (
          <>
            <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label={t("Count by")}>
              {(
                [
                  ["last", t("Channel of the purchase")],
                  ["first", t("Where they first saw you")],
                ] as ["first" | "last", string][]
              ).map(([k, label]) => (
                <button key={k} type="button" role="radio" aria-checked={side === k} onClick={() => setSide(k)} className={`rounded-full px-3 py-1 text-sm ring-1 ${side === k ? "bg-gray-900 text-white ring-gray-900" : "bg-white text-gray-700 ring-gray-300 hover:bg-gray-50"}`} data-testid="channels-side">
                  {label}
                </button>
              ))}
            </div>
            <p className="text-sm text-gray-800" data-testid="channels-summary">
              {tot.purchases > 0
                ? t("{n} purchases for {money} in the period.", { n: fmtInt(tot.purchases), money: money(tot.revenue) })
                : t("No purchases recorded in GA4 in this period; showing leads and visits.")}
              {tot.spend > 0 && ` ${t("Spent on ads: {spend}.", { spend: money(tot.spend) })}`}
            </p>
            <table className="w-full text-sm" data-testid="channels-table">
              <thead>
                <tr className="text-left text-xs text-gray-500">
                  <th className="py-1 pr-2 font-medium">{t("Channel")}</th>
                  {tot.spend > 0 && <th className="py-1 pr-2 text-right font-medium">{t("Ad spend")}</th>}
                  {tot.purchases > 0 && <th className="py-1 pr-2 text-right font-medium">{t("Purchases")}</th>}
                  {tot.revenue > 0 && <th className="py-1 pr-2 text-right font-medium">{t("Revenue")}</th>}
                  {tot.actions > 0 && <th className="py-1 pr-2 text-right font-medium">{t("Leads and actions")}</th>}
                  <th className="py-1 pr-2 text-right font-medium">{t("Visits")}</th>
                  {tot.purchases > 0 && <th className="py-1 pr-2 text-right font-medium" title={t("Purchases per 100 visits")}>{t("Per 100 visits")}</th>}
                  {tot.spend > 0 && tot.purchases > 0 && <th className="py-1 pr-2 text-right font-medium">{t("Cost per purchase")}</th>}
                  {tot.spend > 0 && tot.revenue > 0 && <th className="py-1 text-right font-medium" title={t("Revenue ÷ ad spend")}>{t("Each $1 of ads returned")}</th>}
                </tr>
              </thead>
              <tbody>
                {list.map((c) => (
                  <tr key={c.channel} className="border-t border-gray-100">
                    <td className="py-1.5 pr-2">
                      <div className="text-gray-800">{t(c.channel)}</div>
                      <div className="mt-1 h-1.5 w-full max-w-xs rounded bg-gray-100">
                        <div className="h-1.5 rounded" style={{ width: `${max > 0 ? Math.max(c.m[main] > 0 ? 2 : 0, (c.m[main] / max) * 100) : 0}%`, background: side === "last" ? BAR_LAST : BAR_FIRST }} />
                      </div>
                    </td>
                    {tot.spend > 0 && <td className="py-1.5 pr-2 text-right tabular-nums">{c.spend > 0 ? money(c.spend) : "—"}</td>}
                    {tot.purchases > 0 && (
                      <td className="py-1.5 pr-2 text-right tabular-nums">
                        {fmtInt(c.m.purchases)} <span className="text-xs text-gray-500">{pct(c.m.purchases, tot.purchases)}%</span>
                      </td>
                    )}
                    {tot.revenue > 0 && <td className="py-1.5 pr-2 text-right tabular-nums">{fmtMoney(c.m.revenue, data.currency)}</td>}
                    {tot.actions > 0 && <td className="py-1.5 pr-2 text-right tabular-nums">{fmtInt(c.m.actions)}</td>}
                    <td className="py-1.5 pr-2 text-right tabular-nums">{fmtInt(c.m.visits)}</td>
                    {tot.purchases > 0 && <td className="py-1.5 pr-2 text-right tabular-nums">{c.m.visits > 0 ? ((c.m.purchases / c.m.visits) * 100).toFixed(1) : "—"}</td>}
                    {tot.spend > 0 && tot.purchases > 0 && <td className="py-1.5 pr-2 text-right tabular-nums">{c.spend > 0 && c.m.purchases > 0 ? money(c.spend / c.m.purchases) : "—"}</td>}
                    {tot.spend > 0 && tot.revenue > 0 && <td className="py-1.5 text-right tabular-nums">{c.spend > 0 ? money(c.m.revenue / c.spend) : "—"}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
            {shown.length > 12 && (
              <button type="button" onClick={() => setShowAll((x) => !x)} className="text-sm text-brand-700 hover:underline">
                {showAll ? t("Show fewer") : t("Show all {n} channels", { n: shown.length })}
              </button>
            )}
          </>
        );
      })()}

      {ga4?.hasData && mode === "path" && (
        <>
          <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label={t("Count")}>
            {(available.length ? available : JOURNEY_METRICS.slice(0, 1)).map((m) => (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={m.id === metric}
                onClick={() => setMetric(m.id)}
                className={`rounded-full px-3 py-1 text-sm ring-1 ${m.id === metric ? "bg-gray-900 text-white ring-gray-900" : "bg-white text-gray-700 ring-gray-300 hover:bg-gray-50"}`}
                data-testid="journey-metric"
              >
                {t(m.label)}
              </button>
            ))}
          </div>

          {all.total === 0 ? (
            <p className="text-sm text-gray-600">{t("Nothing for this number in the period.")}</p>
          ) : (
            <>
              <p className="text-sm text-gray-800" data-testid="journey-summary">
                {t("{what} for the period: {total}. {same}% through the same channel where they first saw you, {other}% first saw you on another channel.", {
                  total: fmt(all.total),
                  what: t(def.label),
                  same: pct(all.same, all.total),
                  other: 100 - pct(all.same, all.total),
                })}
              </p>
              <div className="flex flex-col gap-5 md:flex-row">
                {column(t("Where they first saw you"), t("The channel of the person's very first visit."), view.byFirst, "first", BAR_FIRST)}
                <div className="hidden items-center text-2xl text-gray-300 md:flex" aria-hidden>→</div>
                {column(t("Where they came from when they bought"), t("The channel of the visit with the purchase or lead."), view.byLast, "last", BAR_LAST)}
              </div>

              <div>
                <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-medium text-gray-800">{t("Paths")}{filtered ? ` · ${t("filtered")}` : ""}</h3>
                  {filtered && (
                    <button type="button" onClick={() => setFilter({})} className="text-sm text-brand-700 hover:underline">{t("Reset")}</button>
                  )}
                </div>
                <table className="w-full text-sm" data-testid="journey-pairs">
                  <thead>
                    <tr className="text-left text-xs text-gray-500">
                      <th className="py-1 pr-2 font-medium">{t("First saw you")}</th>
                      <th className="py-1 pr-2 font-medium">{t("Came to buy from")}</th>
                      <th className="py-1 text-right font-medium">{t(def.label)}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pairs.map((p) => (
                      <tr key={`${p.first}|${p.last}`} className="border-t border-gray-100">
                        <td className="py-1 pr-2" title={p.firstSrc}>{t(p.first)}</td>
                        <td className="py-1 pr-2" title={p.lastSrc}>
                          {p.first === p.last ? <span className="text-gray-500">{t("same channel")}</span> : t(p.last)}
                        </td>
                        <td className="py-1 text-right tabular-nums">
                          {fmt(p.value)} <span className="text-xs text-gray-500">{pct(p.value, view.total)}%</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {view.pairs.length > 8 && (
                  <button type="button" onClick={() => setShowAll((x) => !x)} className="mt-1 text-sm text-brand-700 hover:underline">
                    {showAll ? t("Show fewer") : t("Show all {n} paths", { n: view.pairs.length })}
                  </button>
                )}
              </div>
            </>
          )}
        </>
      )}

      <div className="space-y-1 text-xs text-gray-500">
        <p>{t("From Google Analytics. \"First saw you\" is the person's first visit to the site from this browser; seeing an ad without clicking is not counted. If someone first visited on a phone and bought on a computer, GA4 sees two people.")}</p>
        {mode === "channels" && <p>{t("Ad spend comes from the connected ad platforms; purchases and revenue from Google Analytics, so cost per purchase counts only purchases GA4 saw on the site.")}</p>}
        {data.truncated && <p>{t("Very many source combinations: the smallest ones are not shown. Choose a shorter period.")}</p>}
      </div>
    </div>
  );
}
