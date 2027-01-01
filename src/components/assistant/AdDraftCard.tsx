"use client";

import { useEffect, useState, useTransition } from "react";
import { cardAdsAction, createCardAdsAction, draftCardAction, switchOnCardAdsAction, type CardAd, type DraftCard } from "@/app/app/assistant/adActions";
import { useT } from "@/components/I18nProvider";
import { Rich } from "@/components/Rich";
import { Badge, Notice } from "@/components/ui";
import { MoneyInput } from "@/components/studio/MoneyInput";
import { PaymentCheck } from "@/components/studio/PaymentCheck";
import { STATUS_LABEL, STATUS_TONE } from "@/lib/studio/status";
import type { PreparedAds } from "@/lib/assistant/adRequest";
import { fmtMoney } from "@/lib/format";
import { aboutBing } from "@/lib/i18n";
import { AUDIENCES, FEED, KIT_CHANNELS, splitBudget, type KitChannel } from "@/lib/studio/audience";
import type { Problem } from "@/lib/studio/searchAds";

// Ads the assistant prepared, as a card in the chat: check, create switched off, then switch on with
// the amount confirmed. Words and texts are changed on the full page ("Who do you want to reach?").

const NAME: Record<KitChannel, string> = { google_ads: "Google", microsoft_ads: "Bing", meta_ads: "Facebook + Instagram" };
const field = "mt-1 block min-h-11 w-full rounded-xl border border-gray-300 bg-white px-3 py-2 text-[15px] text-gray-900";
const label = "block text-sm font-medium text-gray-800";
const main = "inline-flex min-h-12 w-full items-center justify-center rounded-xl bg-brand-600 px-5 py-2.5 text-base font-semibold text-white hover:bg-brand-700 disabled:opacity-50 sm:w-auto";
const box = "space-y-4 rounded-2xl border-2 border-brand-500 bg-white p-4 text-sm text-gray-800";
const CHECK_EVERY = 6000;

export function AdDraftCard({ company, prepared }: { company: string; prepared: PreparedAds }) {
  const t = useT();
  const [card, setCard] = useState<DraftCard | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let gone = false;
    draftCardAction(company, prepared.draft)
      .then((r) => !gone && (r.ok ? setCard(r.card) : setError(r.error)))
      .catch(() => !gone && setError("Something went wrong. Please try again."));
    return () => {
      gone = true;
    };
  }, [company, prepared.draft]);
  if (error) return <Notice tone="amber">{t(error)}</Notice>;
  if (!card) return <p className="text-sm text-gray-500">{t("Opening the prepared ads…")}</p>;
  return <Ready {...{ company, prepared, card }} />;
}

function Ready({ company, prepared, card }: { company: string; prepared: PreparedAds; card: DraftCard }) {
  const t = useT();
  const { form, kit, files } = card;
  const account = (c: KitChannel) => card.accounts.find((a) => a.channel === c);
  const can = (c: KitChannel) => !!account(c) && (c === "meta_ads" ? kit.feed !== null && files.length > 0 : kit.search !== null);
  const [ads, setAds] = useState<CardAd[]>(card.ads);
  const [on, setOn] = useState<Partial<Record<KitChannel, boolean>>>(() => Object.fromEntries(KIT_CHANNELS.map((c) => [c, can(c)])));
  const [total, setTotal] = useState(prepared.daily_budget ? String(prepared.daily_budget) : "");
  const [phone, setPhone] = useState(form.phone);
  const [end, setEnd] = useState(prepared.last_day);
  const [mediaId, setMediaId] = useState(files[0]?.id ?? "");
  const [problems, setProblems] = useState<Partial<Record<KitChannel, Problem>>>({});
  const [errors, setErrors] = useState<string[]>([]);
  const [asking, setAsking] = useState(false);
  const [busy, start] = useTransition();

  const live = (c: KitChannel) => ads.find((a) => a.channel === c && a.status !== "failed");
  const open = KIT_CHANNELS.filter((c) => can(c) && !live(c));
  const ticked = open.filter((c) => on[c]);
  const currency = account(ticked[0] ?? open[0] ?? "google_ads")?.currency ?? null;
  const oneCurrency = ticked.every((c) => (account(c)!.currency ?? null) === currency);
  const split = splitBudget(Number(total.replace(",", ".")) || 0, ticked);
  const sum = ticked.reduce((n, c) => n + (split[c] ?? 0), 0);
  const building = ads.some((a) => a.status === "creating");
  const ready = ads.filter((a) => a.status === "paused");
  const perDay = (list: { budget: number; currency: string | null }[]) =>
    [...new Set(list.map((a) => a.currency))].map((cur) => fmtMoney(list.filter((a) => a.currency === cur).reduce((n, a) => n + a.budget, 0), cur)).join(" + ");

  useEffect(() => {
    if (!building) return;
    const timer = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      void cardAdsAction(company, prepared.draft).then((r) => r.ok && setAds(r.ads)).catch(() => {});
    }, CHECK_EVERY);
    return () => clearInterval(timer);
  }, [building, company, prepared.draft]);

  const run = (fn: () => Promise<void>) =>
    start(async () => {
      setErrors([]);
      try {
        await fn();
      } catch {
        setErrors(["Something went wrong. Please try again."]);
      }
    });
  const create = () =>
    run(async () => {
      setProblems({});
      const r = await createCardAdsAction(company, prepared.draft, { channels: ticked.map((c) => ({ channel: c, account: account(c)!.id, budget: String(split[c] ?? "") })), phone, end, mediaId });
      if (!r.ok) return setErrors([r.error]);
      setProblems(Object.fromEntries(r.results.flatMap((x) => (x.ok ? [] : [[x.channel, x.problem]]))));
      setAds(r.ads);
    });
  const switchOn = () =>
    run(async () => {
      const r = await switchOnCardAdsAction(company, prepared.draft, ready.map((a) => a.id));
      setAsking(false);
      if (!r.ok) return setErrors([r.error]);
      setAds(r.ads);
      setErrors([...new Set(r.errors)]);
    });

  const group = kit.search?.groups[0];
  const who = form.audience === "own" ? form.own : t(AUDIENCES[form.audience].label);
  const picture = files.find((f) => f.id === mediaId);
  return (
    <section className={box} data-testid="ad-card">
      <div className="space-y-1">
        <h3 className="text-lg font-bold text-gray-900">{t("The ads are prepared")}</h3>
        <p className="text-[15px]">{who} · {form.places.split("\n").join("; ")} · {t("{n} miles around", { n: form.radius })} · {t(form.goal === "calls" ? "Phone calls" : "Visits to my website")}</p>
        <p className="break-all text-gray-600">{t("The ad opens:")} {form.link}</p>
      </div>

      {prepared.warnings.map((w, i) => <Notice key={i} tone="amber">{t(w.text, w.vars)}</Notice>)}
      {kit.problems.map((p) => <Notice key={p} tone="amber">{t("Not everything was prepared:")} {t(p)}</Notice>)}

      <div className="grid gap-3 lg:grid-cols-2">
        {group && (
          <div className="space-y-2 rounded-xl border border-gray-200 p-3" data-testid="card-search">
            <p className="font-semibold text-gray-900">{t("In search")}</p>
            <div>
              <p className="text-xs text-gray-600"><b className="text-gray-900">{t("Sponsored")}</b> · {form.link.replace(/^https?:\/\//i, "").split(/[/?#]/)[0]}</p>
              <p className="text-base leading-snug text-brand-700">{group.headlines.slice(0, 3).join(" | ")}</p>
              <p className="text-gray-700">{group.descriptions.slice(0, 2).join(" ")}</p>
            </div>
            <p className="text-gray-700"><b>{t("People type, for example:")}</b> {kit.search!.groups.flatMap((g) => g.keywords.slice(0, 3)).slice(0, 5).join(" · ")}</p>
          </div>
        )}
        {kit.feed && (
          <div className="space-y-2 rounded-xl border border-gray-200 p-3" data-testid="card-feed">
            <p className="font-semibold text-gray-900">Facebook + Instagram</p>
            {picture?.url && (picture.kind === "image" ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={picture.url} alt={picture.name} className="max-h-40 w-full rounded-lg object-cover" />
            ) : <video src={`${picture.url}#t=0.5`} preload="metadata" muted playsInline className="max-h-40 w-full rounded-lg bg-gray-900 object-cover" />)}
            <p className="font-semibold text-gray-900">{kit.feed.headline.slice(0, FEED.headline * 2)}</p>
            <p className="whitespace-pre-line text-gray-700">{kit.feed.text}</p>
            {files.length === 0 && <p className="text-amber-800"><Rich text={t("It needs a picture or a video: [add one to the Media library](/app/studio).")} /></p>}
          </div>
        )}
      </div>
      {kit.search && (
        <details className="rounded-xl border border-gray-200 px-3" data-testid="card-words">
          <summary className="flex min-h-11 cursor-pointer items-center font-medium text-gray-700">{t("All words and texts of the search ad")}</summary>
          <div className="space-y-4 pb-3">
            {kit.search.groups.map((g) => (
              <div key={g.name} className="space-y-1">
                <p className="font-semibold text-gray-900">{g.name}</p>
                <p><b>{t("What people type")}:</b> {g.keywords.join(" · ")}</p>
                <p><b>{t("Headlines")}:</b> {g.headlines.join(" · ")}</p>
                <p><b>{t("Descriptions")}:</b> {g.descriptions.join(" · ")}</p>
              </div>
            ))}
            {kit.search.callouts.length > 0 && <p><b>{t("Short advantages")}:</b> {kit.search.callouts.join(" · ")}</p>}
            {kit.search.negatives.length > 0 && <p><b>{t("Stop words: do not show the ad")}:</b> {kit.search.negatives.join(" · ")}</p>}
          </div>
        </details>
      )}
      <p><a href="/app/audience" target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center font-medium text-brand-700 underline">{t("Change the words and texts")} ↗</a></p>

      {ads.length > 0 && (
        <ul className="space-y-2" data-testid="card-ads">
          {ads.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-2 text-[15px]">
              <b className="text-gray-900">{NAME[a.channel]}</b>
              <Badge tone={STATUS_TONE[a.status] ?? "gray"}>{t(STATUS_LABEL[a.status] ?? a.status)}</Badge>
              <span>{t("{money} a day", { money: fmtMoney(a.budget, a.currency) })}</span>
              {a.error && <span className="w-full text-red-700">{t(a.error)}</span>}
            </li>
          ))}
        </ul>
      )}
      {building && <p className="text-gray-600">{t("The ads are being built, usually a minute or two. They are switched off.")}</p>}

      {!building && ready.length > 0 && (
        <div className="space-y-3 rounded-xl bg-gray-50 p-3" data-testid="card-switch">
          {asking ? (
            <>
              <p className="text-[15px] font-semibold text-gray-900">{t("Switch on? Up to {money} a day will be spent from your ad account.", { money: perDay(ready) })}</p>
              <p className="text-gray-600">{t("The platform reviews the ad first; then it starts showing.")}</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={switchOn} disabled={busy} className={main} data-testid="card-on-yes">{busy ? t("Switching on…") : t("Yes, switch on")}</button>
                <button type="button" onClick={() => setAsking(false)} disabled={busy} className="min-h-12 rounded-xl bg-white px-4 font-semibold text-gray-800 ring-1 ring-gray-300 hover:bg-gray-50">{t("Cancel")}</button>
              </div>
            </>
          ) : (
            <>
              <p className="text-[15px]">{t("Ready and switched off. Nothing is spent until you switch them on.")}</p>
              <button type="button" onClick={() => setAsking(true)} disabled={busy} className={main} data-testid="card-on">{t("Switch on: {list}", { list: ready.map((a) => NAME[a.channel]).join(", ") })}</button>
            </>
          )}
        </div>
      )}
      {ads.some((a) => a.status === "active") && <Notice tone="green">{t("The campaign is on. The platform reviews new ads first (usually within a day); then it starts spending.")}</Notice>}

      {open.length > 0 && (
        <div className="space-y-4 border-t border-gray-200 pt-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <label className={label}>{t("Budget for a day, all channels")}<MoneyInput currency={currency} min={1} value={total} onChange={(e) => setTotal(e.target.value)} placeholder="20" className="mt-1" data-testid="card-total" /></label>
            <label className={label}>{t("Phone")} {form.goal !== "calls" && <span className="font-normal text-gray-500">{t("(optional)")}</span>}<input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={30} placeholder="+1 213 555 0100" className={field} data-testid="card-phone" /></label>
            <label className={label}>{t("Last day")} <span className="font-normal text-gray-500">{t("(optional)")}</span><input type="date" min={card.today} value={end} onChange={(e) => setEnd(e.target.value)} className={field} /></label>
          </div>
          <div className="space-y-2">
            {open.map((c) => {
              const a = account(c)!;
              const p = problems[c];
              return (
                <div key={c} className="space-y-2">
                  <label className="flex min-h-11 flex-wrap items-center gap-2.5 text-[15px]">
                    <input type="checkbox" checked={!!on[c]} onChange={(e) => setOn((o) => ({ ...o, [c]: e.target.checked }))} className="h-5 w-5" data-testid={`card-${c}`} />
                    <b className="text-gray-900">{NAME[c]}</b> <span className="text-gray-600">{a.name}</span>
                    {on[c] && split[c] && <span className="text-gray-800">{t("{money} a day", { money: fmtMoney(split[c]!, a.currency) })}</span>}
                  </label>
                  {on[c] && <PaymentCheck account={a.id} platform={c} externalId={a.externalId} name={a.name} onlyProblems />}
                  {p && <Notice tone="red">{(c === "microsoft_ads" ? aboutBing(t) : t)(p.text, p.vars)}</Notice>}
                </div>
              );
            })}
          </div>
          {on.meta_ads && open.includes("meta_ads") && files.length > 1 && (
            <fieldset>
              <legend className={label}>{t("Picture or video")}</legend>
              <div className="mt-1 flex gap-2 overflow-x-auto p-1">
                {files.map((f) => (
                  <label key={f.id} title={f.name} className="relative block h-16 w-16 shrink-0 cursor-pointer overflow-hidden rounded-lg ring-1 ring-gray-300 has-[:checked]:ring-4 has-[:checked]:ring-brand-500">
                    <input type="radio" name={`file-${prepared.draft}`} className="sr-only" checked={mediaId === f.id} onChange={() => setMediaId(f.id)} aria-label={f.name} />
                    {!f.url ? <span className="block p-1 text-[11px] leading-tight text-gray-600">{f.name.slice(0, 24)}</span> : f.kind === "image" ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={f.url} alt="" loading="lazy" className="h-16 w-16 object-cover" />
                    ) : <video src={`${f.url}#t=0.5`} preload="metadata" muted playsInline className="h-16 w-16 bg-gray-900 object-cover" />}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {sum > 0 && oneCurrency && <p data-testid="card-sum">{t("When everything is on: up to {day} a day, about {month} a month.", { day: fmtMoney(sum, currency), month: fmtMoney(sum * 30.4, currency) })}</p>}
          {!oneCurrency && <Notice tone="amber">{t("These ad accounts count in different currencies. Tick channels with one currency, or set each budget on the full page.")}</Notice>}
          <p>{t("Check above all that every promise in the texts is true: customers hold you to it.")}</p>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={create} disabled={busy || ticked.length === 0 || !oneCurrency || sum === 0 || (form.goal === "calls" && !phone.trim())} aria-busy={busy} className={main} data-testid="card-create">
              {busy && !asking ? t("Saving…") : t("Create, switched off: {list}", { list: ticked.map((c) => NAME[c]).join(", ") || "…" })}
            </button>
            <span className="text-gray-600">{sum === 0 ? t("Write the budget for a day.") : form.goal === "calls" && !phone.trim() ? t("Write the phone people will call.") : t("Nothing is spent until you switch them on.")}</span>
          </div>
        </div>
      )}
      {card.accounts.length === 0 && <Notice tone="blue"><Rich text={t("To create these ads, connect an ad account once: [Google](/app/search-ads) or [Facebook and Instagram](/app/studio/channels). The prepared ads stay on the page [Who do you want to reach?](/app/audience).")} /></Notice>}
      {errors.map((e) => <Notice key={e} tone="red">{t(e)}</Notice>)}
    </section>
  );
}
