import { getCompanyContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { listingSchemas, listProducts } from "@/server/catalog";
import { storeSources } from "@/server/catalogImport";
import { getT } from "@/server/i18n";
import { attributeNames, marketplaceNeeds, rowFromProduct } from "@/lib/catalogTable";
import { CHANNEL_LABEL, type PublishChannel } from "@/lib/publish";
import { Card, Notice } from "@/components/ui";
import { ProductsTabs } from "@/components/ProductsTabs";
import { ProductTable } from "@/components/ProductTable";
import { SubmitButton } from "@/components/SubmitButton";
import { importFromStoreAction, saveTableAction } from "../tableActions";
import { PageHelp } from "@/components/ServiceInfo";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// One table for all products and all their values. Marketplaces take their fields from its
// columns (the column header says which), and a red cell is a value one of them still needs.
export default async function ProductTablePage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getCompanyContext("studio");
  const db = getPool();
  const manage = ctx.access === "manage";
  const [products, schemas, stores] = await Promise.all([listProducts(db, ctx.company.id, { limit: 2000 }), listingSchemas(db, ctx.company.id), manage ? storeSources(db, ctx.company.id) : Promise.resolve([])]);
  const rows = products.map(rowFromProduct);
  const attrs = attributeNames(products);
  const needs = marketplaceNeeds(rows, attrs, schemas, (c) => CHANNEL_LABEL[c as PublishChannel] ?? c);
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{t("Products")}</h1>
        <p className="text-sm text-gray-600">{t("All products and all their values in one table. Each marketplace takes the columns it needs: Color goes to eBay's and Etsy's Color, Brand / MPN / UPC to theirs.")}</p>
      </div>
      <ProductsTabs active="table" />
      <PageHelp id="products_table" t={t} />
      {sp.ok && <Notice tone="green">{t(sp.ok)}</Notice>}
      {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
      {manage && stores.length > 0 && (
        <Card title={t("Take products from a store")}>
          <form action={importFromStoreAction} className="flex flex-wrap items-center gap-2">
            <select name="connection" className="min-h-10 rounded-lg border border-gray-300 px-3 text-sm">
              {stores.map((s) => <option key={s.connectionId} value={s.connectionId}>{s.channel === "shopify" ? "Shopify" : "WooCommerce"}: {s.name}</option>)}
            </select>
            <SubmitButton pendingText={t("Taking products…")}>{t("Take products")}</SubmitButton>
          </form>
          <p className="mt-2 text-xs text-gray-500">{t("Every variant becomes a row with its own SKU; options (Color, Size…), product type, categories and tags become columns. A SKU already here is updated.")}</p>
        </Card>
      )}
      <ProductTable rows={rows} attrs={attrs} suggested={needs.suggested} usedBy={needs.usedBy} missing={needs.missing} canEdit={manage} save={saveTableAction} />
    </div>
  );
}
