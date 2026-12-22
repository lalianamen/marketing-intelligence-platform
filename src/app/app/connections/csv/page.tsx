import { getManageContext } from "@/server/appContext";
import { CsvUploader } from "@/components/CsvUploader";
import { Card, EmptyState, Notice } from "@/components/ui";
import { OPTIONAL_COLUMNS, REQUIRED_COLUMNS } from "@/server/ingestion/csv";
import { getT } from "@/server/i18n";
import { Rich } from "@/components/Rich";
import { PageHelp } from "@/components/ServiceInfo";

export default async function CsvPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getManageContext("connections");
  if (!ctx.company) return <EmptyState title={t("Add a company first")}>{t("Upload data for a company.")} <a className="text-brand-700" href="/app/companies">{t("Add a company")}</a>.</EmptyState>;
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <div className="space-y-4 lg:col-span-2">
        <h1 className="text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{t("Upload a CSV")}</h1>
        <PageHelp id="csv" t={t} />
        {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
        <CsvUploader companyId={ctx.company.id} companyName={ctx.company.name} />
      </div>
      <Card title={t("File format")}>
        <div className="space-y-3 text-sm text-gray-700">
          <p><Rich text={t("One row per **day + source + campaign**.")} /></p>
          <p><span className="font-medium">{t("Required:")}</span> {REQUIRED_COLUMNS.join(", ")}</p>
          <p><span className="font-medium">{t("Optional:")}</span> {OPTIONAL_COLUMNS.join(", ")}</p>
          <ul className="list-disc space-y-1 pl-5 text-gray-600">
            <li>{t("Dates as YYYY-MM-DD.")}</li>
            <li>{t("Leave a cell empty when a number is not available. Empty is not the same as 0.")}</li>
            <li>{t("Numbers without currency symbols. Spend or revenue needs a 3-letter currency (USD).")}</li>
            <li><Rich text={t("revenue_type: **attributed** (platform-reported, default) or **billed** (actually invoiced).")} /></li>
            <li>{t("Conversions keep the meaning they have in your source. We never add them up across sources.")}</li>
          </ul>
          <a className="font-medium text-brand-700" href="/sample-marketing-data.csv">{t("Download the template with synthetic example rows")}</a>
        </div>
      </Card>
    </div>
  );
}
