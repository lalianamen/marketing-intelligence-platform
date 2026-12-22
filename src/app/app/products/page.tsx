import { getCompanyContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { loadConfig } from "@/server/config";
import { getWarehouse } from "@/server/warehouse";
import { cachedWarehouseFor } from "@/server/warehouse/readCache";
import { loadProducts } from "@/server/products";
import { resolveRange } from "@/server/metrics/dashboard";
import { addDays, localDate } from "@/lib/dates";
import { crossChannel, sortProducts, unitsBySku, type ProductSort } from "@/lib/products";
import { fmtInt, fmtMoney } from "@/lib/format";
import { getT } from "@/server/i18n";
import { Card, EmptyState, LinkButton, Notice } from "@/components/ui";
import { ScrollX } from "@/components/ScrollX";
import { ProductsTabs } from "@/components/ProductsTabs";
import { PageHelp } from "@/components/ServiceInfo";

// Products: which products sell, where, and which come back. One table over every store and
// marketplace (Amazon, Shopify, Walmart, Home Depot / Lowe's via Mirakl, WooCommerce).

const PERIODS = ["this_month", "last_month", "7", "28", "90"] as const;
type Period = (typeof PERIODS)[number];
const PERIOD_LABEL: Record<Period, string> = { this_month: "This month", last_month: "Last month", "7": "7 days", "28": "28 days", "90": "90 days" };
const SORTS: { id: ProductSort; label: string }[] = [
  { id: "net", label: "Net sales" },
  { id: "units", label: "Units" },
  { id: "refunds", label: "Refunds" },
  { id: "refund_rate", label: "Refund %" },
];

function periodRange(p: Period, tz: string): { from: string; to: string } {
  const today = localDate(new Date(), tz);
  const first = `${today.slice(0, 8)}01`;
  if (p === "this_month") {
    const yesterday = addDays(today, -1);
    return yesterday < first ? { from: first, to: first } : { from: first, to: yesterday };
  }
  if (p === "last_month") {
    const end = addDays(first, -1);
    return { from: `${end.slice(0, 8)}01`, to: end };
  }
  return resolveRange({ days: Number(p) }, tz);
}

export default async function ProductsPage({ searchParams }: { searchParams: Promise<{ p?: string; sort?: string; channel?: string; all?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getCompanyContext("analytics");
  const company = ctx.company;
  const db = getPool();
  const cfg = loadConfig();
  const period: Period = (PERIODS as readonly string[]).includes(sp.p ?? "") ? (sp.p as Period) : "28";
  const sort: ProductSort = SORTS.some((s) => s.id === sp.sort) ? (sp.sort as ProductSort) : "net";
  const range = periodRange(period, company.timezone);
  const wh = await cachedWarehouseFor(db, company.id, (p) => getWarehouse(p, cfg));
  const data = await loadProducts(db, wh, ctx.userId, company.id, range);
  const cur = data.currency ?? "USD";
  const channel = data.channels.some((c) => c.channel === sp.channel) ? sp.channel! : null;
  const rows = sortProducts(data.rows.filter((r) => !channel || r.channel === channel), sort);
  const shown = sp.all === "1" ? rows.slice(0, 2000) : rows.slice(0, 100);
  const totalNet = data.channels.reduce((s, c) => s + c.sales - c.refunds, 0);
  const totalUnits = data.channels.reduce((s, c) => s + c.units, 0);
  const totalRefunds = data.channels.reduce((s, c) => s + c.refunds, 0);
  const totalSales = data.channels.reduce((s, c) => s + c.sales, 0);
  const many = crossChannel(data.rows).slice(0, 10);
  const sold = unitsBySku(data.rows);
  const google = data.google.slice(0, sp.all === "1" ? 500 : 30);
  const link = (o: Partial<{ p: string; sort: string; channel: string | null; all: string }>) => {
    const q = new URLSearchParams();
    q.set("p", o.p ?? period);
    if ((o.sort ?? sort) !== "net") q.set("sort", o.sort ?? sort);
    const ch = o.channel === undefined ? channel : o.channel;
    if (ch) q.set("channel", ch);
    if (o.all) q.set("all", o.all);
    return `/app/products?${q.toString()}`;
  };
  const pill = (active: boolean) => `flex min-h-10 shrink-0 items-center rounded-xl px-4 text-[15px] font-medium ${active ? "bg-white text-gray-900 shadow-sm" : "text-gray-600 hover:text-gray-900"}`;
  const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 1000) / 10}%` : "—");

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{t("Products")}</h1>
        <p className="text-sm text-gray-600">{t("Which products sell, on which store or marketplace, and which ones come back. From every connected store.")}</p>
      </div>

      <ProductsTabs active="sales" />
      <PageHelp id="products_sales" t={t} />

      <nav aria-label={t("Period")} className="flex w-full gap-1 overflow-x-auto rounded-2xl bg-gray-200/70 p-1 sm:w-fit">
        {PERIODS.map((p) => <a key={p} href={link({ p })} aria-current={p === period ? "page" : undefined} className={pill(p === period)}>{t(PERIOD_LABEL[p])}</a>)}
      </nav>

      {data.status === "no_stores" && (
        <EmptyState title={t("No store connected yet")}>
          <p>{t("Connect where you sell (Amazon, Shopify, Walmart, Home Depot, Lowe's, WooCommerce…) and the products appear here after the first load.")}</p>
          {ctx.access === "manage" && <div className="mt-4"><LinkButton href="/app/connections/new">{t("Connect a store")}</LinkButton></div>}
        </EmptyState>
      )}
      {(data.status === "preparing" || data.status === "no_dataset") && <Notice tone="blue">{t("This company's data space is still being prepared. Products appear after the first load.")}</Notice>}
      {data.status === "ok" && data.rows.length === 0 && data.google.length === 0 && <Notice tone="blue">{t("No sales in this period yet. If you connected a store just now, the first load takes a few minutes (Amazon prepares its report in the background).")}</Notice>}

      {data.status === "ok" && data.rows.length > 0 && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { label: t("Net sales"), value: fmtMoney(totalNet, cur) },
              { label: t("Units sold"), value: fmtInt(totalUnits) },
              { label: t("Refunds"), value: `${fmtMoney(totalRefunds, cur)} · ${pct(totalRefunds, totalSales)}` },
              { label: t("Products sold"), value: fmtInt(data.rows.length) },
            ].map((k) => (
              <div key={k.label} className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
                <p className="text-sm text-gray-500">{k.label}</p>
                <p className="mt-1 text-2xl font-semibold text-gray-900">{k.value}</p>
              </div>
            ))}
          </div>

          <Card title={t("By store and marketplace")}>
            <ScrollX>
              <table className="w-full text-sm">
                <thead className="text-left text-gray-500">
                  <tr><th className="py-2 pr-4">{t("Where")}</th><th className="py-2 pr-4 text-right">{t("Net sales")}</th><th className="py-2 pr-4 text-right">{t("Share")}</th><th className="py-2 pr-4 text-right">{t("Units")}</th><th className="py-2 pr-4 text-right">{t("Refund %")}</th><th className="py-2 text-right">{t("Products")}</th></tr>
                </thead>
                <tbody>
                  {data.channels.map((c) => (
                    <tr key={c.channel} className="border-t border-gray-100">
                      <td className="py-2 pr-4"><a href={link({ channel: channel === c.channel ? null : c.channel })} className={`font-medium hover:underline ${channel === c.channel ? "text-brand-700" : "text-gray-900"}`}>{c.channel}</a></td>
                      <td className="py-2 pr-4 text-right tabular-nums">{fmtMoney(c.sales - c.refunds, cur)}</td>
                      <td className="py-2 pr-4 text-right tabular-nums">{pct(c.sales - c.refunds, totalNet)}</td>
                      <td className="py-2 pr-4 text-right tabular-nums">{fmtInt(c.units)}</td>
                      <td className="py-2 pr-4 text-right tabular-nums">{pct(c.refunds, c.sales)}</td>
                      <td className="py-2 text-right tabular-nums">{fmtInt(c.products)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollX>
          </Card>

          <Card
            title={channel ? t("Products on {where}", { where: channel }) : t("All products")}
            actions={channel ? <a href={link({ channel: null })} className="text-sm font-medium text-brand-700 hover:underline">{t("Show all stores")}</a> : undefined}
          >
            <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
              <span className="text-gray-500">{t("Sort by")}</span>
              {SORTS.map((s) => <a key={s.id} href={link({ sort: s.id })} className={`rounded-lg px-3 py-1.5 ${s.id === sort ? "bg-brand-600 text-white" : "bg-gray-100 text-gray-700 hover:bg-gray-200"}`}>{t(s.label)}</a>)}
            </div>
            <ScrollX>
              <table className="w-full text-sm" data-testid="products-table">
                <thead className="text-left text-gray-500">
                  <tr><th className="py-2 pr-4">{t("Product")}</th><th className="py-2 pr-4">{t("Where")}</th><th className="py-2 pr-4 text-right">{t("Units")}</th><th className="py-2 pr-4 text-right">{t("Orders")}</th><th className="py-2 pr-4 text-right">{t("Net sales")}</th><th className="py-2 pr-4 text-right">{t("Refunds")}</th><th className="py-2 text-right">{t("Refund %")}</th></tr>
                </thead>
                <tbody>
                  {shown.map((r) => {
                    const rate = r.sales > 0 ? r.refunds / r.sales : 0;
                    return (
                      <tr key={`${r.channel}|${r.sku}|${r.product}`} className="border-t border-gray-100 align-top">
                        <td className="py-2 pr-4"><span className="font-medium text-gray-900">{r.product}</span>{r.sku && r.sku !== r.product && <span className="block font-mono text-xs text-gray-500">{r.sku}</span>}</td>
                        <td className="py-2 pr-4 whitespace-nowrap">{r.channel}</td>
                        <td className="py-2 pr-4 text-right tabular-nums">{fmtInt(r.units)}</td>
                        <td className="py-2 pr-4 text-right tabular-nums">{fmtInt(r.orders)}</td>
                        <td className="py-2 pr-4 text-right tabular-nums">{fmtMoney(r.sales - r.refunds, cur)}</td>
                        <td className="py-2 pr-4 text-right tabular-nums">{r.refunds > 0 ? fmtMoney(r.refunds, cur) : "—"}</td>
                        <td className={`py-2 text-right tabular-nums ${rate >= 0.1 ? "font-semibold text-red-700" : ""}`}>{pct(r.refunds, r.sales)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </ScrollX>
            {rows.length > shown.length && <p className="mt-3 text-sm"><a href={link({ all: "1" })} className="font-medium text-brand-700 hover:underline">{t("Show all {n} products", { n: rows.length })}</a></p>}
            {data.truncated && <p className="mt-2 text-xs text-gray-500">{t("Only the biggest products are shown; there are more in this period.")}</p>}
            <p className="mt-2 text-xs text-gray-500">{t("Net sales = money for the products after discounts, minus refunds; without tax and shipping. Refund % in red: 10% or more.")}</p>
          </Card>

          {many.length > 0 && (
            <Card title={t("Same product, several stores: where it sells best")}>
              <ul className="space-y-2 text-sm">
                {many.map((m) => (
                  <li key={m.sku} className="flex flex-wrap items-baseline gap-x-2">
                    <span className="font-medium text-gray-900">{m.product}</span>
                    <span className="text-gray-600">{m.channels.map((c) => `${c.channel} ${fmtMoney(c.net, cur)}`).join(" · ")}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}

      {data.status === "ok" && google.length > 0 && (
        <Card title={t("On Google: shown and clicked")}>
          <ScrollX>
            <table className="w-full text-sm" data-testid="google-products">
              <thead className="text-left text-gray-500">
                <tr>
                  <th className="py-2 pr-4">{t("Product")}</th>
                  <th className="py-2 pr-4 text-right">{t("Free: shown")}</th>
                  <th className="py-2 pr-4 text-right">{t("Free: clicks")}</th>
                  <th className="py-2 pr-4 text-right">{t("Ads: clicks")}</th>
                  <th className="py-2 pr-4 text-right">{t("Click rate")}</th>
                  <th className="py-2 text-right">{t("Units sold")}</th>
                </tr>
              </thead>
              <tbody>
                {google.map((g) => {
                  const units = g.sku ? sold.get(g.sku.toLowerCase()) : undefined;
                  return (
                    <tr key={`${g.sku}|${g.product}`} className="border-t border-gray-100 align-top">
                      <td className="py-2 pr-4"><span className="font-medium text-gray-900">{g.product}</span>{g.sku && g.sku !== g.product && <span className="block font-mono text-xs text-gray-500">{g.sku}</span>}</td>
                      <td className="py-2 pr-4 text-right tabular-nums">{fmtInt(g.freeImpressions)}</td>
                      <td className="py-2 pr-4 text-right tabular-nums">{fmtInt(g.freeClicks)}</td>
                      <td className="py-2 pr-4 text-right tabular-nums">{g.adClicks ? fmtInt(g.adClicks) : "—"}</td>
                      <td className="py-2 pr-4 text-right tabular-nums">{pct(g.freeClicks + g.adClicks, g.freeImpressions + g.adImpressions)}</td>
                      <td className="py-2 text-right tabular-nums">{units === undefined ? "—" : fmtInt(units)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </ScrollX>
          <p className="mt-2 text-xs text-gray-500">{t("From Google Merchant Center. Units sold: the same SKU in your connected stores; “—” when the IDs differ.")}</p>
        </Card>
      )}
    </div>
  );
}
