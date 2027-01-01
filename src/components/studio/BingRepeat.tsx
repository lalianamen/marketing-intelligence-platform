"use client";

import { useState, useTransition } from "react";
import { repeatInBingAction } from "@/app/app/search-ads/actions";
import { useT } from "@/components/I18nProvider";
import { Card, Notice } from "@/components/ui";
import { aboutBing } from "@/lib/i18n";
import type { Problem } from "@/lib/studio/searchAds";
import { MoneyInput } from "./MoneyInput";
import { PaymentCheck } from "./PaymentCheck";

export interface RepeatSource {
  id: string;
  /** What the ad is about: the names of its groups. */
  name: string;
  link: string;
  budget: number;
  phrases: number;
  /** Something of the Google ad does not exist on Bing. */
  dropped: boolean;
}

const input = "mt-1 block w-full rounded-xl border border-gray-300 min-h-11 px-3 py-2 text-[15px]";

/** A ready Google Search ad → the same ad on Bing: only the budget is asked. */
export function BingRepeat({ accounts, sources, today }: { accounts: { id: string; name: string; externalId: string; currency: string | null }[]; sources: RepeatSource[]; today: string }) {
  const t = useT();
  const [account, setAccount] = useState(accounts[0]!.id);
  const [chosen, setChosen] = useState(sources[0]!.id);
  const [budget, setBudget] = useState<string | null>(null);
  const [end, setEnd] = useState("");
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, start] = useTransition();
  const src = sources.find((s) => s.id === chosen)!;
  const acc = accounts.find((a) => a.id === account)!;

  const create = () =>
    start(async () => {
      setProblem(null);
      // On success the action opens this page again with the new ad on top.
      const r = await repeatInBingAction({ account, campaign: chosen, budget: budget ?? String(src.budget), end });
      if (r && !r.ok) setProblem(r.problem);
    });

  return (
    <Card title={t("Repeat your Google ad in Bing")}>
      <div className="space-y-4 text-sm" data-testid="bing-repeat">
        <p className="text-gray-700">{t("The same words, texts, places and stop words. Nothing to fill in again: check the budget and press the button.")}</p>
        <PaymentCheck account={acc.id} platform="microsoft_ads" externalId={acc.externalId} name={acc.name} />
        {accounts.length > 1 && (
          <div>
            <label htmlFor="b-account" className="font-medium text-gray-800">{t("Ad account")}</label>
            <select id="b-account" value={account} onChange={(e) => setAccount(e.target.value)} className={input}>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </div>
        )}
        <fieldset className="space-y-2">
          <legend className="font-medium text-gray-800">{t("Which ad")}</legend>
          {sources.map((s) => (
            <label key={s.id} className="flex cursor-pointer items-start gap-2 rounded-lg px-3 py-3 ring-1 ring-gray-300 has-[:checked]:bg-brand-50 has-[:checked]:ring-brand-500">
              <input type="radio" name="b-ad" checked={chosen === s.id} onChange={() => { setChosen(s.id); setBudget(null); }} className="mt-1" />
              <span className="min-w-0">
                <span className="block font-medium text-gray-900">{s.name}</span>
                <span className="block break-words text-gray-600">{s.link} · {t("Phrases counted: {n}", { n: s.phrases })}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="b-budget" className="font-medium text-gray-800">{t("Budget per day")}</label>
            <MoneyInput id="b-budget" currency={acc.currency} min={1} value={budget ?? String(src.budget)} onChange={(e) => setBudget(e.target.value)} className="mt-1" />
            <span className="mt-1 block text-xs text-gray-500">{t("This is on top of what Google spends.")}</span>
          </div>
          <div>
            <label htmlFor="b-end" className="font-medium text-gray-800">{t("Last day")} <span className="font-normal text-gray-500">{t("(optional)")}</span></label>
            <input id="b-end" type="date" min={today} value={end} onChange={(e) => setEnd(e.target.value)} className={input} />
          </div>
        </div>
        {src.dropped && <p className="text-amber-800">{t("Age, gender, income, interests and the goal “Sign-ups” do not carry over: Bing brings visits to the site instead.")}</p>}
        {problem && <Notice tone="red">{aboutBing(t)(problem.text, problem.vars)}</Notice>}
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={create} disabled={busy} aria-busy={busy} className="inline-flex min-h-11 items-center justify-center rounded-xl bg-brand-600 px-5 py-2 text-[15px] font-semibold text-white hover:bg-brand-700 disabled:opacity-50" data-testid="bing-repeat-create">
            {busy ? t("Saving…") : t("Repeat in Bing, switched off")}
          </button>
          <span className="text-gray-600">{t("Nothing is spent until you press Switch on.")}</span>
        </div>
      </div>
    </Card>
  );
}
