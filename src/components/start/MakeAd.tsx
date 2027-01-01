"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { makeFirstAdAction } from "@/app/app/start/actions";
import { useT } from "@/components/I18nProvider";
import { Button, Notice } from "@/components/ui";
import { MoneyInput } from "@/components/studio/MoneyInput";
import { PaymentCheck } from "@/components/studio/PaymentCheck";
import { fmtMoney } from "@/lib/format";
import { BUDGETS } from "@/lib/start/facts";
import { forecastClick, type TradeId } from "@/lib/studio/clickPrice";
import { DEFAULT_FINE } from "@/lib/studio/searchFine";
import type { Problem } from "@/lib/studio/searchAds";

/** The owner says how much a day; the ad is then made in their account, switched off. */
export function MakeAd({ accounts, trade, goal }: { accounts: { id: string; name: string; externalId: string; currency: string | null }[]; trade: TradeId; goal: "calls" | "traffic" }) {
  const t = useT();
  const router = useRouter();
  const [id, setId] = useState(accounts[0]!.id);
  const [budget, setBudget] = useState("");
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, start] = useTransition();
  const account = accounts.find((a) => a.id === id) ?? accounts[0]!;
  const day = Number(budget.replace(",", ".")) || 0;
  // The published prices are in dollars: in another currency they would say nothing.
  const price = account.currency === "USD" || !account.currency ? forecastClick({ trade, own: null, goal, match: "PHRASE", area: "custom", hours: false, fine: DEFAULT_FINE, maxClick: 0, budget: day }) : null;
  const money = (n: number) => fmtMoney(n, account.currency ?? "USD").replace(/[.,]00(?!\d)/, "");
  const month = Math.round(day * 30.4);

  const make = () =>
    start(async () => {
      setProblem(null);
      try {
        const r = await makeFirstAdAction({ account: account.id, budget });
        if (!r.ok) return setProblem(r.problem);
        router.refresh();
      } catch {
        setProblem({ text: "Something went wrong. Please try again." });
      }
    });
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); make(); }} data-testid="start-make">
      {accounts.length > 1 && (
        <label className="block text-base font-semibold text-gray-900">
          {t("Ad account")}
          <select value={id} onChange={(e) => setId(e.target.value)} className="mt-1.5 block min-h-12 w-full rounded-xl border border-gray-300 bg-white px-4 text-base font-normal">
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
      )}
      <fieldset>
        <legend className="text-base font-semibold text-gray-900">{t("How much can you spend a day?")}</legend>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {BUDGETS.map((b) => (
            <button key={b} type="button" aria-pressed={day === b} onClick={() => setBudget(String(b))} className={`min-h-12 rounded-xl px-5 text-base font-semibold ${day === b ? "bg-brand-50 text-brand-800 ring-2 ring-brand-500" : "bg-white text-gray-900 ring-1 ring-gray-300 hover:bg-gray-50"}`}>{money(b)}</button>
          ))}
          <MoneyInput currency={account.currency} min={1} value={budget} onChange={(e) => setBudget(e.target.value)} placeholder={t("other")} aria-label={t("Another amount")} className="max-w-32" data-testid="start-budget" />
        </div>
      </fieldset>
      {day >= 1 && (
        <p className="text-[15px] text-gray-700" data-testid="start-forecast">
          {t("About {month} a month.", { month: money(month) })}
          {price?.clicks && ` ${t("Rough forecast: one click costs {low} to {high}, so {budget} a day is about {from} to {to} clicks.", { low: money(price.low), high: money(price.high), budget: money(day), from: price.clicks.from, to: price.clicks.to })}`}
          {price?.clicks && price.clicks.from < 3 && ` ${t("That is few: with a larger budget you learn sooner whether the ad works.")}`}
        </p>
      )}
      <PaymentCheck key={account.id} account={account.id} platform="google_ads" externalId={account.externalId} name={account.name} onlyProblems />
      {problem && <Notice tone="red">{t(problem.text, problem.vars)}</Notice>}
      <div className="flex flex-wrap items-center gap-3">
        <Button disabled={busy || day < 1}>{busy ? t("Saving…") : t("Create the ad, switched off")}</Button>
        <span className="text-[15px] text-gray-600">{t("Nothing is spent yet.")}</span>
      </div>
    </form>
  );
}
