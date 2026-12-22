import { getCompanyContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { loadConfig } from "@/server/config";
import { getWarehouse } from "@/server/warehouse";
import { cachedWarehouseFor } from "@/server/warehouse/readCache";
import { loadProducts } from "@/server/products";
import { getDashboardData, resolveRange } from "@/server/metrics/dashboard";
import { loadCosts, loadFeeRates } from "@/server/profit";
import { DEFAULT_FEES, feeFor, profitRows, skuKey } from "@/lib/profit";
import { fmtInt, fmtMoney } from "@/lib/format";
import { getT } from "@/server/i18n";
import { Card, EmptyState, Notice } from "@/components/ui";
import { ScrollX } from "@/components/ScrollX";
import { ProductsTabs } from "@/components/ProductsTabs";
import { SubmitButton } from "@/components/SubmitButton";
import { saveCostsAction, saveFeesAction } from "./actions";
import { PageHelp } from "@/components/ServiceInfo";

export const dynamic = "force-dynamic";

// Profit per product: net sales minus marketplace fees, the cost of the units, shipping and a
// share of the ad spend. Costs and fee rates are the seller's own, typed here.

const PERIODS = ["7", "28", "90", "365"] as const;
const CHANNEL: Record<string, string> = {
  shopify: "Shopify", woocommerce: "WooCommerce", amazon_seller: "Amazon", walmart_seller: "Walmart", mirakl: "Mirakl", ebay: "eBay", etsy: "Etsy",
};
const money = "w-24 rounded-lg border border-gray-300 px-2 py-1 text-right text-sm tabular-nums";

export default async function ProfitPage({ searchParams }: { searchParams: Promise<{ p?: string; ok?: string; all?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getCompanyContext("analytics");
  const company = ctx.company;
  const db = getPool();
  const cfg = loadConfig();
  const period = (PERIODS as readonly string[]).includes(sp.p ?? "") ? sp.p! : "28";
  const range = resolveRange({ days: Number(period) }, company.timezone);
  const wh = await cachedWarehouseFor(db, company.id, (p) => getWarehouse(p, cfg));
  const [data, costs, rates] = await Promise.all([loadProducts(db, wh, ctx.userId, company.id, range), loadCosts(db, company.id), loadFeeRates(db, company.id)]);
  // Ad spend in the store's currency only (other currencies are not converted).
  const spendBy = data.status === "ok" ? ((await getDashboardData(db, wh, ctx.userId, company.id, range).catch(() => null))?.current?.blended.totals.spendByCurrency ?? {}) : {};
  const adSpend = spendBy[data.currency ?? "USD"] ?? 0;
  const rows = profitRows(data.rows, costs, rates, adSpend);
  const shown = sp.all === "1" ? rows.slice(0, 1000) : rows.slice(0, 100);
  const cur = data.currency ?? "USD";
  const manage = ctx.access === "manage";
  const sum = (k: "net" | "fees" | "cost" | "shipping" | "ads" | "profit") => rows.reduce((s, r) => s + r[k], 0);
  const noCost = rows.filter((r) => r.noCost).length;
  const channels = [...new Set(data.rows.map((r) => r.channel))].filter((c) => c in DEFAULT_FEES);
  const pill = (on: boolean) => `flex min-h-10 shrink-0 items-center rounded-xl px-4 text-[15px] font-medium ${on ? "bg-white text-gray-900 shadow-sm" : "text-gray-600 hover:text-gray-900"}`;
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{t("Products")}</h1>
        <p className="text-sm text-gray-600">{t("What each product really earns: sales minus marketplace fees, what the units cost you, shipping and its share of ads.")}</p>
      </div>
      <ProductsTabs active="profit" />
      <PageHelp id="products_profit" t={t} />
      {sp.ok && <Notice tone="green">{t(sp.ok)}</Notice>}
      <nav aria-label={t("Period")} className="flex w-full gap-1 overflow-x-auto rounded-2xl bg-gray-200/70 p-1 sm:w-fit">
        {PERIODS.map((p) => <a key={p} href={`/app/products/profit?p=${p}`} aria-current={p === period ? "page" : undefined} className={pill(p === period)}>{t("{n} days", { n: p })}</a>)}
      </nav>
      {data.status !== "ok" || rows.length === 0 ? (
        <EmptyState title={t("No sales in this period yet")}>
          <p>{t("Profit appears when a connected store has sales. Connect where you sell in Connectors.")}</p>
        </EmptyState>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-4">
            {[
              [t("Net sales"), sum("net")],
              [t("Fees + costs + shipping"), sum("fees") + sum("cost") + sum("shipping")],
              [t("Ads"), sum("ads")],
              [t("Profit"), sum("profit")],
            ].map(([label, v]) => (
              <Card key={String(label)}>
                <p className="text-xs text-gray-500">{label}</p>
                <p className={`text-xl font-semibold tabular-nums ${label === t("Profit") && Number(v) < 0 ? "text-red-700" : "text-gray-900"}`}>{fmtMoney(Number(v), cur)}</p>
              </Card>
            ))}
          </div>
          {noCost > 0 && <Notice tone="amber">{t("{n} products have no unit cost yet, so their profit is too high. Type what one unit costs you in the table and press Save costs.", { n: noCost })}</Notice>}
          <form action={saveCostsAction}>
            <input type="hidden" name="p" value={period} />
            <Card>
              <ScrollX>
                <table className="w-full text-sm" data-testid="profit-table">
                  <thead className="text-left text-gray-500">
                    <tr>
                      <th className="py-2 pr-4">{t("Product")}</th>
                      <th className="py-2 pr-3 text-right">{t("Units")}</th>
                      <th className="py-2 pr-3 text-right">{t("Net sales")}</th>
                      <th className="py-2 pr-3 text-right">{t("Fees")}</th>
                      <th className="py-2 pr-3 text-right">{t("Unit cost")}</th>
                      <th className="py-2 pr-3 text-right">{t("Shipping per unit")}</th>
                      <th className="py-2 pr-3 text-right">{t("Ads")}</th>
                      <th className="py-2 pr-3 text-right">{t("Profit")}</th>
                      <th className="py-2 text-right">{t("Margin")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((r) => {
                      const c = costs.get(skuKey(r.sku));
                      return (
                        <tr key={r.sku} className="border-t border-gray-100 align-top">
                          <td className="py-2 pr-4">
                            <span className="font-medium text-gray-900">{r.product || r.sku}</span>
                            <span className="block font-mono text-xs text-gray-500">{r.sku} · {r.channels.map((ch) => CHANNEL[ch] ?? ch).join(", ")}</span>
                            <input type="hidden" name="sku" value={r.sku} />
                          </td>
                          <td className="py-2 pr-3 text-right tabular-nums">{fmtInt(r.units)}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{fmtMoney(r.net, cur)}</td>
                          <td className="py-2 pr-3 text-right tabular-nums text-gray-600">{fmtMoney(r.fees, cur)}</td>
                          <td className="py-2 pr-3 text-right">
                            {manage ? <input name="unit_cost" inputMode="decimal" defaultValue={c?.unitCost ?? ""} placeholder="—" aria-label={t("Unit cost")} className={`${money} ${r.noCost ? "border-amber-400" : ""}`} /> : fmtMoney(c?.unitCost ?? null, cur)}
                          </td>
                          <td className="py-2 pr-3 text-right">
                            {manage ? <input name="ship_cost" inputMode="decimal" defaultValue={c?.shipCost ?? ""} placeholder="0" aria-label={t("Shipping per unit")} className={money} /> : fmtMoney(c?.shipCost ?? null, cur)}
                          </td>
                          <td className="py-2 pr-3 text-right tabular-nums text-gray-600">{fmtMoney(r.ads, cur)}</td>
                          <td className={`py-2 pr-3 text-right font-semibold tabular-nums ${r.profit < 0 ? "text-red-700" : "text-gray-900"}`}>{fmtMoney(r.profit, cur)}</td>
                          <td className={`py-2 text-right tabular-nums ${r.margin !== null && r.margin < 0 ? "text-red-700" : "text-gray-600"}`}>{r.margin === null ? "—" : `${r.margin}%`}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </ScrollX>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                {manage && <SubmitButton pendingText={t("Saving…")}>{t("Save costs")}</SubmitButton>}
                {rows.length > shown.length && <a href={`/app/products/profit?p=${period}&all=1`} className="text-sm text-brand-700 hover:underline">{t("Show all {n}", { n: rows.length })}</a>}
              </div>
              <p className="mt-3 text-xs text-gray-500">{t("Ads: all ad spend of the period (Google, Meta, Yelp…) split over the products by their share of sales. Fees are estimates from the rates below.")}</p>
            </Card>
          </form>
        </>
      )}
      {channels.length > 0 && (
        <Card>
          <h2 className="font-semibold text-gray-900">{t("Marketplace fees")}</h2>
          <p className="mt-1 text-sm text-gray-600">{t("Usual rates are filled in. Change them to your own plan or category.")}</p>
          <form action={saveFeesAction} className="mt-3 space-y-2">
            <input type="hidden" name="p" value={period} />
            {channels.map((ch) => {
              const f = feeFor(ch, rates);
              return (
                <div key={ch} className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="w-28 font-medium text-gray-800">{CHANNEL[ch] ?? ch}</span>
                  <label className="flex items-center gap-1">
                    <input name={`pct:${ch}`} inputMode="decimal" defaultValue={f.pct} disabled={!manage} className={money} aria-label={t("Percent of the sale")} /> %
                  </label>
                  <span>+</span>
                  <label className="flex items-center gap-1">
                    <input name={`per:${ch}`} inputMode="decimal" defaultValue={f.perOrder} disabled={!manage} className={money} aria-label={t("Per order")} /> {t("per order")}
                  </label>
                  <span className="basis-full text-xs text-gray-500 sm:basis-auto">{t(DEFAULT_FEES[ch]!.note)}</span>
                </div>
              );
            })}
            {manage && <SubmitButton pendingText={t("Saving…")}>{t("Save fees")}</SubmitButton>}
          </form>
        </Card>
      )}
    </div>
  );
}
