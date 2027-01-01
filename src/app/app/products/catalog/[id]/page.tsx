import { notFound } from "next/navigation";
import { getCompanyContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { getProduct, libraryImages } from "@/server/catalog";
import { listingsFor, publishTargets } from "@/server/publish";
import { CHANNEL_LABEL } from "@/lib/publish";
import { signedDownloadUrls } from "@/server/studio/storage";
import { getLocale, getT } from "@/server/i18n";
import { Badge, Card, Notice } from "@/components/ui";
import { ConfirmButton } from "@/components/ConfirmButton";
import { ProductForm } from "@/components/ProductForm";
import { archiveProductAction, deleteProductAction } from "../actions";

export const dynamic = "force-dynamic";

export default async function ProductPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const t = await getT();
  const locale = await getLocale();
  const ctx = await getCompanyContext("studio");
  const db = getPool();
  const product = await getProduct(db, ctx.company.id, id);
  if (!product) notFound();
  const manage = ctx.access === "manage";
  const lib = manage ? await libraryImages(db, ctx.company.id) : [];
  const urls = await signedDownloadUrls(lib.map((m) => m.path)).catch(() => new Map<string, string>());
  const [targets, listings] = await Promise.all([publishTargets(db, ctx.company.id), listingsFor(db, ctx.company.id, id)]);
  const byConn = new Map(listings.map((l) => [l.connectionId, l]));
  return (
    <div className="max-w-3xl space-y-5">
      <div>
        <a href="/app/products/catalog" className="text-sm text-brand-700 hover:underline">{t("← Catalog")}</a>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-gray-900">{product.title}</h1>
        <p className="font-mono text-xs text-gray-500">{product.sku}</p>
      </div>
      {sp.ok && <Notice tone="green">{t(sp.ok)}</Notice>}
      {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
      {manage ? (
        <Card title={t("Product")}><ProductForm t={t} product={product} images={lib.map((m) => ({ id: m.id, name: m.name, url: urls.get(m.path) ?? null }))} /></Card>
      ) : (
        <Notice tone="blue">{t("You have view-only access to this company.")}</Notice>
      )}
      {manage && (
        <Card title={t("Publish on marketplaces")}>
          {targets.length ? (
            <ul className="divide-y divide-gray-100">
              {targets.map((x) => {
                const l = byConn.get(x.connectionId);
                return (
                  <li key={x.connectionId} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                    <div>
                      <span className="font-medium text-gray-900">{CHANNEL_LABEL[x.channel]}</span> <span className="text-gray-500">{x.name}</span>
                      {l && <span className="ml-2"><Badge tone={l.status === "published" ? "green" : l.status === "failed" ? "red" : "gray"}>{t(l.status === "published" ? "Published" : l.status === "failed" ? "Failed" : "Draft")}</Badge></span>}
                      {l?.externalUrl && <a href={l.externalUrl} target="_blank" rel="noopener noreferrer" className="ml-2 text-brand-700 hover:underline">{t("Open")} ↗</a>}
                      {l?.status === "published" && (l.syncError ? (
                        <span className="mt-1 block text-xs text-red-700">{t("Stock was not sent: {why}", { why: t(l.syncError) })}</span>
                      ) : l.syncedAt ? (
                        <span className="mt-1 block text-xs text-gray-500">{t("Stock and price kept in step automatically (last sent {when}).", { when: new Date(l.syncedAt).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short", timeZone: ctx.company.timezone }) })}</span>
                      ) : null)}
                    </div>
                    <a href={`/app/products/catalog/${product.id}/publish/${x.connectionId}`} className="inline-flex items-center justify-center rounded-xl bg-brand-600 px-4 py-2 font-semibold text-white hover:bg-brand-700 min-h-11 text-[15px]">{l ? t("Settings") : t("Set up and publish")}</a>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-sm text-gray-600">{t("Connect eBay, Etsy, Shopify or WooCommerce on the Connections tab, then each one gets its own settings here.")} <a href="/app/connections" className="text-brand-700 hover:underline">{t("Connections")}</a></p>
          )}
        </Card>
      )}
      {manage && (
        <div className="flex flex-wrap gap-4 text-sm">
          <form action={archiveProductAction}>
            <input type="hidden" name="id" value={product.id} />
            {product.status === "archived" && <input type="hidden" name="restore" value="1" />}
            <button className="text-gray-700 hover:underline">{product.status === "archived" ? t("Back to the catalog") : t("Archive")}</button>
          </form>
          <ConfirmButton
            action={deleteProductAction}
            fields={{ id: product.id }}
            label={t("Delete")}
            title={t("Delete this product?")}
            lines={[t("It is removed from the catalog with its marketplace settings."), t("Listings already on marketplaces stay there.")]}
            confirmLabel={t("Delete")}
            pendingLabel={t("Deleting…")}
            triggerClassName="text-red-700 hover:underline"
          />
        </div>
      )}
    </div>
  );
}
