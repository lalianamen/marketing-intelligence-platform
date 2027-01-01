import { getCompanyContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { listWatches } from "@/server/competitors";
import { listProducts } from "@/server/catalog";
import { priceVerdict } from "@/lib/competitors";
import { fmtMoney } from "@/lib/format";
import { getLocale, getT } from "@/server/i18n";
import { Badge, Card, EmptyState, Notice } from "@/components/ui";
import { ScrollX } from "@/components/ScrollX";
import { ProductsTabs } from "@/components/ProductsTabs";
import { SubmitButton } from "@/components/SubmitButton";
import { addWatchAction, checkWatchAction, removeWatchAction } from "./actions";
import { PageHelp } from "@/components/ServiceInfo";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Competitors: for chosen search words on eBay and Amazon, where the seller's own listing stands
// and what the others charge. Checked every day by itself.

const input = "rounded-xl border border-gray-300 min-h-11 px-3 py-2 text-[15px]";
const VERDICT = {
  cheapest: { tone: "green", text: "You are the cheapest" },
  below_median: { tone: "green", text: "Below the usual price" },
  above_median: { tone: "amber", text: "Above the usual price" },
  unknown: { tone: "gray", text: "Your listing is not in the results" },
} as const;

export default async function CompetitorsPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const locale = await getLocale();
  const ctx = await getCompanyContext("studio");
  const db = getPool();
  const [watches, products] = await Promise.all([listWatches(db, ctx.company.id), listProducts(db, ctx.company.id, { limit: 500 })]);
  const manage = ctx.access === "manage";
  const when = (iso: string) => new Date(iso).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short", timeZone: ctx.company.timezone });
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{t("Products")}</h1>
        <p className="text-sm text-gray-600">{t("Where your product stands in eBay and Amazon search, and what competitors charge for the same search. Checked every day by itself.")}</p>
      </div>
      <ProductsTabs active="competitors" />
      <PageHelp id="products_competitors" t={t} />
      {sp.ok && <Notice tone="green">{t(sp.ok)}</Notice>}
      {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
      {manage && (
        <Card title={t("Watch a search")}>
          <form action={addWatchAction} className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm"><span className="font-medium text-gray-800">{t("Where")}</span>
              <select name="channel" className={`mt-1 block w-full ${input}`}><option value="ebay">eBay</option><option value="amazon">Amazon</option></select>
            </label>
            <label className="block text-sm"><span className="font-medium text-gray-800">{t("Search words buyers type")}</span>
              <input name="query" required minLength={2} maxLength={200} placeholder="red ceramic mug 12 oz" className={`mt-1 block w-full ${input}`} />
            </label>
            <label className="block text-sm"><span className="font-medium text-gray-800">{t("Your product (optional)")}</span>
              <select name="product" className={`mt-1 block w-full ${input}`}>
                <option value="">—</option>
                {products.map((p) => <option key={p.id} value={p.id}>{p.sku} · {p.title.slice(0, 60)}</option>)}
              </select>
            </label>
            <label className="block text-sm"><span className="font-medium text-gray-800">{t("Your listing: eBay item number, Amazon ASIN or your seller name")}</span>
              <input name="own_ref" maxLength={200} placeholder="B0C1234567" className={`mt-1 block w-full ${input}`} />
              <span className="mt-1 block text-xs text-gray-500">{t("Empty with an eBay product: its eBay listing is used. Several: separate with commas.")}</span>
            </label>
            <div className="sm:col-span-2 flex flex-wrap items-center gap-3">
              <SubmitButton pendingText={t("Checking…")}>{t("Add and check")}</SubmitButton>
              <span className="text-xs text-gray-500">{t("eBay: free, through the platform's eBay app. Amazon: through your DataForSEO account (a fraction of a cent per check), the same key as Google positions.")}</span>
            </div>
          </form>
        </Card>
      )}
      {watches.length === 0 ? (
        <EmptyState title={t("No searches watched yet")}>
          <p>{t("Add the words buyers type to find your product. You will see your place in the results and the lowest and usual price of the others.")}</p>
        </EmptyState>
      ) : (
        watches.map((w) => {
          const l = w.latest;
          const v = l ? VERDICT[priceVerdict(l)] : null;
          const cur = l?.currency ?? "USD";
          return (
            <Card key={w.id}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-semibold text-gray-900">{w.channel === "ebay" ? "eBay" : "Amazon"} · “{w.query}”</p>
                  <p className="text-xs text-gray-500">
                    {w.productTitle && <>{w.productTitle} · </>}
                    {w.ownRef ? t("Yours: {ref}", { ref: w.ownRef }) : t("Your listing is not set: only competitor prices are shown.")}
                    {w.lastCheckedAt && <> · {t("Checked {when}", { when: when(w.lastCheckedAt) })}</>}
                  </p>
                </div>
                {manage && (
                  <div className="flex gap-2">
                    <form action={checkWatchAction}><input type="hidden" name="id" value={w.id} /><SubmitButton pendingText={t("Checking…")}>{t("Check now")}</SubmitButton></form>
                    <form action={removeWatchAction}><input type="hidden" name="id" value={w.id} /><button className="rounded-lg px-3 py-2 text-sm text-red-700 hover:bg-red-50">{t("Remove")}</button></form>
                  </div>
                )}
              </div>
              {w.error && <p className="mt-2 text-sm text-red-700">{t(w.error)}</p>}
              {w.waiting && !l && !w.error && <p className="mt-2 text-sm text-gray-600">{t("Waiting for the first results…")}</p>}
              {l && (
                <>
                  <div className="mt-3 grid gap-3 sm:grid-cols-4">
                    <div><p className="text-xs text-gray-500">{t("Your place")}</p><p className="text-xl font-semibold tabular-nums">{l.position ? `#${l.position}` : "—"}</p></div>
                    <div><p className="text-xs text-gray-500">{t("Your price")}</p><p className="text-xl font-semibold tabular-nums">{fmtMoney(l.ownPrice, cur)}</p></div>
                    <div><p className="text-xs text-gray-500">{t("Lowest of others")}</p><p className="text-xl font-semibold tabular-nums">{fmtMoney(l.minPrice, cur)}</p></div>
                    <div><p className="text-xs text-gray-500">{t("Usual price (median)")}</p><p className="text-xl font-semibold tabular-nums">{fmtMoney(l.medianPrice, cur)}</p></div>
                  </div>
                  {v && <div className="mt-2"><Badge tone={v.tone}>{t(v.text)}</Badge></div>}
                  {w.history.length > 1 && (
                    <p className="mt-2 text-xs text-gray-600">{t("Your place by day")}: {w.history.map((p) => (p ? `#${p}` : "—")).join(" → ")}</p>
                  )}
                  {l.top.length > 0 && (
                    <details className="mt-3">
                      <summary className="cursor-pointer text-sm font-medium text-brand-700">{t("Top competitors ({n})", { n: l.top.length })}</summary>
                      <ScrollX>
                        <table className="mt-2 w-full text-sm">
                          <tbody>
                            {l.top.map((h) => (
                              <tr key={`${h.rank}-${h.id}`} className="border-t border-gray-100">
                                <td className="py-1 pr-3 tabular-nums text-gray-500">#{h.rank}</td>
                                <td className="py-1 pr-3">{h.url ? <a href={h.url} target="_blank" rel="noopener noreferrer" className="hover:underline">{h.title}</a> : h.title}{h.seller && <span className="block text-xs text-gray-500">{h.seller}</span>}</td>
                                <td className="py-1 text-right tabular-nums">{fmtMoney(h.price, h.currency ?? cur)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </ScrollX>
                    </details>
                  )}
                </>
              )}
            </Card>
          );
        })
      )}
    </div>
  );
}
