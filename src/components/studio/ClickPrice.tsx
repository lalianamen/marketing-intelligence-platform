"use client";

import { useT } from "@/components/I18nProvider";
import { fmtMoney } from "@/lib/format";
import { forecastClick, PRICE_SOURCE, TRADE_IDS, TRADES, type PriceInput, type TradeId } from "@/lib/studio/clickPrice";

/** The rough price of one click; it follows the form. Always says that it is an estimate and where it comes from. */
export function ClickPrice({ x, currency, onTrade }: { x: PriceInput; currency: string | null; onTrade: (id: TradeId) => void }) {
  const t = useT();
  const f = forecastClick(x);
  // The published prices are in dollars; only the account's own price is in its currency.
  const cur = f.from === "own" ? currency : "USD";
  const other = f.from === "trade" && currency !== null && currency !== "USD";
  const money = (v: number) => fmtMoney(v, cur);
  return (
    <>
      {/* Sits in the form itself, so the price stays in sight at the bottom of the screen while settings above change. */}
      <div className="sticky bottom-20 z-10 lg:bottom-2 !mb-0 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-t-xl border border-brand-300 bg-brand-50 px-4 py-3 text-sm shadow-lg" data-testid="click-price">
        <p aria-live="polite">
          <span className="block font-semibold text-gray-900">{t("Click price calculator")}</span>
          <span className="text-xl font-bold tracking-tight text-gray-900" data-testid="click-price-range">{f.high - f.low < 0.01 ? money(f.high) : `${money(f.low)} – ${money(f.high)}`}</span>{" "}
          <span className="text-gray-700">{t("for one click")}</span>
        </p>
        <span className="rounded-lg bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-900">{t("A rough forecast, not an exact price")}</span>
      </div>
      <div className="rounded-b-xl border border-t-0 border-brand-300 bg-brand-50 px-4 py-3 text-sm" data-testid="click-price-why">
        <div className="mb-3 grid gap-4 empty:hidden lg:grid-cols-2">
          <div>
            {f.clicks && !other && (
              <p className="text-gray-700">
                {f.clicks.to < 1 ? t("Your daily budget is less than one click.") : t("Your budget: about {from}–{to} clicks a day.", { from: f.clicks.from, to: f.clicks.to })}
              </p>
            )}
            {f.limitTooLow && !other && <p className="mt-1 text-amber-800">{t("Your limit is below the usual price: the ad will be shown rarely.")}</p>}
          </div>
          <div className="space-y-3">
            {f.from === "trade" && (
              <label className="block font-medium text-gray-800">
                {t("Your trade")}
                <select value={x.trade} onChange={(e) => onTrade(e.target.value as TradeId)} className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-normal" data-testid="click-price-trade">
                  {TRADE_IDS.map((id) => <option key={id} value={id}>{t(TRADES[id].label)}</option>)}
                </select>
              </label>
            )}
            {f.steps.length > 0 && (
              <div>
                <p className="font-medium text-gray-800">{t("What your settings change")}</p>
                <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-gray-700" data-testid="click-price-steps">
                  {f.steps.map((s) => <li key={s.text}>{t(s.text)} <b className={s.percent > 0 ? "text-amber-800" : "text-green-800"}>{s.percent > 0 ? "+" : "−"}{Math.abs(s.percent)}%</b></li>)}
                </ul>
              </div>
            )}
          </div>
        </div>
        <p className="text-xs text-gray-600">
          {f.from === "own"
            ? t("Based on {n} clicks of your own search ads in the last 90 days.", { n: x.own!.clicks })
            : <>{t("Based on the usual US price in your trade: {price}.", { price: money(TRADES[x.trade].price) })}{" "}<a href={PRICE_SOURCE} target="_blank" rel="noopener noreferrer" className="font-medium underline">{t("WordStream study, 13,474 campaigns, 2025–2026")}</a>.</>}{" "}
          {t("The percentages for settings are our own assumption. Google sets the real price at an auction for every search.")}{" "}
          {f.from === "trade" && t("After 30 clicks of your own ads, the calculator switches to your real price.")}
        </p>
      </div>
    </>
  );
}
