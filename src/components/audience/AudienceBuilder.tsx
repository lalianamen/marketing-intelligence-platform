"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { createKitAction, prepareKitAction, toTelegramAction } from "@/app/app/audience/actions";
import { useT } from "@/components/I18nProvider";
import { Rich } from "@/components/Rich";
import { Badge, Button, Card, Notice } from "@/components/ui";
import { MoneyInput } from "@/components/studio/MoneyInput";
import { PaymentCheck } from "@/components/studio/PaymentCheck";
import { fmtMoney } from "@/lib/format";
import { aboutBing } from "@/lib/i18n";
import { META_CATEGORIES, type MetaCategory, type Named } from "@/lib/studio/adOptions";
import { AUDIENCE_IDS, AUDIENCES, FEED, firstPlace, KIT_CHANNELS, type Kit, type KitChannel, type KitForm, type KitGoal, splitBudget } from "@/lib/studio/audience";
import { forecastClick } from "@/lib/studio/clickPrice";
import { LIMITS, type Problem, SEARCH_LANGUAGES, type SearchLanguage } from "@/lib/studio/searchAds";
import { DEFAULT_FINE } from "@/lib/studio/searchFine";

// Two steps on one page: who, where and what → ready ads by channel, all editable, and one button
// that makes the ticked ones switched off. The server reads and checks everything again.

const input = "mt-1 block min-h-11 w-full rounded-xl border border-gray-300 bg-white px-3 py-2 text-[15px]";
const label = "block text-sm font-medium text-gray-800";
const second = "inline-flex min-h-11 items-center justify-center rounded-xl bg-white px-4 py-2 text-[15px] font-semibold text-gray-800 ring-1 ring-gray-300 hover:bg-gray-50 disabled:opacity-50";
const NAME: Record<KitChannel, string> = { google_ads: "Google", microsoft_ads: "Bing", meta_ads: "Facebook + Instagram" };

interface Account {
  id: string;
  channel: KitChannel;
  name: string;
  externalId: string;
  currency: string | null;
}
interface Props {
  company: string;
  website: string;
  goal: KitGoal;
  today: string;
  hasAi: boolean;
  accounts: Account[];
  files: { id: string; name: string; kind: "image" | "video"; url: string | null }[];
  /** What the Telegram section holds now: pressing the button replaces it. */
  telegramText: string;
  /** Channels whose ad from the saved texts is already made: not ticked again. */
  made: string[];
  saved: { form: KitForm; kit: Kit } | null;
}

export function AudienceBuilder({ company, website, goal, today, hasAi, accounts, files, telegramText, made, saved }: Props) {
  const t = useT();
  const [form, setForm] = useState<KitForm>(saved?.form ?? { audience: "contractors", own: "", places: "", radius: "15", what: "", link: website, phone: "", goal, language: "en" });
  const [ready, setReady] = useState(saved ? { ...saved, n: 0 } : null);
  const [error, setError] = useState("");
  const [busy, start] = useTransition();
  const set = (patch: Partial<KitForm>) => setForm((f) => ({ ...f, ...patch }));

  const prepare = () =>
    start(async () => {
      setError("");
      try {
        const r = await prepareKitAction(form);
        if (!r.ok) return setError(r.error);
        setForm(r.form);
        setReady((old) => ({ form: r.form, kit: r.kit, n: (old?.n ?? 0) + 1 }));
      } catch {
        setError("Something went wrong. Please try again.");
      }
    });
  const changed = ready !== null && (["audience", "own", "places", "radius", "what", "link", "goal", "language"] as const).some((k) => form[k] !== ready.form[k]);

  const chip = "flex min-h-11 cursor-pointer items-center rounded-xl px-3.5 py-2 text-[15px] font-medium text-gray-800 ring-1 ring-gray-300 hover:bg-gray-50 has-[:checked]:bg-brand-50 has-[:checked]:ring-2 has-[:checked]:ring-brand-500 has-[:focus-visible]:outline-2";
  return (
    <div className="space-y-5" data-testid="audience-builder">
      <Card title={t("1. Who, where and what")}>
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            prepare();
          }}
        >
          <fieldset>
            <legend className={label}>{t("Who do you want to reach?")}</legend>
            <div className="mt-2 flex flex-wrap gap-2">
              {[...AUDIENCE_IDS, "own" as const].map((id) => (
                <label key={id} className={chip}>
                  <input type="radio" name="a-who" className="sr-only" checked={form.audience === id} onChange={() => set({ audience: id })} />
                  {id === "own" ? t("Others: I will write") : t(AUDIENCES[id].label)}
                </label>
              ))}
            </div>
            {form.audience === "own" && (
              <input aria-label={t("Who exactly")} value={form.own} onChange={(e) => set({ own: e.target.value })} maxLength={120} placeholder={t("for example: owners of beauty salons")} className={`${input} mt-2`} />
            )}
          </fieldset>
          <div className="grid gap-4 lg:grid-cols-2">
            <label className={label}>
              {t("City or cities")} <span className="font-normal text-gray-500">{t("(one per line)")}</span>
              <textarea rows={2} value={form.places} onChange={(e) => set({ places: e.target.value })} maxLength={4000} placeholder="Glendale, CA" className={input} data-testid="a-places" />
              <span className="mt-1 flex items-center gap-2 text-sm font-normal text-gray-600">
                {t("and around it, miles:")}
                <input type="number" min={1} max={50} aria-label={t("Radius in miles")} value={form.radius} onChange={(e) => set({ radius: e.target.value })} className="w-20 rounded-lg border border-gray-300 px-2 py-2" />
              </span>
            </label>
            <label className={label}>
              {t("What do you offer them?")} {hasAi && <span className="font-normal text-gray-500">{t("(optional)")}</span>}
              <textarea rows={2} value={form.what} onChange={(e) => set({ what: e.target.value })} maxLength={600} placeholder={t("AC and heating installation on their projects")} className={input} data-testid="a-what" />
              {hasAi && <span className="mt-1 block text-sm font-normal text-gray-600">{t("Leave it empty, and the assistant takes it from your site.")}</span>}
            </label>
          </div>
          <details className="rounded-xl border border-gray-200 px-3 text-sm" open={!form.link}>
            <summary className="flex min-h-11 cursor-pointer items-center font-medium text-gray-700">{t("Site, goal and language")}: {form.link || "…"}, {t(form.goal === "calls" ? "Phone calls" : "Visits to my website")}, {t(SEARCH_LANGUAGES[form.language])}</summary>
            <div className="grid gap-4 pb-3 lg:grid-cols-3">
              <label className={label}>{t("Page the ad opens")}<input value={form.link} onChange={(e) => set({ link: e.target.value })} inputMode="url" maxLength={400} placeholder="your-site.com" className={input} /></label>
              <label className={label}>
                {t("What should the ad bring?")}
                <select value={form.goal} onChange={(e) => set({ goal: e.target.value as KitGoal })} className={input}>
                  <option value="calls">{t("Phone calls")}</option>
                  <option value="traffic">{t("Visits to my website")}</option>
                </select>
              </label>
              {hasAi && (
                <label className={label}>
                  {t("Language of the ad")}
                  <select value={form.language} onChange={(e) => set({ language: e.target.value as SearchLanguage })} className={input}>
                    {(Object.keys(SEARCH_LANGUAGES) as SearchLanguage[]).map((l) => <option key={l} value={l}>{t(SEARCH_LANGUAGES[l])}</option>)}
                  </select>
                </label>
              )}
            </div>
          </details>
          {!hasAi && <Notice tone="blue"><Rich text={t("With an AI connected, the assistant reads your site and writes everything itself: [connect it once](/app/assistant), Gemini lets you begin for free. Without AI you get simple English texts from what you typed.")} /></Notice>}
          {error && <Notice tone="red">{t(error)}</Notice>}
          <div className="flex flex-wrap items-center gap-3">
            <Button disabled={busy}>{busy ? t("Reading your site and writing…") : ready ? t("Prepare again") : t("Prepare the ads")}</Button>
            <span className="text-sm text-gray-600">{ready ? t("This replaces the texts below.") : hasAi ? t("Takes up to a minute. Your AI account pays for it, usually a few cents.") : t("Nothing goes to the ad platforms yet.")}</span>
          </div>
        </form>
      </Card>
      {ready && (changed ? (
        <Notice tone="amber">{t("You changed the choice above. Press “Prepare again”, so that the words and texts match it.")}</Notice>
      ) : (
        <Ready key={ready.n} form={ready.form} kit={ready.kit} {...{ company, today, accounts, files, telegramText }} made={ready.n === 0 ? made : []} />
      ))}
    </div>
  );
}

/** One group of search words while it is edited: one item per line. */
interface GroupText {
  name: string;
  about: string;
  keywords: string;
  headlines: string;
  descriptions: string;
}
const rows = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);

function Ready({ form, kit, company, today, accounts, files, telegramText, made }: { form: KitForm; kit: Kit } & Pick<Props, "company" | "today" | "accounts" | "files" | "telegramText" | "made">) {
  const t = useT();
  const router = useRouter();
  const has = (c: KitChannel) => accounts.some((a) => a.channel === c) && (c === "meta_ads" ? kit.feed !== null : kit.search !== null);
  const [groups, setGroups] = useState<GroupText[]>(() => (kit.search?.groups ?? []).map((g) => ({ name: g.name, about: g.about, keywords: g.keywords.join("\n"), headlines: g.headlines.join("\n"), descriptions: g.descriptions.join("\n") })));
  const [negatives, setNegatives] = useState(kit.search?.negatives.join("\n") ?? "");
  const [callouts, setCallouts] = useState(kit.search?.callouts.join("\n") ?? "");
  const [headline, setHeadline] = useState(kit.feed?.headline ?? "");
  const [text, setText] = useState(kit.feed?.text ?? "");
  const [interests, setInterests] = useState<Named[]>(kit.feed?.interests ?? []);
  const [category, setCategory] = useState<MetaCategory>(kit.feed?.category ?? "NONE");
  const [mediaId, setMediaId] = useState("");
  const [message, setMessage] = useState(kit.telegram?.text ?? "");
  const [phone, setPhone] = useState(form.phone);
  const [end, setEnd] = useState("");
  const [total, setTotal] = useState("");
  const [own, setOwn] = useState<Partial<Record<KitChannel, string>>>({});
  const [picked, setPicked] = useState<Partial<Record<KitChannel, string>>>({});
  const [on, setOn] = useState<Record<KitChannel, boolean>>({ google_ads: has("google_ads") && !made.includes("google_ads"), microsoft_ads: has("microsoft_ads") && !made.includes("microsoft_ads"), meta_ads: has("meta_ads") && !made.includes("meta_ads") && files.length > 0 });
  const [results, setResults] = useState<Partial<Record<KitChannel, true | Problem>>>({});
  const [error, setError] = useState("");
  const [busy, start] = useTransition();

  const ticked = KIT_CHANNELS.filter((c) => on[c] && has(c));
  const split = splitBudget(Number(total.replace(",", ".")) || 0, ticked);
  const budget = (c: KitChannel) => own[c] ?? (split[c] ? String(split[c]) : "");
  const account = (c: KitChannel) => accounts.find((a) => a.id === picked[c]) ?? accounts.find((a) => a.channel === c)!;
  const sum = ticked.reduce((n, c) => n + (Number(budget(c).replace(",", ".")) || 0), 0);
  const currency = ticked[0] ? account(ticked[0]).currency : (accounts[0]?.currency ?? null);
  const oneCurrency = ticked.every((c) => account(c).currency === currency);
  const edit = (i: number, patch: Partial<GroupText>) => setGroups((g) => g.map((x, n) => (n === i ? { ...x, ...patch } : x)));

  const create = () =>
    start(async () => {
      setError("");
      setResults({});
      try {
        const r = await createKitAction({
          channels: ticked.map((c) => ({ channel: c, account: account(c).id, budget: budget(c) })), phone, end,
          search: { groups, negatives, callouts }, feed: { mediaId, headline, text, interests, category },
        });
        if (!r.ok) return setError(r.error);
        setResults(Object.fromEntries(r.results.map((x) => [x.channel, x.ok ? true : x.problem])));
        // What is made is unticked, so a second press does not make it twice.
        setOn((o) => ({ ...o, ...Object.fromEntries(r.results.filter((x) => x.ok).map((x) => [x.channel, false])) }));
      } catch {
        setError("Something went wrong. Please try again.");
      }
    });

  const telegram = () =>
    start(async () => {
      setError("");
      const r = await toTelegramAction({ text: message, phone, link: form.link });
      if (!r.ok) return setError(r.error);
      router.push(`/app/telegram?${new URLSearchParams({ topic: kit.telegram?.topics[0] ?? "", city: firstPlace(form.places).split(",")[0]!, lang: form.language })}`);
    });

  /** The tick, the account and the budget on top of a channel's card, and what came out of "Create". */
  const head = (c: KitChannel) => {
    const list = accounts.filter((a) => a.channel === c);
    const say = c === "microsoft_ads" ? aboutBing(t) : t;
    const r = results[c];
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <label className="flex min-h-11 items-center gap-2.5 text-[15px] font-semibold text-gray-900">
            <input type="checkbox" checked={on[c]} onChange={(e) => setOn((o) => ({ ...o, [c]: e.target.checked }))} className="h-5 w-5" data-testid={`on-${c}`} /> {NAME[c]}
          </label>
          {list.length > 1 ? (
            <select aria-label={t("Ad account")} value={account(c).id} onChange={(e) => setPicked((p) => ({ ...p, [c]: e.target.value }))} className="min-h-11 rounded-xl border border-gray-300 bg-white px-3 text-sm">
              {list.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          ) : <span className="text-sm text-gray-600">{list[0]!.name}</span>}
          {on[c] && (
            <label className="flex items-center gap-2 text-sm text-gray-700">
              {t("a day")} <MoneyInput currency={account(c).currency} min={1} value={budget(c)} onChange={(e) => setOwn((o) => ({ ...o, [c]: e.target.value }))} className="max-w-28" data-testid={`budget-${c}`} />
            </label>
          )}
        </div>
        {on[c] && <PaymentCheck key={account(c).id} account={account(c).id} platform={c} externalId={account(c).externalId} name={account(c).name} onlyProblems />}
        {r === true && <Notice tone="green">{t("Created, switched off. It is at the top of this page: check it and press Switch on.")}</Notice>}
        {r && r !== true && <Notice tone="red">{say(r.text, r.vars)}</Notice>}
      </div>
    );
  };
  const connect = (title: string, why: string, href: string, button: string) => (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="min-w-0 flex-1 text-sm text-gray-700"><b className="text-gray-900">{title}.</b> {why}</p>
      <a href={href} className={second}>{button}</a>
    </div>
  );

  const searchBudget = Number(budget("google_ads").replace(",", ".")) || 0;
  const price = kit.search && has("google_ads") ? forecastClick({ trade: kit.search.trade ?? "all", own: null, goal: form.goal, match: "PHRASE", area: "custom", hours: false, fine: DEFAULT_FINE, maxClick: 0, budget: searchBudget }) : null;
  const money = (n: number) => fmtMoney(n, account("google_ads")?.currency ?? "USD");
  const words = groups.reduce((n, g) => n + rows(g.keywords).length, 0);

  return (
    <Card title={t("2. Check and create")}>
      <div className="space-y-5" data-testid="audience-ready">
        {!kit.pageRead && <Notice tone="amber">{t("The page did not open for the assistant, so the texts are written without it. Check the address and every fact.")}</Notice>}
        {kit.problems.map((p) => <Notice key={p} tone="amber">{t("Not everything was prepared:")} {t(p)}</Notice>)}
        <p className="text-[15px] text-gray-700">{t("Check above all that every promise in the texts is true: customers hold you to it.")}</p>

        <section className="space-y-4 rounded-2xl border border-gray-200 p-4" data-testid="kit-search">
          <div>
            <h3 className="text-base font-bold text-gray-900">{t("Search: people look for it themselves")}</h3>
            <p className="text-sm text-gray-600">{t("The most exact way: the ad appears when such a customer types what you offer.")}</p>
          </div>
          {has("google_ads") ? head("google_ads") : !accounts.some((a) => a.channel === "google_ads") && connect("Google", t("Connect Google Ads, and this ad is made from here."), "/app/search-ads", t("Connect Google Ads"))}
          {has("microsoft_ads") && head("microsoft_ads")}
          {!accounts.some((a) => a.channel === "microsoft_ads") && <p className="text-sm text-gray-600"><Rich text={t("The same ad can run on Bing too: [connect Microsoft Ads](/app/search-ads?on=bing).")} /></p>}
          {price?.clicks && on.google_ads && (
            <p className="text-sm text-gray-700" data-testid="kit-price">
              {t("Rough forecast: one click costs {low} to {high}, so {budget} a day is about {from} to {to} clicks.", { low: money(price.low), high: money(price.high), budget: money(searchBudget), from: price.clicks.from, to: price.clicks.to })}
              {price.clicks.from < 3 && ` ${t("That is few: with a larger budget you learn sooner whether the ad works.")}`}
            </p>
          )}
          {groups[0] && (
            <>
              <div className="rounded-xl border border-gray-200 bg-white p-4 text-sm" data-testid="kit-search-preview">
                <p className="text-xs text-gray-600"><b className="text-gray-900">{t("Sponsored")}</b> · {form.link.replace(/^https?:\/\//i, "").split(/[/?#]/)[0]}</p>
                <p className="mt-1 text-lg leading-snug text-brand-700">{rows(groups[0].headlines).slice(0, 3).join(" | ")}</p>
                <p className="mt-1 text-gray-700">{rows(groups[0].descriptions).slice(0, 2).join(" ")}</p>
              </div>
              <p className="text-sm text-gray-700"><b>{t("People type, for example:")}</b> {groups.flatMap((g) => rows(g.keywords).slice(0, 3)).slice(0, 6).join(" · ")}</p>
              <details className="rounded-xl border border-gray-200 px-3 text-sm" data-testid="kit-search-edit">
                <summary className="flex min-h-11 cursor-pointer items-center font-medium text-gray-700">{t("See and change all words and texts ({n})", { n: words })}</summary>
                <div className="space-y-5 pb-3">
                  <p className="text-gray-600">{t("One item per line. Headlines up to {h} characters, descriptions up to {d}.", { h: LIMITS.headlineChars, d: LIMITS.descriptionChars })}</p>
                  {groups.map((g, i) => (
                    <div key={i} className="space-y-3 rounded-xl bg-gray-50 p-3">
                      <div className="flex items-center justify-between gap-3">
                        <p className="font-semibold text-gray-900">{g.name}</p>
                        {groups.length > 1 && <button type="button" onClick={() => setGroups(groups.filter((_, n) => n !== i))} className="min-h-10 font-medium text-red-700 hover:underline">{t("Remove this group")}</button>}
                      </div>
                      {g.about && <p className="text-gray-700">{g.about}</p>}
                      <div className="grid gap-3 lg:grid-cols-3">
                        <label className={label}>{t("What people type")}<textarea rows={8} value={g.keywords} onChange={(e) => edit(i, { keywords: e.target.value })} className={input} /></label>
                        <label className={label}>{t("Headlines")}<textarea rows={8} value={g.headlines} onChange={(e) => edit(i, { headlines: e.target.value })} className={input} /></label>
                        <label className={label}>{t("Descriptions")}<textarea rows={8} value={g.descriptions} onChange={(e) => edit(i, { descriptions: e.target.value })} className={input} /></label>
                      </div>
                    </div>
                  ))}
                  <div className="grid gap-3 lg:grid-cols-2">
                    <label className={label}>{t("Stop words: do not show the ad")}<textarea rows={6} value={negatives} onChange={(e) => setNegatives(e.target.value)} className={input} /></label>
                    <label className={label}>{t("Short advantages")}<textarea rows={6} value={callouts} onChange={(e) => setCallouts(e.target.value)} className={input} /></label>
                  </div>
                </div>
              </details>
            </>
          )}
        </section>

        {kit.feed && (
          <section className="space-y-4 rounded-2xl border border-gray-200 p-4" data-testid="kit-feed">
            <div>
              <h3 className="text-base font-bold text-gray-900">{t("Facebook and Instagram: they see you in the feed")}</h3>
              <p className="text-sm text-gray-600">{t("The city and the radius are kept strictly. Work and interests are often only a hint for Meta, so the first line of the text picks the right people.")}</p>
            </div>
            {has("meta_ads") ? head("meta_ads") : connect("Facebook + Instagram", t("Connect them and allow ads, and this ad is made from here."), "/app/studio/channels", t("Connect Facebook and Instagram"))}
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="space-y-3">
                <label className={label}>{t("Headline")}<input value={headline} onChange={(e) => setHeadline(e.target.value)} maxLength={200} className={input} />
                  {headline.length > FEED.headline && <span className="mt-1 block text-xs font-normal text-amber-800">{t("Longer than {n} characters: on a phone the end is cut off.", { n: FEED.headline })}</span>}
                </label>
                <label className={label}>{t("Ad text")}<textarea rows={8} value={text} onChange={(e) => setText(e.target.value)} maxLength={FEED.text * 2} className={input} /></label>
              </div>
              <div className="space-y-4">
                <fieldset>
                  <legend className={label}>{t("Picture or video")}</legend>
                  {files.length === 0 ? (
                    <p className="mt-1 text-sm text-gray-700"><Rich text={t("An ad in the feed needs a picture or a video. [Add one to the Media library](/app/studio) and come back: everything prepared here stays.")} /></p>
                  ) : (
                    <div className="mt-2 grid max-h-56 grid-cols-4 gap-2 overflow-y-auto p-1 sm:grid-cols-5" data-testid="kit-files">
                      {files.map((f) => (
                        <label key={f.id} title={f.name} className="relative block cursor-pointer overflow-hidden rounded-lg ring-1 ring-gray-300 has-[:checked]:ring-4 has-[:checked]:ring-brand-500">
                          <input type="radio" name="a-file" className="sr-only" checked={mediaId === f.id} onChange={() => setMediaId(f.id)} aria-label={f.name} />
                          {!f.url ? <span className="flex h-16 items-center justify-center bg-gray-100 p-1 text-center text-[11px] leading-tight text-gray-600">{f.name.slice(0, 24)}</span> : f.kind === "image" ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={f.url} alt="" loading="lazy" className="h-16 w-full object-cover" />
                          ) : <video src={`${f.url}#t=0.5`} preload="metadata" muted playsInline className="h-16 w-full bg-gray-900 object-cover" />}
                        </label>
                      ))}
                    </div>
                  )}
                </fieldset>
                {interests.length > 0 && (
                  <div>
                    <p className={label}>{t("Interests (a hint for Meta)")}</p>
                    <ul className="mt-2 flex flex-wrap gap-2" data-testid="kit-interests">
                      {interests.map((i) => (
                        <li key={i.id} className="flex items-center gap-1 rounded-full bg-gray-100 pl-3 text-sm text-gray-800">
                          {i.name}
                          <button type="button" aria-label={t("Remove {name}", { name: i.name })} onClick={() => setInterests(interests.filter((x) => x.id !== i.id))} className="min-h-9 min-w-9 text-gray-600 hover:text-gray-900">×</button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <label className={label}>
                  {t("Is it about jobs, housing or loans?")}
                  <select value={category} onChange={(e) => setCategory(e.target.value as MetaCategory)} className={input}>
                    {(Object.keys(META_CATEGORIES) as MetaCategory[]).map((c) => <option key={c} value={c}>{t(META_CATEGORIES[c])}</option>)}
                  </select>
                  <span className="mt-1 block text-xs font-normal text-gray-600">{t("Meta asks to say so, and then limits the choice of people.")}</span>
                </label>
              </div>
            </div>
          </section>
        )}

        {ticked.length > 0 || accounts.length > 0 ? (
          <section className="space-y-4 rounded-2xl border-2 border-brand-500 p-4" data-testid="kit-create">
            <div className="grid gap-4 sm:grid-cols-3">
              <label className={label}>{t("Budget for a day, all channels")}<MoneyInput currency={currency} min={1} value={total} onChange={(e) => { setTotal(e.target.value); setOwn({}); }} placeholder="20" className="mt-1" data-testid="kit-total" />
                <span className="mt-1 block text-xs font-normal text-gray-600">{t("It is split by itself; you can change it at each channel.")}</span>
              </label>
              <label className={label}>{t("Phone")} {form.goal !== "calls" && <span className="font-normal text-gray-500">{t("(optional)")}</span>}<input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={30} placeholder="+1 213 555 0100" className={input} data-testid="kit-phone" /></label>
              <label className={label}>{t("Last day")} <span className="font-normal text-gray-500">{t("(optional)")}</span><input type="date" min={today} value={end} onChange={(e) => setEnd(e.target.value)} className={input} /></label>
            </div>
            {sum > 0 && oneCurrency && <p className="text-sm text-gray-700" data-testid="kit-sum">{t("When everything is on: up to {day} a day, about {month} a month.", { day: fmtMoney(sum, currency), month: fmtMoney(sum * 30.4, currency) })}</p>}
            {on.meta_ads && has("meta_ads") && !mediaId && <p className="text-sm text-amber-800">{t("Choose a picture or a video for Facebook and Instagram, or untick them.")}</p>}
            {error && <Notice tone="red">{t(error)}</Notice>}
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" onClick={create} disabled={busy || ticked.length === 0 || (ticked.includes("meta_ads") && !mediaId) || ticked.some((c) => !budget(c))} aria-busy={busy} className="inline-flex min-h-11 items-center justify-center rounded-xl bg-brand-600 px-5 py-2 text-[15px] font-semibold text-white hover:bg-brand-700 disabled:opacity-50" data-testid="kit-go">
                {busy ? t("Saving…") : t("Create, switched off: {list}", { list: ticked.map((c) => NAME[c]).join(", ") || "…" })}
              </button>
              <span className="text-sm text-gray-600">{t("Nothing is spent until you press Switch on at each ad.")}</span>
            </div>
          </section>
        ) : error && <Notice tone="red">{t(error)}</Notice>}

        {kit.telegram && (
          <section className="space-y-3 rounded-2xl border border-gray-200 p-4" data-testid="kit-telegram">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-bold text-gray-900">{t("Telegram: groups where they talk")}</h3>
              <Badge tone="green">{t("Free")}</Badge>
            </div>
            <label className={label}>{t("Message")}<textarea rows={5} value={message} onChange={(e) => setMessage(e.target.value)} maxLength={3500} className={input} /></label>
            <p className="text-sm text-gray-600">{t("The link and the phone are added by themselves. In the Telegram section you find the groups (the search is already filled in: {topic}) and send the message yourself.", { topic: kit.telegram.topics[0] ?? "…" })}</p>
            {telegramText.trim() && <p className="text-sm text-amber-800">{t("The Telegram section already has a text. This one takes its place.")}</p>}
            <button type="button" onClick={telegram} disabled={busy || !message.trim()} className={second} data-testid="kit-to-telegram">{t("Take it to Telegram and find groups")}</button>
          </section>
        )}

        {form.audience === "contractors" && /\bCA\b|california/i.test(form.places) && (
          <p className="text-sm text-gray-700" data-testid="kit-cslb"><Rich text={t("Also free: California's license board gives out a [list of licensed contractors by trade and county](https://www.cslb.ca.gov/onlineservices/dataportal/ListByCounty) with addresses and phones. It suits letters by mail and choosing districts. It cannot be loaded into Google: Google takes only contacts that people gave you themselves.")} /></p>
        )}
        <p className="text-xs text-gray-500">{t("Written for {company}. An ad cannot be shown to one person by name: platforms do not allow it.", { company })}</p>
      </div>
    </Card>
  );
}
