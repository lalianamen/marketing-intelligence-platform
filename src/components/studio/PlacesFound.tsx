"use client";

import { useEffect, useState } from "react";
import { useT } from "@/components/I18nProvider";
import { checkPlacesAction, type WhereForm } from "@/app/app/search-ads/actions";

type Answer = Awaited<ReturnType<typeof checkPlacesAction>>;

/** Under the typed places: what Google understood, before the ad is made. */
export function PlacesFound({ account, where }: { account: string; where: WhereForm }) {
  const t = useT();
  const [got, setGot] = useState<{ key: string; answer: Answer } | null>(null);
  const places = where.places.trim();
  const key = `${account}|${places}`;
  useEffect(() => {
    if (!places) return;
    let on = true;
    const timer = setTimeout(() => {
      checkPlacesAction(account, where)
        .then((answer) => on && setGot({ key, answer }))
        .catch(() => undefined); // creating the ad checks the places again
    }, 900);
    return () => {
      on = false;
      clearTimeout(timer);
    };
    // Only the typed places and the account matter here, not the radius or the hours.
  }, [key]);
  const a = places && got?.key === key ? got.answer : null;
  return (
    <div className="mt-1 space-y-1 text-sm empty:hidden" aria-live="polite" data-testid="places-found">
      {a && !a.ok && <p className="text-red-700">{t(a.problem.text, a.problem.vars)}</p>}
      {a?.ok && a.check.missing.length > 0 && (
        <p className="text-red-700">{t("Google does not know these places: {list}. Correct or remove them.", { list: a.check.missing.join("; ") })}</p>
      )}
      {a?.ok && a.check.missing.length === 0 && <p className="text-green-800">✓ {t("Every place is understood. Places in the list: {n}.", { n: a.check.cities.length + a.check.whole.length })}</p>}
      {a?.ok && a.check.whole.length > 0 && (
        <details className="text-gray-700">
          <summary className="cursor-pointer">{t("Shown as whole places, without a radius: {n}", { n: a.check.whole.length })}</summary>
          <ul className="mt-1 space-y-0.5">{a.check.whole.map((w) => <li key={w.q}>{w.q} = {w.name}</li>)}</ul>
        </details>
      )}
    </div>
  );
}
