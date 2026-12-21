import { notFound } from "next/navigation";
import { getCompanyContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { getProduct, libraryImages } from "@/server/catalog";
import { signedDownloadUrls } from "@/server/studio/storage";
import { getT } from "@/server/i18n";
import { Card, Notice } from "@/components/ui";
import { ConfirmButton } from "@/components/ConfirmButton";
import { ProductForm } from "@/components/ProductForm";
import { archiveProductAction, deleteProductAction } from "../actions";

export const dynamic = "force-dynamic";

export default async function ProductPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const t = await getT();
  const ctx = await getCompanyContext("studio");
  const db = getPool();
  const product = await getProduct(db, ctx.company.id, id);
  if (!product) notFound();
  const manage = ctx.access === "manage";
  const lib = manage ? await libraryImages(db, ctx.company.id) : [];
  const urls = await signedDownloadUrls(lib.map((m) => m.path)).catch(() => new Map<string, string>());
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
