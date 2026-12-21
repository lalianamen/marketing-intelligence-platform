import { getManageContext } from "@/server/appContext";
import { getT } from "@/server/i18n";
import { Card, Notice } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";
import { Rich } from "@/components/Rich";
import { CATALOG_TEMPLATE } from "@/lib/catalog";
import { importCatalogAction } from "../actions";

export const dynamic = "force-dynamic";

export default async function ImportCatalogPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  await getManageContext("studio");
  const template = `data:text/csv;charset=utf-8,${encodeURIComponent(CATALOG_TEMPLATE)}`;
  return (
    <div className="max-w-3xl space-y-5">
      <div>
        <a href="/app/products/catalog" className="text-sm text-brand-700 hover:underline">{t("← Catalog")}</a>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-gray-900">{t("Import products from CSV")}</h1>
      </div>
      {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
      <Card>
        <div className="space-y-3 text-sm text-gray-700">
          <p><Rich text={t("One row per product. Required columns: **sku** and **title**. Also read: description, brand, condition, price, currency, quantity, gtin (UPC/EAN), mpn, weight_lb, length_in, width_in, height_in, images (links separated by |).")} /></p>
          <p>{t("Every other column becomes an extra field of the product (Color, Size, Material…). Exports from Shopify, Etsy, eBay or Amazon work too: their usual column names are understood.")}</p>
          <p>{t("A SKU that is already in the catalog is updated; a new SKU is added. If any row has a mistake, nothing is imported and the rows are listed.")}</p>
          <a href={template} download="products-template.csv" className="inline-block font-medium text-brand-700 hover:underline">{t("Download template")}</a>
        </div>
        <form action={importCatalogAction} className="mt-4 flex flex-wrap items-center gap-3">
          <input type="file" name="file" accept=".csv,text/csv" required className="text-sm" />
          <SubmitButton pendingText={t("Importing…")}>{t("Import")}</SubmitButton>
        </form>
      </Card>
    </div>
  );
}
