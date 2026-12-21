import { getCompanyContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { listProducts } from "@/server/catalog";
import { getT } from "@/server/i18n";
import { fmtInt, fmtMoney } from "@/lib/format";
import { Badge, Card, EmptyState, LinkButton, Notice } from "@/components/ui";
import { ScrollX } from "@/components/ScrollX";
import { ProductsTabs } from "@/components/ProductsTabs";

export const dynamic = "force-dynamic";

// Catalog: the company's own products. Each one is kept once and published to every marketplace
// separately, with that marketplace's own settings.
export default async function CatalogPage({ searchParams }: { searchParams: Promise<{ q?: string; archived?: string; ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getCompanyContext("studio");
  const db = getPool();
  const archived = sp.archived === "1";
  const products = await listProducts(db, ctx.company.id, { q: sp.q, archived });
  const listed = new Map(
    (await db.query<{ product_id: string; channel: string; status: string }>(`select product_id, channel, status from public.catalog_listings where company_id = $1`, [ctx.company.id])).rows.reduce(
      (m, r) => m.set(r.product_id, [...(m.get(r.product_id) ?? []), r]),
      new Map<string, { channel: string; status: string }[]>(),
    ),
  );
  const manage = ctx.access === "manage";
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-gray-900 sm:text-3xl">{t("Products")}</h1>
        <p className="text-sm text-gray-600">{t("Your products, kept once. Publish each one to the marketplaces you choose, with each marketplace's own settings.")}</p>
      </div>
      <ProductsTabs active="catalog" />
      {sp.ok && <Notice tone="green">{t(sp.ok)}</Notice>}
      {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
      <div className="flex flex-wrap items-center gap-2">
        {manage && <LinkButton href="/app/products/catalog/new">{t("Add product")}</LinkButton>}
        {manage && <LinkButton href="/app/products/catalog/import" variant="secondary">{t("Import from CSV")}</LinkButton>}
        <form className="ml-auto flex gap-2" action="/app/products/catalog">
          {archived && <input type="hidden" name="archived" value="1" />}
          <input name="q" defaultValue={sp.q} placeholder={t("Search by SKU or title")} className="rounded-lg border border-gray-300 px-3 py-2 text-sm" />
        </form>
      </div>
      {products.length === 0 ? (
        <EmptyState title={archived ? t("No archived products") : t("No products yet")}>
          <p>{t("Add a product by hand or import a CSV (Shopify, Etsy, eBay and Amazon exports work too). Then choose where to publish it.")}</p>
        </EmptyState>
      ) : (
        <Card>
          <ScrollX>
            <table className="w-full text-sm" data-testid="catalog-table">
              <thead className="text-left text-gray-500">
                <tr><th className="py-2 pr-4">{t("Product")}</th><th className="py-2 pr-4 text-right">{t("Price")}</th><th className="py-2 pr-4 text-right">{t("In stock")}</th><th className="py-2">{t("Published on")}</th></tr>
              </thead>
              <tbody>
                {products.map((p) => (
                  <tr key={p.id} className="border-t border-gray-100 align-top">
                    <td className="py-2 pr-4">
                      <a href={`/app/products/catalog/${p.id}`} className="font-medium text-gray-900 hover:underline">{p.title}</a>
                      <span className="block font-mono text-xs text-gray-500">{p.sku}</span>
                    </td>
                    <td className="py-2 pr-4 text-right tabular-nums">{p.price === null ? "—" : fmtMoney(p.price, p.currency)}</td>
                    <td className="py-2 pr-4 text-right tabular-nums">{fmtInt(p.quantity)}</td>
                    <td className="py-2">
                      <div className="flex flex-wrap gap-1">
                        {(listed.get(p.id) ?? []).map((l) => (
                          <Badge key={l.channel} tone={l.status === "published" ? "green" : l.status === "failed" ? "red" : "gray"}>{l.channel}</Badge>
                        ))}
                        {!listed.get(p.id) && <span className="text-gray-400">—</span>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollX>
        </Card>
      )}
      <p className="text-sm"><a href={archived ? "/app/products/catalog" : "/app/products/catalog?archived=1"} className="text-brand-700 hover:underline">{archived ? t("Back to the catalog") : t("Archived products")}</a></p>
    </div>
  );
}
