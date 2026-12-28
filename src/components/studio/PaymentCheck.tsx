"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import { paymentAction } from "@/app/app/studio/actions";
import { useT } from "@/components/I18nProvider";
import { fmtMoney } from "@/lib/format";
import { PAYMENT_TEXT, paymentUrl, type PaymentInfo, type PaymentPlatform } from "@/lib/studio/payment";

// Can this ad account pay? Asked from the platform while the page is open. After the person goes to
// the platform's payment page and comes back, it is asked again by itself.

interface Known {
  info: PaymentInfo | null;
  loading: boolean;
}
// One answer per ad account for the whole page: the form and the list of ads show the same thing.
const known = new Map<string, Known>();
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};
function put(account: string, k: Known) {
  known.set(account, k);
  listeners.forEach((fn) => fn());
}

function check(account: string): void {
  const before = known.get(account);
  if (before?.loading) return;
  put(account, { info: before?.info ?? null, loading: true });
  void paymentAction(account)
    .then((r) => (r.ok ? r.value : ({ state: "unknown" } as PaymentInfo)))
    .catch((): PaymentInfo => ({ state: "unknown" }))
    .then((info) => put(account, { info, loading: false }));
}

/** onlyProblems: nothing is shown unless something stops the ads. */
export function PaymentCheck({ account, platform, externalId, name, onlyProblems = false }: { account: string; platform: PaymentPlatform; externalId: string; name: string; onlyProblems?: boolean }) {
  const t = useT();
  const k = useSyncExternalStore(subscribe, () => known.get(account), () => undefined);
  const left = useRef(false);

  useEffect(() => {
    if (!known.has(account)) check(account);
    const back = () => {
      if (!left.current || document.visibilityState !== "visible") return;
      left.current = false;
      check(account);
    };
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, [account]);

  const info = k?.info;
  if (!info) return onlyProblems ? null : <p className="text-xs text-gray-500">{t("Checking the payment…")}</p>;
  const say = PAYMENT_TEXT[info.state];
  if (onlyProblems && !say.bad) return null;
  const who = platform === "meta_ads" ? "Meta" : "Google";
  const link = (className: string) => (
    <a href={paymentUrl(platform, externalId)} target="_blank" rel="noopener noreferrer" onClick={() => (left.current = true)} className={className} data-testid="payment-link">
      {t(say.button)} ↗
    </a>
  );

  if (!say.bad)
    return (
      <p className="text-sm text-gray-600" data-testid="payment-check" data-state={info.state}>
        {info.state === "ok" ? "✓ " : ""}
        {t(say.title, { who })}
        {info.method ? `: ${info.method}` : ""}
        {say.text ? ` ${t(say.text, { who })}` : ""} {link("font-medium text-brand-700 underline")}
      </p>
    );
  return (
    <div role="status" className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950" data-testid="payment-check" data-state={info.state}>
      <p className="font-semibold">⚠ {t(say.title, { who })}</p>
      {info.owed ? <p>{t("To pay: {money}", { money: fmtMoney(info.owed, info.currency) })}</p> : null}
      <p>{t(say.text, { who })}</p>
      <div className="flex flex-wrap items-center gap-3">
        {link("inline-flex min-h-10 items-center rounded-xl bg-brand-600 px-4 py-2 font-semibold text-white hover:bg-brand-700")}
        <button type="button" onClick={() => check(account)} disabled={k?.loading} className="font-medium text-brand-700 underline disabled:text-gray-500" data-testid="payment-again">
          {k?.loading ? t("Checking the payment…") : t("Check again")}
        </button>
      </div>
      <p className="text-xs text-amber-900">{t("Ad account: {name}. The card is entered at {who}; this platform never sees its number.", { name, who })}</p>
    </div>
  );
}
