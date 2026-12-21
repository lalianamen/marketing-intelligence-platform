import { getManageContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { libraryImages } from "@/server/catalog";
import { signedDownloadUrls } from "@/server/studio/storage";
import { getT } from "@/server/i18n";
import { Card, Notice } from "@/components/ui";
import { ProductForm } from "@/components/ProductForm";

export const dynamic = "force-dynamic";

export default async function NewProductPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getManageContext("studio");
  const lib = await libraryImages(getPool(), ctx.company.id);
  const urls = await signedDownloadUrls(lib.map((m) => m.path)).catch(() => new Map<string, string>());
  return (
    <div className="max-w-3xl space-y-5">
      <div>
        <a href="/app/products/catalog" className="text-sm text-brand-700 hover:underline">{t("← Catalog")}</a>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-gray-900">{t("Add product")}</h1>
      </div>
      {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
      <Card><ProductForm t={t} images={lib.map((m) => ({ id: m.id, name: m.name, url: urls.get(m.path) ?? null }))} /></Card>
    </div>
  );
}
