import { cache, type ReactNode } from "react";
import { getPool } from "@/server/db";
import { getT } from "@/server/i18n";
import { loadConfigWithKeys } from "@/server/platformKeys";
import { loadAdAdvice } from "@/server/studio/adPath";
import type { CampaignItem } from "@/server/studio/data";
import { canExclude, decided, type Advice, type AdPath as Path, type WordRow } from "@/lib/studio/adPath";
import { LEAD_LABEL } from "@/lib/studio/fileResults";
import { fmtInt, fmtMoney } from "@/lib/format";
import { tk, type TFunction } from "@/lib/i18n";
import { SubmitButton } from "@/components/SubmitButton";
import { adviceAction } from "@/app/app/search-ads/adviceActions";

/** Asked once for the whole page, however many ads are on it. */
const forPage = cache(async (companyId: string) => loadAdAdvice(getPool(), await loadConfigWithKeys(), companyId));

const DO: Record<Advice["kind"], { yes: string; no: string }> = {
  term: { yes: tk("Stop showing for it"), no: tk("Leave") },
  phrase: { yes: tk("Switch the phrase off"), no: tk("Leave") },
  ad: { yes: tk("Switch the ad off"), no: tk("Leave") },
  count_words: { yes: tk("Start counting"), no: tk("Not needed") },
};
const SHOWN = 3;
const WORDS = 15;

function Press({ c, back, kind, text, what, children, quiet }: { c: string; back: string; kind: Advice["kind"]; text: string; what: "off" | "keep" | "undo"; children: ReactNode; quiet?: boolean }) {
  return (
    <form action={adviceAction}>
      {Object.entries({ campaign: c, back, kind, text, do: what }).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      {quiet ? <button className="inline-flex items-center justify-center min-h-11 rounded-xl px-4 py-2 font-medium text-gray-700 ring-1 ring-gray-300 hover:bg-gray-50 text-[15px]">{children}</button> : <SubmitButton>{children}</SubmitButton>}
    </form>
  );
}

/** One ad: spent → came → … → signed up → … → paid, then the advice with its buttons. */
export async function AdPath({ company, c, manage, back }: { company: string; c: CampaignItem; manage: boolean; back: string }) {
  const t = await getT();
  const all = await forPage(company);
  const p = all.paths.find((x) => x.campaign === c.id);
  if (!p) return null;
  const advice = all.advice.filter((a) => a.campaign === c.id);
  const words = all.words[c.id];
  const off = (all.decisions[c.id] ?? []).filter((d) => d.done === "off" && (d.kind === "term" || d.kind === "phrase"));
  const typed = (words?.rows ?? []).filter((w) => w.kind === "term" && !decided(off, "term", w.text)).sort((a, b) => b.spend - a.spend);
  return (
    <div className="space-y-3" data-testid="ad-path">
      <Road p={p} untracked={all.untracked.includes(c.id)} t={t} />
      {all.problems.length > 0 && <p className="text-xs text-amber-800">{t("Did not answer just now: {list}. A dash means the number is not known.", { list: all.problems.map((x) => x.who).join(", ") })}</p>}
      {advice.slice(0, SHOWN).map((a) => (
        <div key={`${a.kind}${a.subject}`} className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3" data-testid="ad-advice">
          <p className="font-medium text-gray-900">{t(a.text, a.vars)}</p>
          {a.early && <p className="text-xs text-gray-700">{t("There are still few clicks, it can be chance. Judge by the meaning: would your customer search like this?")}</p>}
          {manage && (
            <div className="flex flex-wrap gap-2">
              <Press c={c.id} back={back} kind={a.kind} text={a.subject} what="off">{t(DO[a.kind].yes)}</Press>
              <Press c={c.id} back={back} kind={a.kind} text={a.subject} what="keep" quiet>{t(DO[a.kind].no)}</Press>
            </div>
          )}
        </div>
      ))}
      {advice.length > SHOWN && <p className="text-xs text-gray-600">{t("{n} more advice will show when you answer these.", { n: advice.length - SHOWN })}</p>}
      {typed.length > 0 && (
        <details className="rounded-lg border border-gray-200 px-3 py-2" data-testid="ad-typed">
          <summary className="cursor-pointer font-medium text-gray-700">{t("What people searched before they clicked")}</summary>
          <ul className="mt-2 divide-y divide-gray-100">
            {typed.slice(0, WORDS).map((w) => <Typed key={w.text} w={w} c={c} manage={manage} back={back} t={t} />)}
          </ul>
          <p className="mt-2 text-xs text-gray-500">{t("Since {since}. Google hides rare searches, so the sum here can be smaller than the spend.", { since: words!.since })}</p>
        </details>
      )}
      {off.length > 0 && (
        <div className="space-y-1 text-sm" data-testid="ad-undo">
          <p className="font-medium text-gray-700">{t("Switched off by your decision")}</p>
          {off.map((d) => (
            <div key={`${d.kind}${d.text}`} className="flex flex-wrap items-center gap-2">
              <span className="text-gray-700">“{d.text}”</span>
              {manage && <Press c={c.id} back={back} kind={d.kind} text={d.text} what="undo" quiet>{t("Put back")}</Press>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Typed({ w, c, manage, back, t }: { w: WordRow; c: CampaignItem; manage: boolean; back: string; t: TFunction }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-2">
      <span>
        <span className="text-gray-900">{w.text}</span>{" "}
        <span className="text-xs text-gray-500">{fmtMoney(w.spend, c.currency)} · {t("clicks: {n}", { n: fmtInt(w.clicks) })}</span>
      </span>
      {manage && canExclude(w.text) && <Press c={c.id} back={back} kind="term" text={w.text} what="off" quiet>{t("Stop showing for it")}</Press>}
    </li>
  );
}

function Road({ p, untracked, t }: { p: Path; untracked: boolean; t: TFunction }) {
  const n = (v: number | null) => (v === null ? "—" : fmtInt(v));
  const step = (s: Path["steps"][number]): [string, string] => [t(s.label), fmtInt(s.count)];
  const cells: [string, string][] = [
    [t("Spent"), fmtMoney(p.spend, p.currency)],
    [t("Came to the site"), n(p.visits)],
    ...p.steps.filter((s) => !s.after).map(step),
    [t(LEAD_LABEL[p.from]), n(p.signups)],
    ...p.steps.filter((s) => s.after).map(step),
    [t("Bought"), n(p.buyers)],
    [t("Money received"), fmtMoney(p.revenue, p.revenueCurrency ?? p.currency)],
  ];
  return (
    <div className="space-y-1.5">
      <p className="text-xs font-medium text-gray-600">{t("From the money spent to the payment")}</p>
      <ol className="grid grid-cols-[repeat(auto-fit,minmax(6.5rem,1fr))] gap-2">
        {cells.map(([k, v], i) => (
          <li key={`${k}${i}`} className="rounded-lg bg-gray-50 px-3 py-2">
            <p className="text-xs text-gray-600">{k}</p>
            <p className="text-base font-semibold text-gray-900">{v}</p>
          </li>
        ))}
      </ol>
      {untracked && <p className="text-xs text-gray-600">{t("The link of this ad has no label, so people from it cannot be told apart.")}</p>}
      {!untracked && p.from === "none" && p.visits === null && <p className="text-xs text-gray-600">{t("Connect Google Analytics or your app's database in Connectors to see who came and paid.")}</p>}
    </div>
  );
}
