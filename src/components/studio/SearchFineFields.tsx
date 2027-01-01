"use client";

import { useAboutBing, useT } from "@/components/I18nProvider";
import { SEARCH_HELP, type SearchHelpId } from "@/lib/help/searchAds";
import type { Named } from "@/lib/studio/adOptions";
import type { SearchGoal } from "@/lib/studio/searchAds";
import { AGE_GROUP_IDS, AGE_GROUPS, INCOME_GROUP_IDS, INCOME_GROUPS, type SearchFine } from "@/lib/studio/searchFine";
import { Hint } from "@/components/Hint";
import { HelpBody } from "./AdHelp";
import { Interests } from "./MetaAdFields";
import { MoneyInput } from "./MoneyInput";

// The finer settings of a Google Search ad, closed until somebody wants them.

/** What the form holds: the two text boxes stay text until the server reads them. */
export type FineForm = Omit<SearchFine, "exclude" | "resultPrice"> & { exclude: string; resultPrice: string };

const input = "mt-1 block w-full rounded-xl border border-gray-300 min-h-11 px-3 py-2 text-[15px]";

export function SearchName({ help, htmlFor, note, children }: { help: SearchHelpId; htmlFor?: string; note?: string; children: React.ReactNode }) {
  const text = <>{children}{note && <span className="font-normal text-gray-500"> {note}</span>}</>;
  return (
    <span className="flex items-center gap-1.5 text-sm font-medium text-gray-800">
      {htmlFor ? <label htmlFor={htmlFor}>{text}</label> : <span>{text}</span>}
      <Hint><HelpBody help={SEARCH_HELP[help]} meta={false} /></Hint>
    </span>
  );
}

function Ticks<T extends string>({ help, title, all, chosen, label, onChange }: { help: SearchHelpId; title: string; all: T[]; chosen: T[]; label: (id: T) => string; onChange: (next: T[]) => void }) {
  return (
    <fieldset>
      <legend><SearchName help={help}>{title}</SearchName></legend>
      <div className="mt-1 flex flex-wrap gap-2">
        {all.map((id) => (
          <label key={id} className="flex min-h-10 cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm ring-1 ring-gray-300 has-[:checked]:bg-brand-50 has-[:checked]:ring-brand-500">
            <input type="checkbox" checked={chosen.includes(id)} onChange={(e) => onChange(all.filter((x) => (x === id ? e.target.checked : chosen.includes(x))))} />
            {label(id)}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function SearchFineFields({ account, currency, goal, fine: f, set }: { account: string; currency: string | null; goal: SearchGoal; fine: FineForm; set: (patch: Partial<FineForm>) => void }) {
  const t = useT();
  // Bing takes no groups of people and no interests from here.
  const bing = useAboutBing();
  return (
    <details className="group/fine rounded-xl border border-gray-300 px-4 py-3" data-testid="search-fine">
      <summary className="cursor-pointer text-sm font-semibold text-gray-900">
        {t(bing ? "More exact: devices, places, partner sites" : "More exact: age, gender, income, devices, interests")}
        <span className="mt-0.5 block text-xs font-normal text-gray-500">{t("Not needed for a start. Everything here is already set so that you do not lose customers.")}</span>
      </summary>
      <div className="mt-4 space-y-5">
        {!bing && (
          <>
            <Ticks help="ages" title={t("Age")} all={AGE_GROUP_IDS} chosen={f.ages} label={(id) => AGE_GROUPS[id]} onChange={(ages) => set({ ages })} />
            <Ticks help="income" title={t("Household income")} all={INCOME_GROUP_IDS} chosen={f.incomes} label={(id) => t(INCOME_GROUPS[id])} onChange={(incomes) => set({ incomes })} />
          </>
        )}
        <div className="grid gap-4 lg:grid-cols-2">
          {!bing && (
            <div>
              <SearchName help="gender" htmlFor="s-gender">{t("Gender")}</SearchName>
              <select id="s-gender" value={f.gender} onChange={(e) => set({ gender: e.target.value as FineForm["gender"] })} className={input}>
                <option value="all">{t("Everyone")}</option>
                <option value="female">{t("Women")}</option>
                <option value="male">{t("Men")}</option>
              </select>
            </div>
          )}
          <div>
            <SearchName help="devices" htmlFor="s-devices">{t("Devices")}</SearchName>
            <select id="s-devices" value={f.devices} onChange={(e) => set({ devices: e.target.value as FineForm["devices"] })} className={input}>
              <option value="all">{t("All devices")}</option>
              <option value="mobile">{t("Phones and tablets only")}</option>
              <option value="desktop">{t("Computers only")}</option>
            </select>
          </div>
        </div>
        {!bing && (
          <div className="flex items-start gap-1.5 text-sm">
            <label className="flex items-start gap-2">
              <input type="checkbox" checked={f.unknown} onChange={(e) => set({ unknown: e.target.checked })} className="mt-1" />
              {t("Also show to people whose age, gender or income Google does not know (recommended)")}
            </label>
            <Hint><HelpBody help={SEARCH_HELP.unknown} meta={false} /></Hint>
          </div>
        )}
        <div className="grid gap-4 lg:grid-cols-2">
          <div>
            <SearchName help="exclude" htmlFor="s-exclude" note={t("(optional)")}>{t("Do not show in these places")}</SearchName>
            <textarea id="s-exclude" rows={3} maxLength={3000} value={f.exclude} onChange={(e) => set({ exclude: e.target.value })} placeholder={"Fresno, CA\n90210"} className={input} />
          </div>
          <div className="space-y-4">
            <fieldset>
              <legend><SearchName help="fromAfar">{t("Who counts as being in your place")}</SearchName></legend>
              <div className="mt-1 space-y-1 text-sm">
                <label className="flex items-center gap-1.5"><input type="radio" name="s-afar" checked={!f.fromAfar} onChange={() => set({ fromAfar: false })} /> {t("Only people who are there (recommended)")}</label>
                <label className="flex items-center gap-1.5"><input type="radio" name="s-afar" checked={f.fromAfar} onChange={() => set({ fromAfar: true })} /> {t("Also those who search for it from elsewhere")}</label>
              </div>
            </fieldset>
            <div className="flex items-start gap-1.5 text-sm">
              <label className="flex items-start gap-2">
                <input type="checkbox" checked={f.partners} onChange={(e) => set({ partners: e.target.checked })} className="mt-1" />
                {t("Also show in the search of Google's partner sites")}
              </label>
              <Hint><HelpBody help={SEARCH_HELP.partners} meta={false} /></Hint>
            </div>
          </div>
        </div>
        {!bing && (
          <div className="text-sm">
            <Interests
              key={account}
              account={account}
              field="s-interest"
              start={f.interests}
              title={<SearchName help="interests" htmlFor="s-interest.search" note={t("(better leave empty)")}>{t("Interests")}</SearchName>}
              placeholder={t("In English: heating, home, exam…")}
              none={t("Google has no such list. Try a simpler word in English.")}
              onChange={(interests: Named[]) => set({ interests })}
            />
          </div>
        )}
        {goal === "conversions" && (
          <div className="lg:w-1/2">
            <SearchName help="resultPrice" htmlFor="s-result" note={t("(optional)")}>{t("Desired price of one sign-up or sale")}</SearchName>
            <MoneyInput id="s-result" currency={currency} min={0.01} value={f.resultPrice} onChange={(e) => set({ resultPrice: e.target.value })} className="mt-1" />
          </div>
        )}
      </div>
    </details>
  );
}
