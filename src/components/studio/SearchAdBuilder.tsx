"use client";

import { useEffect, useState, useTransition } from "react";
import { changeSearchAdAction, checkSearchAdAction, createSearchAdAction, draftSearchAdAction, ownClickPriceAction, type WhereForm } from "@/app/app/search-ads/actions";
import { useAboutBing, useT } from "@/components/I18nProvider";
import { Rich } from "@/components/Rich";
import { Card, Notice } from "@/components/ui";
import { fmtMoney } from "@/lib/format";
import { SEARCH_GOAL } from "@/lib/help/searchAds";
import { AREA_IDS, AREAS } from "@/lib/studio/platforms";
import { LIMITS, SEARCH_GOALS, SEARCH_LANGUAGES, ownPhrases, searchOutcome, type MatchType, type Problem, type SearchGoal, type SearchLanguage } from "@/lib/studio/searchAds";
import { WEEKDAYS } from "@/lib/studio/targeting";
import { DEFAULT_FINE, readFine } from "@/lib/studio/searchFine";
import type { OwnPrice, TradeId } from "@/lib/studio/clickPrice";
import { dropKeywords, type Fix } from "@/lib/studio/adCheck";
import type { FilledForm } from "@/lib/studio/searchForm";
import type { AdCheck } from "@/server/studio/adCheck";
import { AdFindings } from "./AdFindings";
import { PlacesFound } from "./PlacesFound";
import { ClickPrice } from "./ClickPrice";
import { MoneyInput } from "./MoneyInput";
import { PaymentCheck } from "./PaymentCheck";
import { SearchFineFields, SearchName, type FineForm } from "./SearchFineFields";

// The same form for Google and Bing (then inside <AboutBing>).
// Two steps on one page: what, where and how much → the assistant's words and texts, all editable →
// "Create, switched off". An ad that exists opens the same form filled in: to change it or to copy it.
// Before anything is saved the words, places and page are checked against each other. The server reads and checks everything again.

const input = "mt-1 block w-full rounded-xl border border-gray-300 min-h-11 px-3 py-2 text-[15px]";
const primary = "inline-flex min-h-11 items-center justify-center rounded-xl bg-brand-600 px-5 py-2 text-[15px] font-semibold text-white hover:bg-brand-700 disabled:opacity-50";
const HOURS = Array.from({ length: 25 }, (_, h) => h);
const TONE = { info: "text-gray-700", good: "text-green-800", warn: "text-amber-800" } as const;
const MARK = { info: "•", good: "✓", warn: "!" } as const;

/** One group while it is edited: every list is a text box, one item per line. */
interface GroupText {
  id: number;
  /** The group in Google, when an ad is changed. */
  ref?: string | null;
  name: string;
  about: string;
  keywords: string;
  headlines: string;
  descriptions: string;
}
const rows = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);

/** How many lines there are and which are too long for Google. */
function LineCheck({ value, max, chars }: { value: string; max: number; chars: number }) {
  const t = useT();
  const list = rows(value);
  const long = list.filter((x) => x.length > chars);
  return (
    <span className="mt-1 block space-y-0.5 text-xs">
      <span className={`block ${list.length > max ? "text-amber-800" : "text-gray-500"}`}>{t("{n} of {max} lines, up to {chars} characters each", { n: list.length, max, chars })}</span>
      {long.map((x) => <span key={x} className="block text-amber-800">{t("Too long, {n} characters: {text}", { n: x.length, text: x })}</span>)}
    </span>
  );
}

/** Roughly how the ad looks in Google. */
function Preview({ link, group, callouts, phone }: { link: string; group: GroupText; callouts: string[]; phone: string }) {
  const t = useT();
  const host = link.replace(/^https?:\/\//i, "").replace(/^www\./i, "").split(/[/?#]/)[0];
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4 text-sm" data-testid="search-preview">
      <p className="mb-2 text-xs text-gray-500">{t("Roughly how it looks in Google")}</p>
      <p className="text-xs"><span className="font-semibold text-gray-900">{t("Sponsored")}</span> <span className="text-gray-600">· {host}</span></p>
      <p className="mt-1 text-lg leading-snug text-brand-700">{rows(group.headlines).slice(0, 3).join(" | ") || "…"}</p>
      <p className="mt-1 text-gray-700">{rows(group.descriptions).slice(0, 2).join(" ")}</p>
      {callouts.length > 0 && <p className="mt-1 text-gray-600">{callouts.slice(0, 4).join(" · ")}</p>}
      {phone.trim() && <p className="mt-1 font-medium text-brand-700">☎ {phone}</p>}
    </div>
  );
}

export function SearchAdBuilder({
  accounts,
  company,
  website,
  ai,
  today,
  start,
  filled,
}: {
  accounts: { id: string; name: string; externalId: string; currency: string | null }[];
  company: string;
  website: string;
  ai: { id: string; label: string }[];
  today: string;
  start: { goal: SearchGoal; trade: TradeId; area: string; places: string; radius: string };
  /** An ad that exists. edit: saved into the same ad; copy: a new one. */
  filled?: { mode: "edit" | "copy"; campaign: string; stamp: string; form: FilledForm };
}) {
  const t = useT();
  const bing = useAboutBing();
  const was = filled?.form;
  const editing = filled?.mode === "edit";
  const [account, setAccount] = useState(accounts[0]!.id);
  const [link, setLink] = useState(was?.link ?? website);
  const [what, setWhat] = useState("");
  const [own, setOwnText] = useState("");
  const [left, setLeft] = useState<string[]>([]);
  const [goal, setGoal] = useState<SearchGoal>(was?.goal ?? start.goal);
  const [phone, setPhone] = useState(was?.phone ?? "");
  const [language, setLanguage] = useState<SearchLanguage>("en");
  const [provider, setProvider] = useState(ai[0]?.id ?? "");
  const [where, setWhere] = useState<WhereForm>(was?.where ?? { area: start.area, places: start.places, radius: start.radius, hours: false, days: [1, 2, 3, 4, 5], fromHour: 8, toHour: 18 });
  const [budget, setBudget] = useState(was?.budget ?? "");
  const [maxClick, setMaxClick] = useState(was?.maxClick ?? "");
  const [end, setEnd] = useState(was?.end ?? "");
  const [groups, setGroups] = useState<GroupText[] | null>(was ? was.groups.map((g, id) => ({ ...g, id, about: "" })) : null);
  const [match, setMatch] = useState<MatchType>(was?.match ?? "PHRASE");
  const [negatives, setNegatives] = useState(was?.negatives ?? "");
  const [callouts, setCallouts] = useState(was?.callouts ?? "");
  const [fine, setFine] = useState<FineForm>(was ? { ...was.fine, exclude: was.fine.exclude.join("\n"), resultPrice: was.fine.resultPrice ? String(was.fine.resultPrice) : "" } : { ...DEFAULT_FINE, exclude: "", resultPrice: "" });
  const [trade, setTrade] = useState<TradeId>(start.trade);
  const [tradePicked, setTradePicked] = useState(false);
  const [ownPrice, setOwnPrice] = useState<{ account: string; price: OwnPrice | null } | null>(null);
  const [pageRead, setPageRead] = useState(true);
  const [problem, setProblem] = useState<(Problem & { at: "draft" | "create" }) | null>(null);
  const [drafting, startDraft] = useTransition();
  const [creating, startCreate] = useTransition();
  const [check, setCheck] = useState<{ result: AdCheck; fixed: number[] } | null>(null);
  const [checking, startCheck] = useTransition();

  useEffect(() => {
    // The price calculator stands on Google's prices.
    if (bing) return;
    let on = true;
    ownClickPriceAction(account)
      .then((price) => on && setOwnPrice({ account, price }))
      .catch(() => undefined); // the forecast then stands on the published prices
    return () => {
      on = false;
    };
  }, [account, bing]);

  const acc = accounts.find((a) => a.id === account)!;
  const set = (patch: Partial<WhereForm>) => setWhere((w) => ({ ...w, ...patch }));
  const edit = (id: number, patch: Partial<GroupText>) => setGroups((g) => g!.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  const broken = (at: "draft" | "create", p?: Problem) => setProblem({ ...(p ?? { text: "Something went wrong. Please try again." }), at });
  const num = (s: string) => Number(s.replace(",", ".")) || 0;
  const typed = ownPhrases(own);
  const looksLikeList = !own.trim() && ownPhrases(what).phrases.length >= 4;
  const read = readFine(fine);
  const outcome = searchOutcome({ goal, budget: num(budget), maxClick: num(maxClick), hours: where.hours, phone: Boolean(phone.trim()), fine: read.ok ? read.value : undefined, bing });

  const draft = () =>
    startDraft(async () => {
      setProblem(null);
      try {
        const r = await draftSearchAdAction({ link, what, own, goal, language, provider, where });
        if (!r.ok) return broken("draft", r.problem);
        setCheck(null);
        setGroups(r.draft.groups.map((g, id) => ({ id, name: g.name, about: g.about, keywords: g.keywords.join("\n"), headlines: g.headlines.join("\n"), descriptions: g.descriptions.join("\n") })));
        setNegatives(r.draft.negatives.join("\n"));
        setCallouts(r.draft.callouts.join("\n"));
        if (r.draft.trade && !tradePicked) setTrade(r.draft.trade);
        setPageRead(r.pageRead);
        setLeft(r.draft.left ?? []);
        if (r.phone) setPhone((p) => p || r.phone!);
      } catch {
        broken("draft");
      }
    });

  const request = () => ({ account, link, goal, phone, budget, end, where, plan: { groups, match, negatives, callouts, maxClick, fine } });
  /** What the check looks at: while it is as it was in the ad, saving a new budget needs no check. */
  const meaning = (x: { link: string; where: WhereForm; groups: GroupText[] | FilledForm["groups"] | null }) => JSON.stringify([x.link, x.where.area, x.where.places, x.groups?.map((g) => [g.keywords, g.headlines, g.descriptions])]);
  const unchanged = editing && was ? meaning(was) === meaning({ link, where, groups }) : false;

  const save = async () => {
    // On success the action opens the page with the ads.
    const r = editing ? await changeSearchAdAction({ ...request(), campaign: filled!.campaign, stamp: filled!.stamp }) : await createSearchAdAction(request());
    if (r && !r.ok) broken("create", r.problem);
  };
  /** The check; true: nothing to say, the ad can be saved at once. */
  const look = async (): Promise<boolean> => {
    setCheck(null);
    try {
      const r = await checkSearchAdAction({ ...request(), provider });
      if (!r.ok) {
        broken("create", r.problem);
        return false;
      }
      setCheck({ result: r.check, fixed: [] });
      return r.check.findings.length === 0 && r.check.ai !== "failed";
    } catch {
      broken("create");
      return false;
    }
  };
  const onlyCheck = () => startCheck(async () => { setProblem(null); await look(); });
  const create = () => {
    setProblem(null);
    if (check || unchanged) startCreate(save);
    else startCheck(async () => { if (await look()) startCreate(save); });
  };
  const repair = (fix: Fix, finding: number) => {
    if (fix.kind === "drop_keywords") setGroups((g) => g && dropKeywords(g, fix.items));
    // A second repair works on what the first one left: places already removed do not come back.
    if (fix.kind === "places") {
      const now = where.area === "custom" ? fix.items.filter((p) => rows(where.places).includes(p)) : [];
      set({ area: "custom", places: (now.length ? now : fix.items).join("\n") });
    }
    if (fix.kind === "link") setLink(fix.url);
    setCheck((c) => c && { ...c, fixed: [...c.fixed, finding] });
  };

  const error = (at: "draft" | "create") => problem?.at === at && <Notice tone="red">{t(problem.text, problem.vars)}</Notice>;

  return (
    <div className="space-y-5" data-testid="search-builder">
      <Card title={t(editing ? "1. Where and how much" : "1. What, where and how much")}>
        <div className="space-y-5">
          <PaymentCheck account={acc.id} platform={bing ? "microsoft_ads" : "google_ads"} externalId={acc.externalId} name={acc.name} />
          {accounts.length > 1 && (
            <div>
              <label htmlFor="s-account" className="text-sm font-medium text-gray-800">{t("Ad account")}</label>
              <select id="s-account" value={account} onChange={(e) => setAccount(e.target.value)} className={input}>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </div>
          )}
          <div className="grid gap-4 lg:grid-cols-2">
            <div>
              <SearchName help="site" htmlFor="s-link">{t("Page the ad opens")}</SearchName>
              <input id="s-link" value={link} onChange={(e) => setLink(e.target.value)} inputMode="url" maxLength={400} placeholder="your-site.com" className={input} />
            </div>
            {!editing && <div>
              <SearchName help="what" htmlFor="s-what" note={ai.length ? t("(optional)") : undefined}>{t("What to advertise")}</SearchName>
              <textarea id="s-what" rows={2} value={what} onChange={(e) => setWhat(e.target.value)} maxLength={1000} placeholder={start.goal === "calls" ? "AC repair, heating installation" : "contractor license exam prep"} className={input} />
              {ai.length > 0 && <span className="mt-1 block text-xs text-gray-500">{t("Empty: the assistant decides from your page.")}</span>}
              {looksLikeList && (
                <button type="button" onClick={() => { setOwnText(what); setWhat(""); }} className="mt-1 text-left text-sm font-medium text-brand-700 hover:underline">
                  {t("This looks like a list of searches. Move it to the field below")}
                </button>
              )}
            </div>}
          </div>

          {!editing && <div data-testid="search-own">
            <SearchName help="own" htmlFor="s-own" note={t("(optional)")}>{t("Your own searches: what people type in Google")}</SearchName>
            <textarea id="s-own" rows={7} value={own} onChange={(e) => setOwnText(e.target.value)} maxLength={10000} placeholder={start.goal === "calls" ? "ac repair near me\nheating installation cost" : "cslb practice test\ncontractor license exam prep"} className={input} />
            <span className="mt-1 block text-xs text-gray-500">{t("One per line or with commas, in any language. All of them go into the ad.")}</span>
            {typed.phrases.length > 0 && (
              <p className={`mt-1 text-sm ${typed.phrases.length > LIMITS.own ? "text-red-700" : "text-green-800"}`} aria-live="polite">
                {typed.phrases.length > LIMITS.own ? t("At most {n} phrases of your own.", { n: LIMITS.own }) : `✓ ${t("Phrases counted: {n}", { n: typed.phrases.length })}`}
              </p>
            )}
            {typed.long.length > 0 && <p className="mt-1 text-sm text-red-700">{t("Too long for Google (up to 10 words and 80 characters), will not be used: {list}", { list: typed.long.join("; ") })}</p>}
          </div>}

          <fieldset>
            <legend className="text-sm font-medium text-gray-800">{t("What should the ad bring?")}</legend>
            <div className="mt-1 space-y-2">
              {SEARCH_GOALS.filter((g) => !bing || g !== "conversions").map((g) => {
                const h = SEARCH_GOAL[g];
                return (
                  <label key={g} className="grid cursor-pointer gap-x-5 gap-y-2 rounded-lg bg-white px-3 py-3 text-sm ring-1 ring-gray-300 has-[:checked]:bg-brand-50 has-[:checked]:ring-brand-500 lg:grid-cols-[minmax(0,1fr)_minmax(0,3fr)]">
                    <span className="flex items-start gap-2 font-medium">
                      <input type="radio" name="s-goal" value={g} checked={goal === g} onChange={() => setGoal(g)} aria-label={t(h.label)} aria-describedby={`s-goal-${g}`} className="mt-1" />
                      {t(h.label)}
                    </span>
                    <span id={`s-goal-${g}`} className="block space-y-1 text-gray-700">
                      <span className="block">{t(h.what)}</span>
                      <span className="block"><span className="font-semibold text-brand-700">{t("Suits")}:</span> {t(h.fit)}</span>
                      <span className="block"><span className="font-semibold text-green-800">▲ {t("Raises")}:</span> {t(h.up)}</span>
                      <span className="block"><span className="font-semibold text-amber-800">▼ {t("Lowers")}:</span> {t(h.down)}</span>
                      <span className="block"><span className="font-semibold text-gray-900">{t("Needed")}:</span> {t(h.need)}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          <div className="grid gap-4 lg:grid-cols-2">
            <div>
              <SearchName help="where" htmlFor="s-area">{t("Where to show")}</SearchName>
              <select id="s-area" value={where.area} onChange={(e) => set({ area: e.target.value })} className={input}>
                {AREA_IDS.map((id) => <option key={id} value={id}>{t(AREAS[id].label)}</option>)}
                <option value="custom">{t("Other places: type cities, ZIP codes, states…")}</option>
              </select>
              {where.area !== "custom" && (
                <button type="button" onClick={() => set({ area: "custom" })} className="mt-1 text-sm font-medium text-brand-700 hover:underline">{t("Choose my own states, cities or ZIP codes")}</button>
              )}
              {where.area === "custom" && (
                <>
                  <textarea aria-label={t("Places, one per line")} rows={3} maxLength={4000} value={where.places} onChange={(e) => set({ places: e.target.value })} placeholder={"Glendale, CA\n90028\nNevada"} className={input} />
                  <span className="mt-1 block text-xs text-gray-500">{t("One per line. Write a city with its state: “Glendale, CA”.")}</span>
                  <PlacesFound account={account} where={where} />
                </>
              )}
              {(where.area === "custom" || where.area === "la_radius") && (
                <label className="mt-2 flex items-center gap-2 text-sm text-gray-700">
                  {t("Radius around the city, miles")}
                  <input type="number" min={1} max={50} value={where.radius} onChange={(e) => set({ radius: e.target.value })} className="w-20 rounded-lg border border-gray-300 px-2 py-2 text-sm" />
                </label>
              )}
            </div>
            <div>
              <SearchName help="phone" htmlFor="s-phone" note={goal === "calls" ? undefined : t("(optional)")}>{t("Phone")}</SearchName>
              <input id="s-phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={30} placeholder="+1 213 555 0100" className={input} />
            </div>
            <div>
              <SearchName help="budget" htmlFor="s-budget">{t("Budget per day")}</SearchName>
              <MoneyInput id="s-budget" currency={acc.currency} min={1} value={budget} onChange={(e) => setBudget(e.target.value)} placeholder="20" className="mt-1" />
            </div>
            {goal !== "conversions" && (
              <div>
                <SearchName help="maxClick" htmlFor="s-click" note={t("(optional)")}>{t("The most to pay for one click")}</SearchName>
                <MoneyInput id="s-click" currency={acc.currency} min={0.01} value={maxClick} onChange={(e) => setMaxClick(e.target.value)} placeholder={num(budget) > 0 ? String(Math.round((num(budget) / 5) * 100) / 100) : "4"} className="mt-1" />
              </div>
            )}
          </div>

          <fieldset>
            <legend><SearchName help="hours">{t("When to show")}</SearchName></legend>
            <div className="mt-1 flex flex-wrap gap-4 text-sm">
              <label className="flex items-center gap-1.5"><input type="radio" name="s-hours" checked={!where.hours} onChange={() => set({ hours: false })} /> {t("All the time")}</label>
              <label className="flex items-center gap-1.5"><input type="radio" name="s-hours" checked={where.hours} onChange={() => set({ hours: true })} /> {t("Only on these days and hours")}</label>
            </div>
            {where.hours && (
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                {WEEKDAYS.map(([d, label]) => (
                  <label key={d} className="flex items-center gap-1">
                    <input type="checkbox" checked={where.days.includes(d)} onChange={(e) => set({ days: e.target.checked ? [...where.days, d] : where.days.filter((x) => x !== d) })} /> {t(label)}
                  </label>
                ))}
                <span className="flex items-center gap-2">
                  <select aria-label={t("From hour")} value={where.fromHour} onChange={(e) => set({ fromHour: Number(e.target.value) })} className="rounded-lg border border-gray-300 px-2 py-2">{HOURS.slice(0, 24).map((h) => <option key={h} value={h}>{h}:00</option>)}</select>
                  –
                  <select aria-label={t("To hour")} value={where.toHour} onChange={(e) => set({ toHour: Number(e.target.value) })} className="rounded-lg border border-gray-300 px-2 py-2">{HOURS.slice(1).map((h) => <option key={h} value={h}>{h}:00</option>)}</select>
                </span>
              </div>
            )}
          </fieldset>

          <div className="grid gap-4 lg:grid-cols-3">
            {ai.length > 0 && !editing && (
              <div>
                <SearchName help="language" htmlFor="s-lang">{t("Language of the ad")}</SearchName>
                <select id="s-lang" value={language} onChange={(e) => setLanguage(e.target.value as SearchLanguage)} className={input}>
                  {(Object.keys(SEARCH_LANGUAGES) as SearchLanguage[]).map((l) => <option key={l} value={l}>{t(SEARCH_LANGUAGES[l])}</option>)}
                </select>
              </div>
            )}
            {ai.length > 1 && (
              <div>
                <label htmlFor="s-ai" className="text-sm font-medium text-gray-800">{t("Who writes")}</label>
                <select id="s-ai" value={provider} onChange={(e) => setProvider(e.target.value)} className={input}>
                  {ai.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                </select>
              </div>
            )}
            <div>
              <label htmlFor="s-end" className="text-sm font-medium text-gray-800">{t("Last day")} <span className="font-normal text-gray-500">{t("(optional)")}</span></label>
              <input id="s-end" type="date" min={today} value={end} onChange={(e) => setEnd(e.target.value)} className={input} />
            </div>
          </div>

          <fieldset>
            <legend><SearchName help="match">{t("How close a search must be")}</SearchName></legend>
            <div className="mt-1 flex flex-wrap gap-4 text-sm">
              <label className="flex items-center gap-1.5"><input type="radio" name="s-match" checked={match === "PHRASE"} onChange={() => setMatch("PHRASE")} /> {t("Same meaning (recommended)")}</label>
              <label className="flex items-center gap-1.5"><input type="radio" name="s-match" checked={match === "EXACT"} onChange={() => setMatch("EXACT")} /> {t("Only these phrases")}</label>
            </div>
          </fieldset>

          <SearchFineFields account={account} currency={acc.currency} goal={goal} fine={fine} set={(patch) => setFine((f) => ({ ...f, ...patch }))} />

          {!bing && <ClickPrice
            x={{ trade, own: ownPrice?.account === account ? ownPrice.price : null, goal, match, area: where.area, hours: where.hours, fine: read.ok ? read.value : DEFAULT_FINE, maxClick: num(maxClick), budget: num(budget) }}
            currency={acc.currency}
            onTrade={(id) => { setTrade(id); setTradePicked(true); }}
          />}

          <div className="rounded-lg border border-brand-300 bg-brand-50 p-3 text-sm" data-testid="search-outcome">
            <p className="font-semibold text-gray-900">{t("What these settings lead to")}</p>
            <ul className="mt-1 space-y-1" aria-live="polite">
              {outcome.map((l) => (
                <li key={l.text} className={`flex gap-2 ${TONE[l.tone]}`}>
                  <span aria-hidden className="w-3 shrink-0 text-center font-semibold">{MARK[l.tone]}</span>
                  <span>{t(l.text, { ...l.vars, ...Object.fromEntries(Object.entries(l.money ?? {}).map(([k, v]) => [k, fmtMoney(v, acc.currency)])) })}</span>
                </li>
              ))}
            </ul>
          </div>

          {ai.length === 0 && !editing && (
            <Notice tone="blue">
              <Rich text={t("With an AI connected, the assistant reads your page and writes everything itself: [connect it once](/app/assistant), Gemini lets you begin for free. Without AI you get a simple draft in English from what you typed above.")} />
            </Notice>
          )}
          {error("draft")}
          {!editing && <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={draft} disabled={drafting || creating} aria-busy={drafting} className={primary} data-testid="search-draft">
              {drafting ? t("Reading your page and writing…") : groups ? t("Suggest again") : t("Suggest words and texts")}
            </button>
            <span className="text-sm text-gray-600">
              {groups ? t("This replaces the words and texts below, your changes too.") : ai.length > 0 ? t("Takes up to a minute. Your AI account pays for it, usually a few cents. Nothing goes to Google yet.") : t("Nothing goes to Google yet.")}
            </span>
          </div>}
        </div>
      </Card>

      {groups && (
        <Card title={t("2. Check the words and texts")}>
          <div className="space-y-6" data-testid="search-review">
            {!pageRead && <Notice tone="amber">{t("The page did not open for the assistant, so the texts are written without it. Check the address and every fact.")}</Notice>}
            {left.length > 0 && <Notice tone="amber">{t("There was no room for these phrases of yours: {list}. One group holds up to 30.", { list: left.join("; ") })}</Notice>}
            <p className="text-sm text-gray-700">{t("Change anything you like, one item per line. Check above all that every promise in the texts is true: Google and customers hold you to it.")}</p>
            {groups.map((g, i) => (
              <section key={g.id} className="space-y-4 rounded-xl border border-gray-200 bg-gray-50/60 p-3 sm:p-4" data-testid="search-group">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <label className="min-w-0 flex-1 text-sm font-medium text-gray-800">
                    {t("Group {n}", { n: i + 1 })}
                    <input value={g.name} onChange={(e) => edit(g.id, { name: e.target.value })} maxLength={80} className={input} />
                  </label>
                  {groups.length > 1 && <button type="button" onClick={() => setGroups(groups.filter((x) => x.id !== g.id))} className="py-2 text-sm font-medium text-red-700 hover:underline">{t("Remove this group")}</button>}
                </div>
                {g.about && <p className="text-sm text-gray-700">{g.about}</p>}
                <div className="grid gap-4 lg:grid-cols-2">
                  <div>
                    <SearchName help="keywords" htmlFor={`s-k${g.id}`}>{t("What people type")}</SearchName>
                    <textarea id={`s-k${g.id}`} rows={10} value={g.keywords} onChange={(e) => edit(g.id, { keywords: e.target.value })} className={input} />
                    <LineCheck value={g.keywords} max={LIMITS.keywords} chars={LIMITS.keywordChars} />
                  </div>
                  <div>
                    <SearchName help="headlines" htmlFor={`s-h${g.id}`}>{t("Headlines")}</SearchName>
                    <textarea id={`s-h${g.id}`} rows={10} value={g.headlines} onChange={(e) => edit(g.id, { headlines: e.target.value })} className={input} />
                    <LineCheck value={g.headlines} max={LIMITS.headlines} chars={LIMITS.headlineChars} />
                  </div>
                  <div>
                    <SearchName help="descriptions" htmlFor={`s-d${g.id}`}>{t("Descriptions")}</SearchName>
                    <textarea id={`s-d${g.id}`} rows={6} value={g.descriptions} onChange={(e) => edit(g.id, { descriptions: e.target.value })} className={input} />
                    <LineCheck value={g.descriptions} max={LIMITS.descriptions} chars={LIMITS.descriptionChars} />
                  </div>
                  <Preview link={link} group={g} callouts={rows(callouts)} phone={phone} />
                </div>
              </section>
            ))}
            {groups.length < LIMITS.groups && (
              <button
                type="button"
                onClick={() => setGroups([...groups, { id: Math.max(...groups.map((g) => g.id)) + 1, name: "", about: "", keywords: "", headlines: company.length <= LIMITS.headlineChars ? company : "", descriptions: "" }])}
                className="text-sm font-medium text-brand-700 hover:underline"
              >
                {t("+ one more group (another service)")}
              </button>
            )}
            <div className="grid gap-4 lg:grid-cols-2">
              <div>
                <SearchName help="negatives" htmlFor="s-neg">{t("Stop words: do not show the ad")}</SearchName>
                <textarea id="s-neg" rows={8} value={negatives} onChange={(e) => setNegatives(e.target.value)} className={input} />
                <LineCheck value={negatives} max={LIMITS.negatives} chars={LIMITS.keywordChars} />
              </div>
              <div>
                <SearchName help="callouts" htmlFor="s-call" note={t("(optional)")}>{t("Short advantages")}</SearchName>
                <textarea id="s-call" rows={8} value={callouts} onChange={(e) => setCallouts(e.target.value)} className={input} />
                <LineCheck value={callouts} max={LIMITS.callouts} chars={LIMITS.calloutChars} />
              </div>
            </div>
            {check && <AdFindings check={check.result} fixed={check.fixed} onFix={repair} />}
            {error("create")}
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" onClick={create} disabled={creating || drafting || checking} aria-busy={creating || checking} className={primary} data-testid="search-create">
                {creating ? t("Saving…") : checking ? t("Checking words, places and the page…") : editing ? t("Save the changes") : t("Create the ad, switched off")}
              </button>
              {(editing || check) && (
                <button type="button" onClick={onlyCheck} disabled={creating || drafting || checking} className="inline-flex items-center justify-center min-h-11 rounded-xl px-4 py-2 text-[15px] font-semibold text-gray-800 ring-1 ring-gray-300 hover:bg-gray-50 disabled:opacity-50" data-testid="search-check">
                  {check ? t("Check again") : t("Only check")}
                </button>
              )}
              <span className="text-sm text-gray-600">{editing ? t("The changes go to Google at once. New texts are checked by Google again.") : t("Nothing is spent until you press Switch on. Google takes the money from the card in your ad account.")}</span>
            </div>
            {!check && !unchanged && <p className="text-sm text-gray-600">{ai.length > 0 ? t("First the assistant checks that the words, the places and the page fit together: up to a minute, a few cents from your AI account.") : t("First it is checked that the words, the places and the page fit together.")}</p>}
          </div>
        </Card>
      )}
    </div>
  );
}
