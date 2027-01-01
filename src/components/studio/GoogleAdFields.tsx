"use client";

import { useT } from "@/components/I18nProvider";
import { GOOGLE_BUTTON, META_BUTTONS, type AdOptions, type MetaButton } from "@/lib/studio/adOptions";
import { vName } from "@/lib/studio/placeForm";
import { FieldName } from "./AdHelp";
import { Interests } from "./MetaAdFields";
import { MoneyInput } from "./MoneyInput";

// The settings Google Ads has besides the shared ones. All optional.

const input = "mt-1 block w-full rounded-xl border border-gray-300 min-h-11 px-3 py-2 text-[15px]";

interface Props {
  account: string;
  variant: number;
  options: AdOptions;
}

/** Right under the goal: what "sign-ups and purchases" needs, the button and the price limit. */
export function GoogleGoalFields({ account, variant, options: o, currency }: Props & { currency: string | null }) {
  const t = useT();
  const name = (f: string) => vName(account, variant, f);
  return (
    <>
      <p className="hidden rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 group-has-[[value=conversions]:checked]/var:block" data-testid="google-conversions">
        {t("Google Ads must already know who signs up or pays on your site. Not set up yet? Choose Visits to my website.")}{" "}
        <a href="https://ads.google.com/aw/conversions" target="_blank" rel="noopener noreferrer" className="font-medium underline">{t("Open conversions in Google Ads")}</a>
      </p>
      <div className="grid gap-4 sm:grid-cols-2" data-testid="google-goal">
        <div>
          <FieldName help="button" htmlFor={name("button")}>{t("Button on the ad")}</FieldName>
          <select id={name("button")} name={name("button")} defaultValue={GOOGLE_BUTTON[o.button] ? o.button : "LEARN_MORE"} className={input}>
            {(Object.keys(GOOGLE_BUTTON) as MetaButton[]).map((id) => <option key={id} value={id}>{t(META_BUTTONS[id])}</option>)}
          </select>
        </div>
        <div>
          <FieldName help="price" htmlFor={name("result_price")} note={t("(optional)")}>{t("Price limit for one click or action")}</FieldName>
          <MoneyInput currency={currency} id={name("result_price")} name={name("result_price")} min={0.01} defaultValue={o.resultPrice ?? ""} className="mt-1" />
          <span className="mt-1 block text-xs text-gray-500">{t("Leave empty at first: Google finds the lowest price itself. A limit that is too low stops the ad.")}</span>
        </div>
      </div>
    </>
  );
}

/** Google's own lists of people, and how strictly to follow the audience. */
export function GoogleAudienceFields({ account, variant, options: o, open }: Props & { open: boolean }) {
  const t = useT();
  const name = (f: string) => vName(account, variant, f);
  return (
    <details open={open} className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm" data-testid="google-audience">
      <summary className="cursor-pointer font-medium text-gray-700">{t("Interests: people who are looking for this right now")}</summary>
      <div className="mt-3 space-y-4">
        <Interests account={account} field={name("interest")} start={o.interests} placeholder={t("In English: heating, home, exam…")} none={t("Google has no such list. Try a simpler word in English.")} />
        <fieldset>
          <legend><FieldName help="widen">{t("How strictly to follow age, gender and interests")}</FieldName></legend>
          <div className="mt-1 space-y-2">
            <label className="flex items-start gap-2">
              <input type="radio" name={name("widen")} value="0" defaultChecked={!o.widen} className="mt-1" />
              <span>{t("Exactly: only the people I described")}<span className="block text-xs text-gray-500">{t("Fewer people, the price is usually higher, nothing is shown to others.")}</span></span>
            </label>
            <label className="flex items-start gap-2">
              <input type="radio" name={name("widen")} value="1" defaultChecked={o.widen} className="mt-1" />
              <span>{t("As a hint: Google may show it to others when it expects a cheaper result")}<span className="block text-xs text-gray-500">{t("More people and often a lower price. The place stays yours.")}</span></span>
            </label>
          </div>
        </fieldset>
      </div>
    </details>
  );
}
