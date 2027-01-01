import { getCompanyContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { listOrders, orderChannels } from "@/server/orders";
import { getLocale, getT } from "@/server/i18n";
import { ORDER_GROUPS, trackingUrl, type OrderGroup } from "@/lib/orders";
import { fmtInt, fmtMoney } from "@/lib/format";
import { Badge, Card, EmptyState } from "@/components/ui";
import { ScrollX } from "@/components/ScrollX";
import { ProductsTabs } from "@/components/ProductsTabs";
import { PageHelp } from "@/components/ServiceInfo";

export const dynamic = "force-dynamic";

// All orders from every store and marketplace in one list, newest first: what was bought, where,
// its status and the parcel's tracking number.

const CHANNEL: Record<string, string> = {
  shopify: "Shopify", woocommerce: "WooCommerce", amazon_seller: "Amazon", walmart_seller: "Walmart", mirakl: "Mirakl", ebay: "eBay", etsy: "Etsy",
};
const DAYS = [7, 30, 90, 365] as const;
const TONE: Record<OrderGroup, "green" | "red" | "gray" | "amber"> = { open: "amber", shipped: "gray", delivered: "green", cancelled: "red", refunded: "red" };

export default async function OrdersPage({ searchParams }: { searchParams: Promise<{ days?: string; channel?: string; q?: string; group?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const locale = await getLocale();
  const ctx = await getCompanyContext("studio");
  const db = getPool();
  const days = DAYS.find((d) => String(d) === sp.days) ?? 30;
  const channels = await orderChannels(db, ctx.company.id);
  const channel = channels.includes(sp.channel ?? "") ? sp.channel : undefined;
  const group = ORDER_GROUPS.find((g) => g.id === sp.group && g.id !== "all")?.id as OrderGroup | undefined;
  const q = (sp.q ?? "").trim().slice(0, 100) || undefined;
  const { orders, counts } = await listOrders(db, ctx.company.id, { days, channel, q, group });
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const link = (over: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    const all = { days: String(days), channel, q, group, ...over };
    for (const [k, v] of Object.entries(all)) if (v) p.set(k, v);
    return `/app/products/orders?${p}`;
  };
  const when = (iso: string) => new Date(iso).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short", timeZone: ctx.company.timezone });
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{t("Products")}</h1>
        <p className="text-sm text-gray-600">{t("Every order from every store and marketplace in one list: what was bought, where, its status and the tracking number.")}</p>
      </div>
      <ProductsTabs active="orders" />
      <PageHelp id="products_orders" t={t} />
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {ORDER_GROUPS.map((g) => {
          const on = (group ?? "all") === g.id;
          const n = g.id === "all" ? total : counts[g.id as OrderGroup];
          return (
            <a key={g.id} href={link({ group: g.id === "all" ? undefined : g.id })} aria-current={on ? "page" : undefined} className={`rounded-full px-3 py-1.5 ${on ? "bg-gray-900 text-white" : "bg-gray-100 text-gray-700 hover:bg-gray-200"}`}>
              {t(g.label)} <span className="tabular-nums opacity-70">{fmtInt(n)}</span>
            </a>
          );
        })}
      </div>
      <form className="flex flex-wrap items-center gap-2 text-sm" action="/app/products/orders">
        {group && <input type="hidden" name="group" value={group} />}
        <select name="days" defaultValue={String(days)} className="rounded-lg border border-gray-300 px-3 py-2">
          {DAYS.map((d) => <option key={d} value={d}>{t("Last {n} days", { n: d })}</option>)}
        </select>
        <select name="channel" defaultValue={channel ?? ""} className="rounded-lg border border-gray-300 px-3 py-2">
          <option value="">{t("All stores")}</option>
          {channels.map((c) => <option key={c} value={c}>{CHANNEL[c] ?? c}</option>)}
        </select>
        <input name="q" defaultValue={q} placeholder={t("Order, SKU, product or tracking")} className="rounded-lg border border-gray-300 px-3 py-2" />
        <button className="inline-flex items-center justify-center min-h-11 rounded-xl bg-gray-900 px-4 py-2 font-semibold text-white text-[15px]">{t("Show")}</button>
      </form>
      {orders.length === 0 ? (
        <EmptyState title={t("No orders here yet")}>
          <p>{t("Orders appear after the next load of a connected store (Shopify, WooCommerce, Amazon, Walmart, eBay, Etsy, Mirakl). Connect one in Connectors.")}</p>
        </EmptyState>
      ) : (
        <Card>
          <ScrollX>
            <table className="w-full text-sm" data-testid="orders-table">
              <thead className="text-left text-gray-500">
                <tr>
                  <th className="py-2 pr-4">{t("Date")}</th>
                  <th className="py-2 pr-4">{t("Store")}</th>
                  <th className="py-2 pr-4">{t("Order")}</th>
                  <th className="py-2 pr-4">{t("Products")}</th>
                  <th className="py-2 pr-4 text-right">{t("Amount")}</th>
                  <th className="py-2 pr-4">{t("Status")}</th>
                  <th className="py-2">{t("Tracking")}</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((o) => {
                  const url = trackingUrl(o.tracking);
                  return (
                    <tr key={`${o.connectionId}|${o.orderId}`} className="border-t border-gray-100 align-top">
                      <td className="whitespace-nowrap py-2 pr-4 text-gray-600">{when(o.orderedAt)}</td>
                      <td className="py-2 pr-4">{CHANNEL[o.channel] ?? o.channel}<span className="block text-xs text-gray-500">{o.account}</span></td>
                      <td className="py-2 pr-4 font-mono text-xs">{o.orderId.replace(/^gid:\/\/shopify\/Order\//, "#")}</td>
                      <td className="py-2 pr-4">
                        {o.items.slice(0, 4).map((i) => (
                          <span key={i.sku} className="block">{fmtInt(i.units)} × {i.title || i.sku} <span className="font-mono text-xs text-gray-500">{i.sku}</span></span>
                        ))}
                        {o.items.length > 4 && <span className="block text-xs text-gray-500">{t("+{n} more", { n: o.items.length - 4 })}</span>}
                      </td>
                      <td className="py-2 pr-4 text-right tabular-nums">
                        {fmtMoney(o.sales, o.currency)}
                        {o.refunds > 0 && <span className="block text-xs text-red-700">−{fmtMoney(o.refunds, o.currency)}</span>}
                      </td>
                      <td className="py-2 pr-4">
                        <Badge tone={TONE[o.group]}>{t(ORDER_GROUPS.find((g) => g.id === o.group)!.label)}</Badge>
                        {o.status && <span className="mt-0.5 block text-xs text-gray-500">{o.status}</span>}
                      </td>
                      <td className="py-2 font-mono text-xs">
                        {o.tracking ? (url ? <a href={url} target="_blank" rel="noopener noreferrer" className="text-brand-700 hover:underline">{o.tracking} ↗</a> : o.tracking) : <span className="text-gray-400">—</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </ScrollX>
          {orders.length >= 300 && <p className="mt-2 text-xs text-gray-500">{t("Showing the newest 300. Narrow the list with the filters above.")}</p>}
        </Card>
      )}
    </div>
  );
}
