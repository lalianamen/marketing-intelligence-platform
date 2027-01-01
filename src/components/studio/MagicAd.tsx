"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { prepareMagicAction, publishMagicAction } from "@/app/app/studio/magic/actions";
import { useLocale, useT } from "@/components/I18nProvider";
import { Notice } from "@/components/ui";
import { fmtMoney } from "@/lib/format";
import { lookAt } from "@/lib/studio/look";
import { AIMS, MAGIC, type AimId, type MagicPlan } from "@/lib/studio/magic";
import { hasPaymentCheck } from "@/lib/studio/payment";
import { goalOpensSite, PLATFORMS } from "@/lib/studio/platforms";
import { AGE_MAX } from "@/lib/studio/targeting";
import { Sparkles } from "./MagicLink";
import { MoneyInput } from "./MoneyInput";
import { PaymentCheck } from "./PaymentCheck";

// "Make an ad with AI": 1) what to achieve, 2) the AI sets everything up, 3) the person checks,
// confirms the amount and publishes. The prepared ad is kept in this tab, so a reload does not ask the AI again.

interface File {
  id: string;
  name: string;
  kind: "image" | "video";
  url: string | null;
}

const field = "mt-1 block min-h-11 w-full rounded-xl border border-gray-300 bg-white px-3 py-2 text-[15px] text-gray-900";
const label = "block text-sm font-medium text-gray-800";
const main = "inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-6 py-2.5 text-base font-semibold text-white hover:bg-brand-700 disabled:opacity-50 sm:w-auto";
const quiet = "inline-flex min-h-12 items-center justify-center rounded-xl bg-white px-4 font-semibold text-gray-800 ring-1 ring-gray-300 hover:bg-gray-50 disabled:opacity-50";
const card = "space-y-4 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm sm:p-6";
const AGAIN = "Something went wrong. Please try again.";
const keep = (id: string) => `magic-ad:${id}`;

export function MagicAd({ file, aim: first, aims, where, can }: { file: File; aim: AimId; aims: AimId[]; where: string; can: boolean }) {
  const t = useT();
  const [aim, setAim] = useState<AimId>(first);
  const [wish, setWish] = useState(where);
  const [plan, setPlan] = useState<MagicPlan | null>(null);
  const [asking, setAsking] = useState(true);
  const [error, setError] = useState("");
  const [busy, start] = useTransition();
  const top = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(keep(file.id)) ?? "null") as { plan: MagicPlan; wish: string } | null;
      // From the reach map with a place of its own: start anew.
      if (!saved || !can || where) return;
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setPlan(saved.plan);
      setAim(saved.plan.aim);
      setWish(saved.wish);
      setAsking(false);
    } catch {
      // No storage in this browser: the page simply starts from the first step.
    }
  }, [file.id, can, where]);

  const prepare = () =>
    start(async () => {
      setError("");
      try {
        const r = await prepareMagicAction({ media: file.id, aim, wish, look: await lookAt(file) });
        if (!r.ok) return setError(r.error);
        try {
          sessionStorage.setItem(keep(file.id), JSON.stringify({ plan: r.plan, wish }));
        } catch {
          // Without storage only a reload loses the prepared ad.
        }
        setPlan(r.plan);
        setAsking(false);
        top.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      } catch {
        setError(AGAIN);
      }
    });

  const picture = <Preview file={file} className="max-h-72 w-full rounded-xl bg-gray-100 object-contain" />;
  return (
    <div ref={top} className="scroll-mt-20" data-testid="magic">
      {asking || !plan ? (
        <div className="grid gap-5 lg:grid-cols-[280px_1fr]">
          <div className="space-y-2">
            {picture}
            <p className="truncate text-sm text-gray-600" title={file.name}>{file.name}</p>
          </div>
          <div className={card}>
            <fieldset disabled={busy}>
              <legend className="text-lg font-bold tracking-tight text-gray-900">{t("What do you want to achieve?")}</legend>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {aims.map((a) => (
                  <label key={a} className="flex cursor-pointer items-start gap-3 rounded-xl p-3 ring-1 ring-gray-300 has-[:checked]:bg-brand-50 has-[:checked]:ring-2 has-[:checked]:ring-brand-500" data-testid={`aim-${a}`}>
                    <input type="radio" name="aim" value={a} checked={aim === a} onChange={() => setAim(a)} className="mt-1 h-4 w-4" />
                    <span>
                      <span className="block text-[15px] font-semibold text-gray-900">{t(AIMS[a].label)}</span>
                      <span className="block text-sm text-gray-600">{t(AIMS[a].hint)}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <label className={label}>
              {t("Anything to add?")} <span className="font-normal text-gray-500">{t("(optional)")}</span>
              <textarea value={wish} onChange={(e) => setWish(e.target.value)} disabled={busy} rows={2} maxLength={MAGIC.wish} placeholder={t("For example: air conditioner repair in Glendale and Burbank, free estimate")} className={field} data-testid="magic-wish" />
            </label>
            {error && <Notice tone="red">{t(error)}</Notice>}
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" onClick={prepare} disabled={busy || !can} aria-busy={busy} className={main} data-testid="magic-go">
                <Sparkles /> {busy ? t("Setting up…") : t("Set up the ad")}
              </button>
              {plan && !busy && <button type="button" onClick={() => setAsking(false)} className={quiet}>{t("Back to the prepared ad")}</button>}
            </div>
            <p className="text-sm text-gray-600" role="status">
              {busy
                ? t("The AI looks at the file and your site, chooses the people and the places and writes the text. Up to a minute.")
                : t("Takes up to a minute and a few cents from your AI account. Nothing is published until you check it.")}
            </p>
          </div>
        </div>
      ) : (
        <Check key={plan.draft.headline + plan.aim + plan.draft.text} {...{ file, plan }} again={() => setAsking(true)} />
      )}
    </div>
  );
}

function Preview({ file, className }: { file: File; className: string }) {
  if (!file.url) return <p className="text-sm text-gray-600">{file.name}</p>;
  // eslint-disable-next-line @next/next/no-img-element
  return file.kind === "image" ? <img src={file.url} alt={file.name} className={className} /> : <video src={`${file.url}#t=0.5`} controls preload="metadata" muted playsInline className={className} />;
}

/** Step 3: everything the AI chose, open for changes, and one Publish button. */
function Check({ file, plan, again }: { file: File; plan: MagicPlan; again: () => void }) {
  const t = useT();
  const router = useRouter();
  const locale = useLocale();
  const d = plan.draft;
  const [v, setV] = useState({
    headline: d.headline, text: d.text, places: d.places.join("\n"), radius: String(d.radius), ageMin: String(d.ageMin), ageMax: String(d.ageMax),
    link: d.link, phone: plan.phone, end: plan.end, logo: plan.logo,
  });
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => {
    setV((o) => ({ ...o, [k]: e.target.value }));
    setSure(false);
  };
  const [interests, setInterests] = useState(d.interests);
  const [on, setOn] = useState<Record<string, boolean>>(() => {
    const good = plan.channels.filter((c) => !c.problem);
    // Ad accounts that cannot do the aim itself are offered, not ticked.
    return Object.fromEntries(good.map((c) => [c.account, c.fits && (c.platform !== "google_ads" || Boolean(plan.logo))]));
  });
  const [budgets, setBudgets] = useState<Record<string, string>>(() => Object.fromEntries(plan.channels.map((c) => [c.account, String(c.budget)])));
  const [sure, setSure] = useState(false);
  const [error, setError] = useState<{ text: string; account?: string } | null>(null);
  const [done, setDone] = useState(false);
  const [busy, start] = useTransition();

  const ticked = plan.channels.filter((c) => !c.problem && on[c.account]);
  const opensSite = ticked.some((c) => goalOpensSite(c.goal));
  const calls = ticked.some((c) => c.goal === "calls");
  const amount = (c: { account: string }) => Number((budgets[c.account] ?? "").replace(",", ".")) || 0;
  const sums = [...new Set(ticked.map((c) => c.currency))].map((cur) => ({ cur, a: ticked.filter((c) => c.currency === cur).reduce((n, c) => n + amount(c), 0) }));
  const perDay = sums.map((s) => fmtMoney(s.a, s.cur)).join(" + ");
  const days = v.end ? Math.round((Date.parse(v.end) - Date.parse(plan.end)) / 86400_000) + MAGIC.days + 1 : 0;
  const total = days > 0 ? sums.map((s) => fmtMoney(s.a * days, s.cur)).join(" + ") : "";
  const missing =
    ticked.length === 0 ? t("Tick at least one channel.")
    : !v.places.trim() ? t("Write the city where your customers are.")
    : calls && !v.phone.trim() ? t("Write the phone people should call.")
    : opensSite && !v.link.trim() ? t("Write the address of the page the ad opens.")
    : ticked.some((c) => amount(c) < 1) ? t("Set the budget for a day.")
    : ticked.some((c) => c.platform === "google_ads") && !v.logo ? t("Choose a logo for Google.")
    : "";

  const publish = () =>
    start(async () => {
      setError(null);
      try {
        const r = await publishMagicAction({
          media: file.id, aim: plan.aim, ...v, interests, button: d.button, category: d.category,
          channels: ticked.map((c) => ({ account: c.account, budget: budgets[c.account] ?? "" })),
        });
        if (!r.ok) {
          setSure(false);
          return setError({ text: r.error, account: r.account });
        }
        setDone(true);
        try {
          sessionStorage.removeItem(keep(file.id));
        } catch {
          // Nothing was kept.
        }
        router.push(`/app/studio/place?media=${file.id}&magic=1`);
      } catch {
        setSure(false);
        // It may have gone through: the list on the file's page tells.
        setError({ text: "The answer did not arrive. Look at the file's page: the ad may already be there." });
      }
    });

  return (
    <div className="space-y-5" data-testid="magic-check">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-72 space-y-1">
          <h2 className="text-2xl font-extrabold tracking-tight text-gray-900">{t("The ad is ready. Check it")}</h2>
          <p className="text-[15px] text-gray-700">{t("The aim:")} <b>{t(AIMS[plan.aim].label)}</b>. {d.audience}</p>
        </div>
        <button type="button" onClick={again} disabled={busy} className={quiet} data-testid="magic-again">{t("Make it differently")}</button>
      </div>
      {d.advice && <Notice tone="amber"><b>{t("Advice from the AI:")}</b> {d.advice}</Notice>}
      {!plan.seen && <Notice tone="amber">{t("The AI could not look at the file itself and went by its name and your site. Check that the text fits it.")}</Notice>}

      <div className="grid items-start gap-5 lg:grid-cols-2">
        <section className={card}>
          <h3 className="text-lg font-bold tracking-tight">{t("What people will see")}</h3>
          <Preview file={file} className="max-h-96 w-full rounded-xl bg-gray-100 object-contain" />
          <label className={label}>{t("Headline")}<input value={v.headline} onChange={set("headline")} maxLength={200} className={`${field} font-semibold`} data-testid="magic-headline" /></label>
          <label className={label}>{t("Ad text")}<textarea value={v.text} onChange={set("text")} rows={8} maxLength={MAGIC.text * 2} className={field} data-testid="magic-text" /></label>
          {opensSite && <label className={label}>{t("The ad opens:")}<input value={v.link} onChange={set("link")} maxLength={400} inputMode="url" placeholder="https://" className={field} /></label>}
          {calls && <label className={label}>{t("Phone")}<input type="tel" value={v.phone} onChange={set("phone")} maxLength={30} placeholder="+1 213 555 0100" className={field} data-testid="magic-phone" /></label>}
        </section>

        <div className="space-y-5">
          <section className={card}>
            <h3 className="text-lg font-bold tracking-tight">{t("Who will see it")}</h3>
            <label className={label}>{t("Cities, states or ZIP codes, one per line")}<textarea value={v.places} onChange={set("places")} rows={Math.min(6, Math.max(2, v.places.split("\n").length))} placeholder="Glendale, CA" className={field} data-testid="magic-places" /></label>
            <div className="grid grid-cols-3 gap-3">
              <label className={label}>{t("Miles around")}<input type="number" min={1} max={50} value={v.radius} onChange={set("radius")} className={field} /></label>
              <label className={label}>{t("Age from")}<input type="number" min={18} max={AGE_MAX} value={v.ageMin} onChange={set("ageMin")} className={field} /></label>
              <label className={label}>{t("Age to (65+)")}<input type="number" min={18} max={AGE_MAX} value={v.ageMax} onChange={set("ageMax")} className={field} /></label>
            </div>
            {interests.length > 0 && (
              <div data-testid="magic-interests">
                <p className={label}>{t("Interested in (Facebook and Instagram)")}</p>
                <ul className="mt-1 flex flex-wrap gap-2">
                  {interests.map((i) => (
                    <li key={i.id}>
                      <button type="button" onClick={() => setInterests((l) => l.filter((x) => x.id !== i.id))} aria-label={t("Remove {name}", { name: i.name })} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-gray-100 px-4 text-sm text-gray-800 hover:bg-gray-200">{i.name} <span aria-hidden>×</span></button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          <section className={card}>
            <h3 className="text-lg font-bold tracking-tight">{t("Where and for how much")}</h3>
            {plan.channels.map((c) => (
              <div key={c.account} className="space-y-2 rounded-xl p-3 ring-1 ring-gray-200 has-[:checked]:ring-brand-500" data-testid={`magic-${c.platform}`}>
                <div className="flex flex-wrap items-center gap-3">
                  <label className={`flex min-h-11 min-w-0 flex-1 basis-48 items-center gap-3 text-[15px] ${c.problem ? "text-gray-500" : ""}`}>
                    <input type="checkbox" checked={!c.problem && !!on[c.account]} disabled={Boolean(c.problem)} onChange={(e) => { setOn((o) => ({ ...o, [c.account]: e.target.checked })); setSure(false); }} className="h-5 w-5 shrink-0" />
                    <span className="min-w-0"><b>{PLATFORMS[c.platform].label}</b> <span className="text-gray-600">· {c.name}</span></span>
                  </label>
                  {!c.problem && on[c.account] && (
                    <label className="flex items-center gap-2 text-sm text-gray-700">
                      <MoneyInput currency={c.currency} min={1} value={budgets[c.account] ?? ""} onChange={(e) => { setBudgets((o) => ({ ...o, [c.account]: e.target.value })); setSure(false); }} className="w-28" aria-label={t("Budget for a day")} />
                      <span className="whitespace-nowrap">{t("a day")}</span>
                    </label>
                  )}
                </div>
                {c.problem && <p className="text-sm text-gray-700">{t(c.problem)} {c.fix && <a href={c.fix.href} className="font-medium text-brand-700 underline">{t(c.fix.label)}</a>}</p>}
                {!c.problem && !c.fits && <p className="text-sm text-gray-700">{t("This channel cannot do it directly: here the ad only brings people to your website.")}</p>}
                {!c.problem && c.fits && on[c.account] && plan.aim === "sales" && c.goal === "traffic" && <p className="text-sm text-gray-700">{t("Here the ad brings visits to the site; purchases depend on the page it opens.")}</p>}
                {!c.problem && on[c.account] && c.platform === "google_ads" && (
                  <label className={label}>{t("Logo")} <span className="font-normal text-gray-500">{t("(Google Ads: square picture)")}</span>
                    <select value={v.logo} onChange={set("logo")} className={field}>
                      <option value="">{plan.logos.length ? "—" : t("No square pictures in the library yet")}</option>
                      {plan.logos.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                    </select>
                  </label>
                )}
                {!c.problem && on[c.account] && hasPaymentCheck(c.platform) && <PaymentCheck account={c.account} platform={c.platform} externalId={c.externalId} name={c.name} onlyProblems />}
                {error?.account === c.account && <Notice tone="red">{t(error.text)}</Notice>}
              </div>
            ))}
            <label className={label}>{t("Last day")} <span className="font-normal text-gray-500">{t("(empty: until you switch it off)")}</span><input type="date" value={v.end} onChange={set("end")} className={field} data-testid="magic-end" /></label>
          </section>
        </div>
      </div>

      <section className="space-y-3 rounded-2xl border-2 border-brand-500 bg-white p-5" data-testid="magic-publish">
        {error && !error.account && <Notice tone="red">{t(error.text)} {error.text.startsWith("The answer") && <a href={`/app/studio/place?media=${file.id}`} className="underline">{t("Open")}</a>}</Notice>}
        {missing ? <p className="text-[15px] font-medium text-amber-900">{missing}</p> : (
          <p className="text-lg font-semibold text-gray-900">
            {total ? t("Up to {money} a day, up to {total} until {date}.", { money: perDay, total, date: new Date(`${v.end}T12:00:00`).toLocaleDateString(locale, { day: "numeric", month: "long" }) }) : t("Up to {money} a day, until you switch it off.", { money: perDay })}
          </p>
        )}
        {sure ? (
          <div className="space-y-3">
            <p className="text-[15px] text-gray-800">{t("Publish? The money is taken from the card in your ad account. The platform reviews the ad first; then it starts showing. You can switch it off at any time.")}</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={publish} disabled={busy || done || Boolean(missing)} aria-busy={busy} className={main} data-testid="magic-yes">{busy || done ? t("Publishing…") : t("Yes, publish")}</button>
              <button type="button" onClick={() => setSure(false)} disabled={busy || done} className={quiet}>{t("Cancel")}</button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <button type="button" onClick={() => { setError(null); setSure(true); }} disabled={Boolean(missing)} className={main} data-testid="magic-publish-btn">{t("Publish the ad")}</button>
            <a href={`/app/studio/place?media=${file.id}`} className="inline-flex min-h-11 items-center font-medium text-brand-700 underline">{t("All settings by hand")}</a>
          </div>
        )}
      </section>
    </div>
  );
}
