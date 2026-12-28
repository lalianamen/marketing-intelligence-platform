"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import { Hint } from "@/components/Hint";
import { useT } from "@/components/I18nProvider";
import { AD_HELP, GOAL_HELP, GOOGLE_GOAL_HELP, type AdHelpId, type SettingHelp } from "@/lib/help/adForm";
import { fmtMoney } from "@/lib/format";
import { adOutcome, type OutcomeLine } from "@/lib/studio/adOutcome";
import { AGE_MAX } from "@/lib/studio/targeting";
import { vName } from "@/lib/studio/placeForm";
import type { CampaignGoal } from "@/lib/studio/platforms";

// The explanations of the ad form: the "?" next to a setting, the box under the chosen goal and
// the live summary of what the settings lead to.

/** Inside a Google Ads form the explanations speak about Google. */
export const GoogleForm = createContext(false);

export function HelpBody({ help, meta }: { help: SettingHelp; meta: boolean }) {
  const t = useT();
  const google = useContext(GoogleForm);
  const h: SettingHelp = google ? { ...help, ...help.google } : help;
  return (
    <span className="block space-y-2">
      <span className="block">{t(h.what)}</span>
      {h.up && <span className="block"><span className="font-semibold text-green-800">▲ {t("What gives more")}</span><span className="block">{t(h.up)}</span></span>}
      {h.down && <span className="block"><span className="font-semibold text-amber-800">▼ {t("What gives less")}</span><span className="block">{t(h.down)}</span></span>}
      {h.tip && <span className="block"><span className="font-semibold text-brand-700">{t("Advice")}</span><span className="block">{t(h.tip)}</span></span>}
      {meta && h.meta && <span className="block"><span className="font-semibold text-brand-700">{t("For Meta")}</span><span className="block">{t(h.meta)}</span></span>}
    </span>
  );
}

export function AdHint({ id, meta = false }: { id: AdHelpId; meta?: boolean }) {
  return <Hint><HelpBody help={AD_HELP[id]} meta={meta} /></Hint>;
}

/** A setting's name with its "?". With `htmlFor` a tap on the name goes to the field. */
export function FieldName({ help, htmlFor, meta, note, children }: { help: AdHelpId; htmlFor?: string; meta?: boolean; note?: string; children: React.ReactNode }) {
  const cls = "text-sm font-medium text-gray-800";
  const text = <>{children}{note && <span className="font-normal text-gray-500"> {note}</span>}</>;
  return (
    <span className="flex items-center gap-1.5">
      {htmlFor ? <label htmlFor={htmlFor} className={cls}>{text}</label> : <span className={cls}>{text}</span>}
      <AdHint id={help} meta={meta} />
    </span>
  );
}

/**
 * Next to one goal: whom the ad reaches, what goes up and down, whom it suits and what must be ready.
 * On a phone the goals not chosen keep only the first two lines, so the list stays short.
 */
export function GoalExplain({ goal, id }: { goal: CampaignGoal; id: string }) {
  const t = useT();
  const google = useContext(GoogleForm);
  const h = (google ? GOOGLE_GOAL_HELP[goal] : undefined) ?? GOAL_HELP[goal];
  const more = "hidden sm:block group-has-[:checked]/goal:block";
  return (
    <span id={id} className="block space-y-1 text-sm text-gray-700" data-testid="goal-explain">
      <span className="block">{t(h.what)}</span>
      <span className="block"><span className="font-semibold text-brand-700">{t("Suits")}:</span> {t(h.fit)}</span>
      <span className={more}><span className="font-semibold text-green-800">▲ {t("Raises")}:</span> {t(h.up)}</span>
      <span className={more}><span className="font-semibold text-amber-800">▼ {t("Lowers")}:</span> {t(h.down)}</span>
      <span className={more}><span className="font-semibold text-gray-900">{t("Needed")}:</span> {t(h.need)}</span>
    </span>
  );
}

const TONE = { info: "text-gray-700", good: "text-green-800", warn: "text-amber-800" } as const;
const MARK = { info: "•", good: "✓", warn: "!" } as const;

/** Follows the form of one variant and says what its settings lead to. */
export function AdOutcome({ account, variant, meta, currency }: { account: string; variant: number; meta: boolean; currency: string | null }) {
  const t = useT();
  const google = useContext(GoogleForm);
  const box = useRef<HTMLDivElement>(null);
  const [lines, setLines] = useState<OutcomeLine[]>([]);
  useEffect(() => {
    const form = box.current?.closest("form");
    const root = box.current?.closest("[data-testid=ad-variant]");
    if (!form || !root) return;
    const read = () => {
      const f = new FormData(form);
      const get = (k: string) => String(f.get(vName(account, variant, k)) ?? "");
      const has = (k: string) => f.getAll(vName(account, variant, k)).length > 0;
      const num = (k: string) => Number(get(k).replace(",", ".")) || 0;
      setLines(adOutcome({
        meta,
        google,
        currency,
        goal: get("goal"),
        budget: num("budget"),
        budgetType: get("budget_type") === "total" ? "total" : "daily",
        start: get("start"),
        end: get("end"),
        price: num("result_price"),
        age: num("age_min") > 18 || (num("age_max") > 0 && num("age_max") < AGE_MAX),
        gender: !["", "all"].includes(get("gender")),
        languages: has("language"),
        devices: !["", "all"].includes(get("devices")),
        hours: get("schedule_mode") === "hours",
        placements: !["", "auto"].includes(get("placement_mode")),
        interests: has("interest"),
        audience: has("audience_in"),
        widen: get("widen") === "1",
      }));
    };
    read();
    root.addEventListener("input", read);
    // Interests and audiences are added with buttons, which send no input event.
    const seen = new MutationObserver((list) => list.some((m) => !box.current?.contains(m.target)) && read());
    seen.observe(root, { childList: true, subtree: true });
    return () => {
      root.removeEventListener("input", read);
      seen.disconnect();
    };
  }, [account, variant, meta, google, currency]);
  const fill = (l: OutcomeLine) =>
    t(l.text, {
      ...l.vars,
      ...Object.fromEntries(Object.entries(l.money ?? {}).map(([k, v]) => [k, fmtMoney(v, currency)])),
      ...(l.list ? { list: l.list.map((x) => t(x)).join(", ") } : {}),
    });
  return (
    <div ref={box} className="rounded-lg border border-brand-300 bg-brand-50 p-3 text-sm" data-testid="ad-outcome">
      <p className="font-semibold text-gray-900">{t("What these settings lead to")}</p>
      <ul className="mt-1 space-y-1" aria-live="polite">
        {lines.map((l) => (
          <li key={l.text} className={`flex gap-2 ${TONE[l.tone]}`}><span aria-hidden className="w-3 shrink-0 text-center font-semibold">{MARK[l.tone]}</span><span>{fill(l)}</span></li>
        ))}
      </ul>
    </div>
  );
}
