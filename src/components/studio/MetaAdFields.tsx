"use client";

import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { audienceSizeAction, metaChoicesAction, searchInterestsAction } from "@/app/app/studio/actions";
import { useLocale, useT } from "@/components/I18nProvider";
import { FieldName } from "./AdHelp";
import { MoneyInput } from "./MoneyInput";
import { Badge } from "@/components/ui";
import { useVariantForm } from "./useVariantForm";
import { fmtMoney } from "@/lib/format";
import { INTL_TAG, tk } from "@/lib/i18n";
import { reachForecast, type ReachInput } from "@/lib/studio/reachForecast";
import { LEAD_LANGS, META_BUTTONS, META_CATEGORIES, META_EVENTS, type AdOptions, type Named } from "@/lib/studio/adOptions";
import { vName } from "@/lib/studio/placeForm";
import type { MetaChoices } from "@/server/studio/meta";
import type { AudienceSize } from "@/server/studio/metaForm";

// The settings only Facebook + Instagram ads have. Pixels and audiences come from the ad account
// itself; nobody copies ids. Everything below the goal is optional.

const input = "mt-1 block w-full rounded-xl border border-gray-300 min-h-11 px-3 py-2 text-[15px]";
const WEEK = 7 * 86400_000;

type Loaded = { choices: MetaChoices | null; error: string | null };
// One request per ad account, however many variants the form has.
const asked = new Map<string, Promise<Loaded>>();

function ask(account: string): Promise<Loaded> {
  let p = asked.get(account);
  if (!p) {
    p = metaChoicesAction(account)
      .then((r): Loaded => (r.ok ? { choices: r.value, error: null } : { choices: null, error: r.error }))
      .catch((): Loaded => ({ choices: null, error: "The platform did not answer. Please try again." }));
    asked.set(account, p);
    // A failure is asked again next time.
    void p.then((r) => r.error && asked.delete(account));
  }
  return p;
}

function useChoices(account: string): Loaded & { loading: boolean } {
  const [state, setState] = useState<Loaded | null>(null);
  useEffect(() => {
    let on = true;
    void ask(account).then((r) => on && setState(r));
    return () => {
      on = false;
    };
  }, [account]);
  return { choices: state?.choices ?? null, error: state?.error ?? null, loading: state === null };
}

interface Props {
  account: string;
  variant: number;
  options: AdOptions;
}

/** Right under the goal: what that goal needs, the button and the price limit. */
export function MetaGoalFields({ account, variant, options: o, currency }: Props & { currency: string | null }) {
  const t = useT();
  const name = (f: string) => vName(account, variant, f);
  const { choices, error, loading } = useChoices(account);
  const [picked, setPicked] = useState(o.pixelId ?? "");
  const pixels = choices?.pixels ?? [];
  // After Facebook the person returns to the same file.
  const file = useSearchParams().get("media");
  const media = file ? `&media=${encodeURIComponent(file)}` : "";
  const pixel = pixels.find((p) => p.id === (picked || pixels[0]?.id));
  const [now] = useState(() => Date.now());
  const silent = pixel && (!pixel.firedAt || now - new Date(pixel.firedAt).getTime() > WEEK);
  return (
    <>
      <div className="hidden space-y-2 rounded-lg border border-gray-200 bg-white p-3 group-has-[[value=conversions]:checked]/var:block" data-testid="meta-conversions">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <FieldName help="pixel" htmlFor={name("pixel")}>{t("Meta pixel of the website")}</FieldName>
            <select id={name("pixel")} name={name("pixel")} className={input} value={pixel?.id ?? picked} onChange={(e) => setPicked(e.target.value)}>
              {!pixel && <option value={picked}>{loading ? t("Loading…") : "—"}</option>}
              {pixels.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div>
            <FieldName help="event" htmlFor={name("event")}>{t("What counts as a result")}</FieldName>
            <select id={name("event")} name={name("event")} defaultValue={o.event} className={input}>
              {Object.entries(META_EVENTS).map(([id, text]) => <option key={id} value={id}>{t(text)}</option>)}
            </select>
          </div>
        </div>
        {!loading && !error && pixels.length === 0 && (
          <p className="text-xs text-amber-800">
            {t("This ad account has no pixel yet. A pixel is a small code on your website that tells Meta who signed up or paid. Until it is there, choose Visits to my website.")}{" "}
            <a href="https://business.facebook.com/events_manager2" target="_blank" rel="noopener noreferrer" className="font-medium underline">{t("Create it in Meta Events Manager")}</a>
          </p>
        )}
        {silent && <p className="text-xs text-amber-800" data-testid="pixel-silent">{t("This pixel has not received anything from the website for a week. Without it Meta cannot look for buyers: switch the pixel on, or choose Visits to my website.")}</p>}
        {error && <p className="text-xs text-red-700">{t(error)}</p>}
      </div>

      <fieldset className="hidden rounded-lg border border-gray-200 bg-white p-3 text-sm group-has-[[value=messages]:checked]/var:block" data-testid="meta-messages">
        <legend className="sr-only">{t("Where people write to you")}</legend>
        <FieldName help="chat">{t("Where people write to you")}</FieldName>
        <div className="mt-1 flex gap-4">
          {([["messenger", "Messenger"], ["instagram", "Instagram"]] as const).map(([id, text]) => (
            <label key={id} className="flex items-center gap-1.5">
              <input type="radio" name={name("message_to")} value={id} defaultChecked={o.messageTo === id} /> {text}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="hidden space-y-3 rounded-lg border border-gray-200 bg-white p-3 text-sm group-has-[[value=leads]:checked]/var:block" data-testid="meta-leads">
        {loading && <p className="text-gray-600">{t("Loading…")}</p>}
        {error && <p className="text-red-700">{t(error)}</p>}
        {choices && !choices.leads.allowed && choices.leads.allowUrl && (
          <div className="space-y-2 rounded-lg bg-amber-50 p-3 text-amber-950 ring-1 ring-amber-300" data-testid="leads-allow">
            <p>{t("First allow requests on Facebook: one press, then you come back here. It lets the platform make the form and bring the requests to your list.")}</p>
            <a href={choices.leads.allowUrl + media} className="inline-flex min-h-11 items-center rounded-xl bg-brand-600 px-4 py-2 font-semibold text-white hover:bg-brand-700 text-[15px]">{t("Allow requests")}</a>
          </div>
        )}
        {choices?.leads.allowed && choices.leads.terms === false && (
          <p className="rounded-lg bg-amber-50 p-3 text-amber-950 ring-1 ring-amber-300" data-testid="leads-terms">
            {t("Meta asks to accept its terms for request forms once. Without this the ad is not created.")}{" "}
            <a href="https://www.facebook.com/ads/leadgen/tos" target="_blank" rel="noopener noreferrer" className="font-semibold underline">{t("Open and accept the terms")}</a>
          </p>
        )}
        <p className="text-gray-700">{t("The form always asks for the name and phone. Below you can add to it.")}</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <FieldName help="lead_question" htmlFor={name("lead_question")} note={t("(optional)")}>{t("Your question in the form")}</FieldName>
            <input id={name("lead_question")} name={name("lead_question")} maxLength={80} defaultValue={o.leadQuestion ?? ""} placeholder={t("What needs to be done?")} className={input} />
            <span className="mt-1 block text-xs text-gray-500">{t("Write it in the language of the form.")}</span>
          </div>
          <div>
            <FieldName help="lead_lang" htmlFor={name("lead_lang")}>{t("Language of the form")}</FieldName>
            <select id={name("lead_lang")} name={name("lead_lang")} defaultValue={o.leadLang} className={input}>
              {Object.entries(LEAD_LANGS).map(([id, text]) => <option key={id} value={id}>{text}</option>)}
            </select>
          </div>
          <div className="sm:col-span-2">
            <FieldName help="lead_email">{t("Ask for the e-mail too?")}</FieldName>
            <div className="mt-1 space-y-1">
              <label className="flex items-start gap-2"><input type="radio" name={name("lead_email")} value="0" defaultChecked={!o.leadEmail} className="mt-1" /> <span>{t("No, the phone is enough: the form is shorter, more people send it")}</span></label>
              <label className="flex items-start gap-2"><input type="radio" name={name("lead_email")} value="1" defaultChecked={o.leadEmail} className="mt-1" /> <span>{t("Yes: you can send a quote by e-mail, but there will be fewer requests")}</span></label>
            </div>
          </div>
        </div>
        <p className="text-xs text-gray-500">{t("The website address is optional here: it only becomes a button on the thank-you screen. Buttons that fit: Learn more, Sign up, Get quote, Subscribe, Apply now, Download; any other turns into Learn more.")}</p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <FieldName help="button" htmlFor={name("button")}>{t("Button on the ad")}</FieldName>
          <select id={name("button")} name={name("button")} defaultValue={o.button} className={input}>
            {Object.entries(META_BUTTONS).map(([id, text]) => <option key={id} value={id}>{t(text)}</option>)}
          </select>
          <span className="mt-1 block text-xs text-gray-500">{t("Call and message ads get their own button.")}</span>
        </div>
        <div>
          <FieldName help="price" htmlFor={name("result_price")} note={t("(optional)")}>{t("Price limit for one result")}</FieldName>
          <MoneyInput currency={currency} id={name("result_price")} name={name("result_price")} min={0.01} defaultValue={o.resultPrice ?? ""} className="mt-1" />
          <span className="mt-1 block text-xs text-gray-500">{t("Leave empty at first: Meta finds the lowest price itself. A limit that is too low stops the ad.")}</span>
        </div>
      </div>
    </>
  );
}

/** Chosen items as removable chips; each is sent as a hidden JSON field. */
function Chips({ name, items, onRemove }: { name: string; items: Named[]; onRemove: (id: string) => void }) {
  const t = useT();
  if (items.length === 0) return null;
  return (
    <ul className="mt-2 flex flex-wrap gap-2">
      {items.map((x) => (
        <li key={x.id} className="flex items-center gap-1 rounded-full bg-brand-50 py-1 pl-3 pr-1 text-xs font-medium text-brand-700 ring-1 ring-brand-300">
          <input type="hidden" name={name} value={JSON.stringify({ id: x.id, name: x.name })} />
          {x.name}
          <button type="button" onClick={() => onRemove(x.id)} aria-label={`${t("Remove")}: ${x.name}`} className="grid h-6 w-6 place-items-center rounded-full hover:bg-brand-100">×</button>
        </li>
      ))}
    </ul>
  );
}

export function Interests({ account, field, start, placeholder, none, title, onChange }: { account: string; field: string; start: Named[]; placeholder: string; none: string; title?: React.ReactNode; onChange?: (items: Named[]) => void }) {
  const t = useT();
  const [items, setChosen] = useState(start);
  const setItems = (next: Named[]) => {
    setChosen(next);
    onChange?.(next);
  };
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ q: string; list: { id: string; name: string; path: string }[]; error: string | null } | null>(null);
  const word = q.trim();
  useEffect(() => {
    if (word.length < 2) return;
    let on = true;
    const timer = setTimeout(() => {
      searchInterestsAction(account, word)
        .then((r) => on && setFound({ q: word, list: r.ok ? r.value : [], error: r.ok ? null : r.error }))
        .catch(() => on && setFound({ q: word, list: [], error: "The platform did not answer. Please try again." }));
    }, 400);
    return () => {
      on = false;
      clearTimeout(timer);
    };
  }, [account, word]);
  const shown = word.length >= 2 && found?.q === word ? found : null;
  return (
    <div data-testid="interests">
      <div>
        {title ?? <FieldName help="interests" htmlFor={`${field}.search`} note={t("(none = everyone in the place)")}>{t("Interests")}</FieldName>}
        <input
          id={`${field}.search`}
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          // Enter must not send the whole form.
          onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
          placeholder={placeholder}
          className={input}
        />
      </div>
      {word.length >= 2 && !shown && <p className="mt-1 text-xs text-gray-500">{t("Searching…")}</p>}
      {shown?.error && <p className="mt-1 text-xs text-red-700">{t(shown.error)}</p>}
      {shown && !shown.error && shown.list.length === 0 && <p className="mt-1 text-xs text-gray-500">{none}</p>}
      {shown && shown.list.length > 0 && (
        <ul className="mt-1 max-h-56 overflow-y-auto rounded-lg border border-gray-200 bg-white" data-testid="interest-results">
          {shown.list.filter((x) => !items.some((i) => i.id === x.id)).map((x) => (
            <li key={x.id}>
              <button type="button" onClick={() => setItems([...items, { id: x.id, name: x.name }])} className="block w-full px-3 py-2 text-left hover:bg-brand-50">
                {x.name} {x.path && <span className="text-xs text-gray-500">{t(x.path)}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      <Chips name={field} items={items} onRemove={(id) => setItems(items.filter((x) => x.id !== id))} />
      <p className="mt-1 text-xs text-gray-500">{t("Someone needs to match at least one of them.")}</p>
    </div>
  );
}

function Audiences({ title, help, hint, field, start, list }: { title: string; help: "include" | "exclude"; hint: string; field: string; start: Named[]; list: Named[] }) {
  const t = useT();
  const [items, setItems] = useState(start);
  const left = list.filter((a) => !items.some((i) => i.id === a.id));
  return (
    <div>
      <div>
        <FieldName help={help} htmlFor={`${field}.pick`}>{title}</FieldName>
        <select
          id={`${field}.pick`}
          value=""
          disabled={left.length === 0}
          onChange={(e) => {
            const a = left.find((x) => x.id === e.target.value);
            if (a) setItems([...items, { id: a.id, name: a.name }]);
          }}
          className={input}
        >
          <option value="">{left.length ? t("Choose…") : "—"}</option>
          {left.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      </div>
      <Chips name={field} items={items} onRemove={(id) => setItems(items.filter((x) => x.id !== id))} />
      <p className="mt-1 text-xs text-gray-500">{hint}</p>
    </div>
  );
}

/** Not about who sees the ad: changing these leaves the counted number of people true. */
const NOT_AUDIENCE = ["budget", "budget_type", "start", "end", "goal", "result_price", "button", "pixel", "event", "message_to", "lead_question", "lead_email", "lead_lang", "save_default"];

/** Two different numbers side by side: everyone who fits the settings, and how many the budget will reach. */
function PeopleCheck({ account, variant, currency }: { account: string; variant: number; currency: string | null }) {
  const t = useT();
  const locale = useLocale();
  const box = useRef<HTMLDivElement>(null);
  const { choices, loading } = useChoices(account);
  const [money, setMoney] = useState<Pick<ReachInput, "budget" | "budgetType" | "start" | "end">>({ budget: 0, budgetType: "daily", start: "", end: "" });
  // `who`: the audience settings now, and those the number was counted for.
  const [who, setWho] = useState("");
  const [size, setSize] = useState<{ who: string; value?: AudienceSize; error?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const fields = useRef<[string, string][]>([]);
  useVariantForm(box, account, variant, (f) => {
    setMoney({ budget: f.num("budget"), budgetType: f.get("budget_type") === "total" ? "total" : "daily", start: f.get("start"), end: f.get("end") });
    // Only this variant's fields travel, not the whole form.
    fields.current = f.entries();
    setWho(JSON.stringify(f.entries(NOT_AUDIENCE)));
  });
  const check = async () => {
    const form = new FormData();
    for (const [k, v] of fields.current) form.append(k, v);
    setBusy(true);
    const r = await audienceSizeAction(account, variant, form).catch(() => ({ ok: false as const, error: "The platform did not answer. Please try again." }));
    setBusy(false);
    setSize(r.ok ? { who, value: r.value } : { who, error: r.error });
  };
  const n = (x: number) => new Intl.NumberFormat(INTL_TAG[locale]).format(x);
  const now = size?.who === who ? size : null;
  const narrow = Boolean(now?.value && now.value.to < 50_000);
  const f = reachForecast({ ...money, currency, own: choices?.viewPrice ?? null, audience: now?.value?.to ?? null });
  const card = "space-y-1 rounded-lg border border-gray-200 bg-white p-3 text-sm";
  return (
    <div ref={box} data-live className="grid gap-3 sm:grid-cols-2">
      <div className={card} data-testid="audience-card">
        <p className="font-semibold text-gray-900">{t("Everyone who fits these settings")}</p>
        <div role="status">
          {now?.value && <p className="text-lg font-semibold text-gray-900">{t("{from}–{to} people", { from: n(now.value.from), to: n(now.value.to) })}</p>}
          {now?.value && <p className={narrow ? "text-amber-800" : "text-green-800"}>{narrow ? t("That is few: the ad may get expensive. Widen the place or remove interests.") : t("Enough for Meta to choose from.")}</p>}
          {now?.value === null && <p className="text-gray-600">{t("Meta does not show a number for these settings.")}</p>}
          {now?.error && <p className="text-red-700">{t(now.error)}</p>}
          {size && !now && <p className="text-amber-800">{t("The settings have changed. Count again.")}</p>}
        </div>
        {!now?.value && (
          <button type="button" onClick={check} disabled={busy} className="inline-flex items-center justify-center min-h-11 rounded-xl bg-white px-4 py-2 text-[15px] font-medium text-brand-700 ring-1 ring-brand-300 hover:bg-brand-50 disabled:opacity-50" data-testid="audience-size">
            {busy ? t("Counting…") : t("How many people is that?")}
          </button>
        )}
        <p className="text-xs text-gray-500">{t("Depends on the place, age, gender, interests and languages. The budget and the dates do not change it.")}</p>
      </div>
      <div className={card} data-testid="reach-forecast">
        <p className="flex flex-wrap items-center gap-2 font-semibold text-gray-900">{t("How many will see the ad")} <Badge tone="amber">{t("Rough forecast")}</Badge></p>
        {loading ? <p className="text-gray-600">{t("Counting…")}</p> : f.ok ? (
          <>
            <p className="text-lg font-semibold text-gray-900" aria-live="polite">{t("{from}–{to} people", { from: n(f.people.from), to: n(f.people.to) })}</p>
            <p className="text-gray-700">
              {t("For {money} in {n} days: about {from}–{to} views, some people see the ad more than once.", { money: fmtMoney(f.spend, currency), n: f.days, from: n(f.views.from), to: n(f.views.to) })}
              {f.open && ` ${t("No end date is set, so this is for 30 days.")}`}
            </p>
            <p className="text-xs text-gray-500">
              {(f.own ? t("Counted from what your ads cost in the last 90 days: {from}–{to} for 1000 views.", { from: fmtMoney(f.price.from, currency), to: fmtMoney(f.price.to, currency) }) : t("Counted from the usual price in the US: {from}–{to} for 1000 views. When your own ads have run for a while, your price is used.", { from: fmtMoney(f.price.from, currency), to: fmtMoney(f.price.to, currency) }))}{" "}
              {t("This is our own count, not a promise from Meta: the real number depends on the goal, the picture and the season.")}
            </p>
          </>
        ) : (
          <p className="text-gray-600">{t(NEED[f.need])}</p>
        )}
      </div>
    </div>
  );
}

const NEED = {
  budget: tk("Set the budget, and the forecast appears here."),
  end: tk("Set the end date, and the forecast appears here."),
  price: tk("The forecast appears after your first ads: the usual price in your currency is not known yet."),
} as const;

/** Interests, own audiences, excluded places, how strictly to follow them, and the ad's legal category. */
export function MetaAudienceFields({ account, variant, options: o, open, currency }: Props & { open: boolean; currency: string | null }) {
  const t = useT();
  const name = (f: string) => vName(account, variant, f);
  const { choices, error, loading } = useChoices(account);
  const audiences = choices?.audiences ?? [];
  return (
    <>
      <details open={open} className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm" data-testid="meta-audience">
        <summary className="cursor-pointer font-medium text-gray-700">{t("Interests and own audiences: who exactly to look for, whom to leave out")}</summary>
        <div className="mt-3 space-y-4">
          <Interests account={account} field={name("interest")} start={o.interests} placeholder={t("Type a word: construction, home improvement…")} none={t("Meta has no such interest. Try a simpler word.")} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Audiences title={t("Show only to these audiences")} help="include" hint={t("For example people who were on your website, or people similar to your customers.")} field={name("audience_in")} start={o.include} list={audiences} />
            <Audiences title={t("Do not show to these audiences")} help="exclude" hint={t("For example those who already bought.")} field={name("audience_out")} start={o.exclude} list={audiences} />
          </div>
          {!loading && !error && audiences.length === 0 && (
            <p className="text-xs text-gray-500">
              {t("No own audiences in this ad account yet.")}{" "}
              <a href="https://business.facebook.com/adsmanager/audiences" target="_blank" rel="noopener noreferrer" className="font-medium text-brand-700 underline">{t("Create one in Meta Audiences")}</a>
            </p>
          )}
          {error && <p className="text-xs text-red-700">{t(error)}</p>}
          <div>
            <FieldName help="places_out" htmlFor={name("places_out")} note={t("(optional)")}>{t("Where not to show")}</FieldName>
            <textarea id={name("places_out")} name={name("places_out")} rows={2} maxLength={4000} defaultValue={o.excludePlaces.join("\n")} placeholder={"San Diego, CA\n93535"} className={input} />
            <span className="mt-1 block text-xs text-gray-500">{t("Cities, ZIP codes or states, one per line. A city is left out together with about 10 miles around it.")}</span>
          </div>
          <fieldset>
            <legend><FieldName help="widen">{t("How strictly to follow these settings")}</FieldName></legend>
            <div className="mt-1 space-y-1">
              <label className="flex items-start gap-2"><input type="radio" name={name("widen")} value="0" defaultChecked={!o.widen} className="mt-1" /> <span>{t("Exactly: only the people I described")}</span></label>
              <label className="flex items-start gap-2"><input type="radio" name={name("widen")} value="1" defaultChecked={o.widen} className="mt-1" /> <span>{t("As a hint: Meta may show it to others when it expects a cheaper result (Advantage+). The place stays yours.")}</span></label>
            </div>
          </fieldset>
          <div>
            <FieldName help="category" htmlFor={name("category")}>{t("Is the ad about loans, insurance, jobs or housing?")}</FieldName>
            <select id={name("category")} name={name("category")} defaultValue={o.category} className={input}>
              {Object.entries(META_CATEGORIES).map(([id, text]) => <option key={id} value={id}>{t(text)}</option>)}
            </select>
            <span className="mt-1 block text-xs text-gray-500">{t("US rule: such ads must be declared, and Meta limits their audience.")}</span>
          </div>
        </div>
      </details>
      <PeopleCheck account={account} variant={variant} currency={currency} />
    </>
  );
}
