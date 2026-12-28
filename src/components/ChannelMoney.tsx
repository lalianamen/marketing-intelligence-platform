"use client";

import { type ReactNode, useMemo, useState } from "react";
import { useT } from "./I18nProvider";
import { ScrollX } from "./ScrollX";
import { type MoneyRow, moneyTable, type SalesView } from "@/lib/channelMoney";
import { fmtInt, fmtMoney } from "@/lib/format";
import type { JourneyData } from "@/lib/journey";

// "Which ads sell": spent → bought → paid → left after the ads, per channel. Ads on top, free
// channels below, then every single ad. Sales come from the company's own payments when they are
// connected; the person can switch to what Google Analytics saw.

const MAX_FREE = 8;

export function ChannelMoney({ data }: { data: JourneyData }) {
  const t = useT();
  const hasPayments = data.payments?.status === "ready";
  const hasGa4 = Boolean(data.ga4?.hasData);
  const [view, setView] = useState<SalesView>(hasPayments ? "payments" : "last");
  const [showAll, setShowAll] = useState(false);
  const m = useMemo(() => moneyTable(data, view), [data, view]);
  if (!hasPayments && !hasGa4) return data.payments ? <p className="text-sm text-amber-900">{t("Your payments did not answer just now. Refresh the page in a few minutes.")}</p> : null;

  const money = (v: number) => fmtMoney(v, m.currency);
  const cost = (v: number) => fmtMoney(v, data.spendCurrency ?? (data.spendMixed ? null : m.currency));
  const signed = (v: number | null) => (v === null ? "—" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${money(Math.abs(v))}`);
  const tone = (v: number | null) => (v === null || v === 0 ? "text-gray-900" : v > 0 ? "text-green-700" : "text-red-700");
  const showActions = view !== "payments" && m.total.actions > 0;
  const views: [SalesView, string][] = [
    ...(hasPayments ? [["payments", t("Real payments")] as [SalesView, string]] : []),
    ...(hasGa4 ? ([["last", t("Channel of the purchase")], ["first", t("Where they first saw you")]] as [SalesView, string][]) : []),
  ];

  const line = (r: MoneyRow) => (
    <tr key={r.channel} className="border-t border-gray-100" data-testid="money-row">
      <td className="py-2 pr-3 text-gray-900">{t(r.channel)}</td>
      <td className="py-2 pr-3 text-right tabular-nums">{r.isAd ? cost(r.spend) : "—"}</td>
      {hasGa4 && <td className="py-2 pr-3 text-right tabular-nums">{fmtInt(r.visits)}</td>}
      {showActions && <td className="py-2 pr-3 text-right tabular-nums">{fmtInt(r.actions)}</td>}
      <td className="py-2 pr-3 text-right tabular-nums">{fmtInt(r.buyers)}</td>
      <td className="py-2 pr-3 text-right tabular-nums">{money(r.revenue)}</td>
      <td className={`py-2 pr-3 text-right font-semibold tabular-nums ${tone(r.profit)}`}>{signed(r.profit)}</td>
      <td className="py-2 pr-3 text-right tabular-nums">{r.spend > 0 && r.buyers > 0 ? cost(r.spend / r.buyers) : "—"}</td>
      <td className="py-2 text-right tabular-nums">{r.spend > 0 && r.profit !== null ? money(r.revenue / r.spend) : "—"}</td>
    </tr>
  );
  const columns = 7 + (hasGa4 ? 1 : 0) + (showActions ? 1 : 0);
  const group = (label: string) => (
    <tr className="border-t border-gray-200 bg-gray-50">
      <th colSpan={columns} scope="colgroup" className="px-2 py-1.5 text-left text-xs font-semibold text-gray-700">{label}</th>
    </tr>
  );
  /** Phone: no sideways scrolling, the result stands on the right of every line. */
  const card = (key: string | number, name: string, r: { spend: number | null; buyers: number; revenue: number; profit: number | null }) => (
    <li key={key} className="flex items-start justify-between gap-3 border-t border-gray-100 py-2.5">
      <div className="min-w-0">
        <p className="text-[15px] text-gray-900">{name}</p>
        <p className="text-sm text-gray-600">
          {r.spend !== null && <>{t("Spent")} {cost(r.spend)} · </>}{t("Bought")} {fmtInt(r.buyers)} · {t("Paid you")} {money(r.revenue)}
        </p>
      </div>
      <p className={`shrink-0 text-[15px] font-semibold tabular-nums ${tone(r.profit)}`}>{signed(r.profit)}</p>
    </li>
  );
  const cards = (label: string, items: ReactNode) => (
    <div className="sm:hidden">
      <h3 className="flex justify-between rounded-lg bg-gray-50 px-2 py-1.5 text-xs font-semibold text-gray-700"><span>{label}</span><span>{t("Profit")}</span></h3>
      <ul>{items}</ul>
    </div>
  );
  const tile = (label: string, value: string, sub: string, color = "text-gray-900") => (
    <div className="rounded-xl bg-gray-50 px-4 py-3">
      <p className="text-sm text-gray-600">{label}</p>
      <p className={`text-3xl font-bold tracking-tight tabular-nums ${color}`}>{value}</p>
      <p className="text-sm text-gray-600">{sub}</p>
    </div>
  );
  const free = showAll ? m.free : m.free.slice(0, MAX_FREE);
  const ads = view === "payments" ? (data.payments?.ads ?? []) : [];
  const adProfit = (a: { spend: number; revenue: number }) => (a.spend > 0 && m.adTotal.profit === null ? null : a.revenue - a.spend);
  const head = "py-1.5 pr-3 text-right font-medium";

  return (
    <div className="space-y-4" data-testid="channel-money">
      {views.length > 1 && (
        <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label={t("Count by")}>
          {views.map(([k, label]) => (
            <button key={k} type="button" role="radio" aria-checked={view === k} onClick={() => setView(k)} className={`min-h-9 rounded-full px-3 py-1 text-sm ring-1 ${view === k ? "bg-gray-900 text-white ring-gray-900" : "bg-white text-gray-700 ring-gray-300 hover:bg-gray-50"}`} data-testid="channels-side">
              {label}
            </button>
          ))}
        </div>
      )}
      {data.payments?.status === "failed" && <p className="text-sm text-amber-900">{t("Your payments did not answer just now, so the sales here are the ones Google Analytics saw.")}</p>}

      {(m.ads.length > 0 || m.adTotal.spend > 0) && (
        <div className="grid gap-3 sm:grid-cols-3" data-testid="money-tiles">
          {tile(t("Spent on ads"), cost(m.adTotal.spend), t("all ad channels together"))}
          {tile(t("Ads brought"), money(m.adTotal.revenue), t("buyers: {n}", { n: fmtInt(m.adTotal.buyers) }))}
          {tile(t("Profit from ads"), signed(m.adTotal.profit), t("money from buyers minus the ads"), tone(m.adTotal.profit))}
        </div>
      )}
      {m.adTotal.spend === 0 && <p className="text-sm text-gray-700">{t("No money was spent on ads in this period. When an ad runs, its line fills in by itself.")}</p>}
      {m.best && (
        <p className="text-sm text-gray-900" data-testid="money-best">
          {t("Best result: {channel}. Each {one} spent there brought {back}.", { channel: t(m.best.channel), one: fmtMoney(1, m.currency).replace(/\.00$/, ""), back: money(m.best.revenue / m.best.spend) })}
        </p>
      )}

      {m.ads.length > 0 && cards(t("Ads"), m.ads.map((r) => card(r.channel, t(r.channel), r)))}
      {free.length > 0 && cards(t("Free channels"), free.map((r) => card(r.channel, t(r.channel), { ...r, spend: null })))}
      {cards(t("Total"), card("total", t("All channels"), m.total))}
      <ScrollX className="hidden sm:block">
        <table className="w-full min-w-[42rem] text-sm" data-testid="channels-table">
          <thead>
            <tr className="text-left text-xs text-gray-500">
              <th className="py-1.5 pr-3 font-medium">{t("Channel")}</th>
              <th className={head}>{t("Spent")}</th>
              {hasGa4 && <th className={head}>{t("Visits")}</th>}
              {showActions && <th className={head}>{t("Leads and actions")}</th>}
              <th className={head}>{t("Bought")}</th>
              <th className={head}>{t("Paid you")}</th>
              <th className={head}>{t("Profit")}</th>
              <th className={head}>{t("Cost per buyer")}</th>
              <th className="py-1.5 text-right font-medium">{t("$1 returned")}</th>
            </tr>
          </thead>
          <tbody>
            {m.ads.length > 0 && group(t("Ads"))}
            {m.ads.map(line)}
            {free.length > 0 && group(t("Free channels"))}
            {free.map(line)}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-gray-300 font-semibold">
              <td className="py-2 pr-3">{t("Total")}</td>
              <td className="py-2 pr-3 text-right tabular-nums">{cost(m.total.spend)}</td>
              {hasGa4 && <td className="py-2 pr-3 text-right tabular-nums">{fmtInt(m.total.visits)}</td>}
              {showActions && <td className="py-2 pr-3 text-right tabular-nums">{fmtInt(m.total.actions)}</td>}
              <td className="py-2 pr-3 text-right tabular-nums">{fmtInt(m.total.buyers)}</td>
              <td className="py-2 pr-3 text-right tabular-nums">{money(m.total.revenue)}</td>
              <td className={`py-2 pr-3 text-right tabular-nums ${tone(m.total.profit)}`}>{signed(m.total.profit)}</td>
              <td colSpan={2} />
            </tr>
          </tfoot>
        </table>
      </ScrollX>
      {m.free.length > MAX_FREE && (
        <button type="button" onClick={() => setShowAll((x) => !x)} className="text-sm text-brand-700 hover:underline">
          {showAll ? t("Show fewer") : t("Show all {n} channels", { n: m.free.length })}
        </button>
      )}

      {ads.length > 0 && (
        <div>
          <h3 className="mb-1 text-sm font-semibold text-gray-900">{t("Each ad")}</h3>
          <ul className="sm:hidden">{ads.map((a, i) => card(i, a.name, { ...a, profit: adProfit(a) }))}</ul>
          <ScrollX className="hidden sm:block">
            <table className="w-full min-w-[34rem] text-sm" data-testid="ads-table">
              <thead>
                <tr className="text-left text-xs text-gray-500">
                  <th className="py-1.5 pr-3 font-medium">{t("Ad")}</th>
                  <th className={head}>{t("Spent")}</th>
                  <th className={head}>{t("Bought")}</th>
                  <th className={head}>{t("Paid you")}</th>
                  <th className="py-1.5 text-right font-medium">{t("Profit")}</th>
                </tr>
              </thead>
              <tbody>
                {ads.map((a, i) => {
                  const profit = adProfit(a);
                  return (
                    <tr key={i} className="border-t border-gray-100">
                      <td className="py-2 pr-3"><span className="text-gray-900">{a.name}</span> <span className="text-xs text-gray-500">{t(a.channel)}</span></td>
                      <td className="py-2 pr-3 text-right tabular-nums">{cost(a.spend)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{fmtInt(a.buyers)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{money(a.revenue)}</td>
                      <td className={`py-2 text-right font-semibold tabular-nums ${tone(profit)}`}>{signed(profit)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </ScrollX>
        </div>
      )}

      <div className="space-y-1 text-xs text-gray-600">
        {view === "payments" ? (
          <p>{t("Sales are the real payments of this period, renewals included. Each payment counts for the place where the buyer first came from. \"Bought\" is new buyers only.")}</p>
        ) : (
          <p>{t("Sales are the purchases Google Analytics saw on the site. If a person first came on a phone and bought on a computer, it sees two people.")}</p>
        )}
        <p>{t("Profit here is the money from buyers minus the ads. Other costs, such as payment fees or taxes, are not subtracted.")}</p>
        <p>{t("A person who saw an ad but did not click it cannot be recognized: they are in \"Direct\" or in search.")}</p>
        {data.spendMixed && <p>{t("Your ad accounts use different currencies, so profit is not counted.")}</p>}
        {!data.spendMixed && m.total.profit === null && <p>{t("Ads and payments are in different currencies, so profit is not counted.")}</p>}
        {view === "payments" && data.payments?.otherCurrency && <p>{t("Payments in another currency are not included.")}</p>}
      </div>
    </div>
  );
}
