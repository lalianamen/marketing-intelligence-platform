"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { readBusinessAction, saveStartAction } from "@/app/app/start/actions";
import { useT } from "@/components/I18nProvider";
import { Button, Card, Notice } from "@/components/ui";
import { emptyFacts, MAX_PLACES_START, MAX_SERVICES, RADII, type StartFacts } from "@/lib/start/facts";
import { isKind, isLocalKind, KIND_IDS, kindOf } from "@/lib/start/kinds";

// Two small screens: the site address, then what the platform understood, to correct and confirm.

const input = "mt-1.5 block min-h-12 w-full rounded-xl border border-gray-300 bg-white px-4 py-2.5 text-base";
const label = "block text-base font-semibold text-gray-900";
const quiet = "min-h-11 text-[15px] font-medium text-brand-700 hover:underline disabled:opacity-50";

export function StartForm({ saved, hasAi, onDone }: { saved?: StartFacts; hasAi: boolean; onDone?: () => void }) {
  const t = useT();
  const [address, setAddress] = useState("");
  const [facts, setFacts] = useState<StartFacts | null>(saved ?? null);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, start] = useTransition();

  const read = () =>
    start(async () => {
      setError("");
      try {
        const r = await readBusinessAction(address);
        if (!r.ok) return setError(r.error);
        const found = r.value.facts.services.length > 0 || r.value.facts.places.length > 0;
        setNote(!r.value.read ? "The site did not open for us. Fill in a few lines yourself." : found ? "" : "The site opened, but says little in words. Fill in a few lines yourself.");
        setFacts(r.value.facts);
      } catch {
        setError("Something went wrong. Please try again.");
      }
    });

  if (!facts)
    return (
      <Card>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); read(); }}>
          <label className={label}>
            {t("The address of your website")}
            <input value={address} onChange={(e) => setAddress(e.target.value)} inputMode="url" autoCapitalize="none" autoCorrect="off" maxLength={300} placeholder="your-site.com" className={`${input} text-lg`} required data-testid="start-address" />
          </label>
          {error && <Notice tone="red">{t(error)}</Notice>}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <Button disabled={busy || !address.trim()}>{busy ? t("Reading your site…") : t("Continue")}</Button>
            <button type="button" disabled={busy} className={quiet} onClick={() => { setNote(""); setFacts(emptyFacts()); }} data-testid="start-no-site">{t("I have no website")}</button>
          </div>
        </form>
      </Card>
    );
  return <Confirm key={facts.website} first={facts} note={note} hasAi={hasAi} existing={Boolean(saved)} onBack={saved ? onDone : () => setFacts(null)} onDone={onDone} />;
}

function Confirm({ first, note, hasAi, existing, onBack, onDone }: { first: StartFacts; note: string; hasAi: boolean; existing: boolean; onBack?: () => void; onDone?: () => void }) {
  const t = useT();
  const router = useRouter();
  const [f, setF] = useState(first);
  const [own, setOwn] = useState("");
  const [place, setPlace] = useState("");
  const [error, setError] = useState("");
  const [busy, start] = useTransition();
  const set = (patch: Partial<StartFacts>) => setF((x) => ({ ...x, ...patch }));
  const local = isLocalKind(f.kind);
  // The kind's services, the ones found on the site and the person's own, each once.
  const offered = [...new Set([...kindOf(f.kind).services.map((s) => s.name), ...first.services.filter(() => f.kind === first.kind), ...f.services])];
  const full = f.services.length >= MAX_SERVICES;
  const withOwn = (x: StartFacts): StartFacts => (own.trim() && !full ? { ...x, services: [...new Set([...x.services, own.trim()])] } : x);
  const withPlace = (x: StartFacts): StartFacts => {
    const typed = place.split(/[\n;]+/).map((s) => s.trim()).filter(Boolean);
    return typed.length ? { ...x, places: [...new Set([...x.places, ...typed])].slice(0, MAX_PLACES_START) } : x;
  };

  const save = () =>
    start(async () => {
      setError("");
      // What is typed and not yet added counts too.
      const all = withPlace(withOwn(f));
      setF(all);
      setOwn("");
      setPlace("");
      try {
        const r = await saveStartAction(all, existing);
        if (!r.ok) return setError(r.error);
        onDone?.();
        if (existing) router.refresh();
        else router.replace("/app/start");
      } catch {
        setError("Something went wrong. Please try again.");
      }
    });
  const enter = (e: React.KeyboardEvent, add: () => void) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    add();
  };
  const addOwn = () => { setF(withOwn(f)); if (!full) setOwn(""); };
  const addPlace = () => { setF(withPlace(f)); setPlace(""); };
  const chip = "flex min-h-11 cursor-pointer items-center rounded-xl px-3.5 py-2 text-[15px] font-medium text-gray-800 ring-1 ring-gray-300 hover:bg-gray-50 has-[:checked]:bg-brand-50 has-[:checked]:ring-2 has-[:checked]:ring-brand-500 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50 has-[:focus-visible]:outline-2";
  const add = "min-h-12 shrink-0 rounded-xl px-4 text-[15px] font-semibold text-gray-800 ring-1 ring-gray-300 hover:bg-gray-50";

  return (
    <Card title={existing ? t("Correct what we know") : first.website && !note ? t("Is this right? Correct what is not.") : t("Tell us about your business")}>
      <form className="space-y-6" onSubmit={(e) => { e.preventDefault(); save(); }} data-testid="start-confirm">
        {note && <Notice tone="amber">{t(note)}</Notice>}
        <div className="grid gap-4 sm:grid-cols-2">
          <label className={label}>{t("Business name")}<input value={f.name} onChange={(e) => set({ name: e.target.value })} disabled={existing} maxLength={160} required className={`${input} font-normal disabled:bg-gray-50 disabled:text-gray-600`} data-testid="start-name" /></label>
          <label className={label}>{t("Phone for customers")}<input type="tel" value={f.phone} onChange={(e) => set({ phone: e.target.value })} maxLength={30} placeholder="(213) 555-0100" className={`${input} font-normal`} data-testid="start-phone" /></label>
        </div>
        <label className={label}>
          {t("What does your business do?")}
          <select value={f.kind} onChange={(e) => { const k = e.target.value; if (isKind(k)) set({ kind: k, services: k === first.kind ? first.services : [] }); }} disabled={existing} className={`${input} font-normal`} data-testid="start-kind">
            {KIND_IDS.map((k) => <option key={k} value={k}>{t(kindOf(k).label)}</option>)}
          </select>
        </label>
        <fieldset>
          <legend className={label}>{t("What to advertise first?")} <span className="font-normal text-gray-600">{t("up to {n}", { n: MAX_SERVICES })}</span></legend>
          <div className="mt-2 flex flex-wrap gap-2" data-testid="start-services">
            {offered.map((s) => {
              const on = f.services.includes(s);
              return (
                <label key={s} className={chip}>
                  <input type="checkbox" className="sr-only" checked={on} disabled={!on && full} onChange={() => set({ services: on ? f.services.filter((x) => x !== s) : [...f.services, s] })} />
                  {on && <span aria-hidden className="mr-1.5 text-brand-700">✓</span>}{t(s)}
                </label>
              );
            })}
          </div>
          {!full && (
            <div className="mt-2 flex gap-2">
              <input aria-label={t("Another service")} value={own} onChange={(e) => setOwn(e.target.value)} onKeyDown={(e) => enter(e, addOwn)} maxLength={60} placeholder={t("Another service, in English")} className={`${input} mt-0`} data-testid="start-own" />
              <button type="button" onClick={addOwn} className={add}>{t("Add")}</button>
            </div>
          )}
        </fieldset>
        <fieldset>
          <legend className={label}>{t("Where are your customers?")}</legend>
          {f.places.length > 0 && (
            <ul className="mt-2 flex flex-wrap gap-2" data-testid="start-places">
              {f.places.map((p) => (
                <li key={p} className="flex items-center rounded-xl bg-gray-100 pl-3.5 text-[15px] text-gray-900">
                  {p}
                  <button type="button" aria-label={t("Remove {name}", { name: p })} onClick={() => set({ places: f.places.filter((x) => x !== p) })} className="h-11 w-11 shrink-0 text-lg text-gray-600 hover:text-gray-900">×</button>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-2 flex gap-2">
            <input aria-label={t("Add a city")} value={place} onChange={(e) => setPlace(e.target.value)} onKeyDown={(e) => enter(e, addPlace)} maxLength={400} placeholder={t(local ? "City and state: Glendale, CA" : "City, state or United States")} className={`${input} mt-0`} data-testid="start-place" />
            <button type="button" onClick={addPlace} className={add}>{t("Add")}</button>
          </div>
          {local && (
            <label className="mt-3 flex flex-wrap items-center gap-2 text-[15px] text-gray-700">
              {t("and around each city, miles:")}
              <select value={f.radius} onChange={(e) => set({ radius: e.target.value })} className="min-h-11 rounded-xl border border-gray-300 bg-white px-3" data-testid="start-radius">
                {RADII.map((r) => <option key={r}>{r}</option>)}
              </select>
            </label>
          )}
        </fieldset>
        {error && <Notice tone="red">{t(error)}</Notice>}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <Button disabled={busy}>{busy ? t(hasAi ? "Writing the ad, up to a minute…" : "Preparing the ad…") : t(existing ? "Save and prepare again" : "All correct, prepare the ad")}</Button>
          {onBack && <button type="button" disabled={busy} onClick={onBack} className={quiet}>{t(existing ? "Cancel" : "Back")}</button>}
        </div>
      </form>
    </Card>
  );
}
