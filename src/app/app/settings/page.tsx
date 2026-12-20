import { getCompanyContext } from "@/server/appContext";
import { Button, Card, Field, Notice } from "@/components/ui";
import { updateCompanyAction } from "../actions";
import { DeleteCompanyButton } from "@/components/DeleteCompanyButton";
import { BUSINESS_PROFILES } from "@/lib/businessTypes";
import { PACKS } from "@/lib/packs";
import { getT } from "@/server/i18n";

export default async function CompanySettingsPage({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string; cleared?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getCompanyContext("settings");
  // Deleting or clearing a company: owner/admin of the company's own workspace only (not invited editors).
  const isAdmin = ctx.company.workspace_id === ctx.workspace.id && ["owner", "admin"].includes(ctx.workspace.role);
  const canEdit = ctx.access === "manage";
  return (
    <div className="max-w-2xl space-y-6">
      <h1 className="text-2xl font-bold tracking-tight text-gray-900 sm:text-3xl">{t("Company settings")}</h1>
      {sp.saved && <Notice tone="green">{t("Saved.")}</Notice>}
      {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
      {sp.cleared && <Notice tone="green">{t("All data of this company was cleared. You can connect sources and upload files again.")}</Notice>}
      <Card title={t("Company details")}>
          {!canEdit ? (
            <p className="text-sm text-gray-700">{ctx.company.name} · {t("You have view-only access to this company.")}</p>
          ) : (
          <form action={updateCompanyAction} className="space-y-3">
            <input type="hidden" name="company_id" value={ctx.company.id} />
            <Field label={t("Company name")} name="name" required defaultValue={ctx.company.name} />
            <label className="block">
              <span className="text-sm font-medium text-gray-800">{t("Business type")}</span>
              <select name="business_type" defaultValue={ctx.company.business_type} className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm">
                {PACKS.map((pack) => (
                  <optgroup key={pack.id} label={t(pack.label)}>
                    {pack.types.map((bt) => <option key={bt} value={bt}>{t(BUSINESS_PROFILES[bt].label)}</option>)}
                  </optgroup>
                ))}
              </select>
              <span className="mt-1 block text-xs text-gray-500">{t("Changing it never deletes data; it only changes suggestions. A dashboard already set up stays as it is (on the dashboard, “Back to standard widgets” brings the new direction's widgets).")}</span>
            </label>
            <p className="text-xs text-gray-500">{t("Time zone: {tz}. Nightly updates run at 06:00 local time plus a short buffer per source.", { tz: ctx.company.timezone })}</p>
            <Button variant="secondary">{t("Save")}</Button>
          </form>
          )}
        </Card>

      {isAdmin && (
        <section className="rounded-xl border border-amber-200 bg-white p-5" data-testid="clear-company-data">
          <h2 className="text-base font-semibold text-amber-900">{t("Clear all data")}</h2>
          <p className="mt-1 text-sm text-gray-700">
            {t("Start over: removes every connection, stored sign-in, uploaded file and all numbers of this company from the database. The company and its settings stay.")}
          </p>
          <div className="mt-3"><DeleteCompanyButton mode="clear" companyId={ctx.company.id} companyName={ctx.company.name} /></div>
        </section>
      )}

      {isAdmin && (
        <section className="rounded-xl border border-red-200 bg-white p-5" data-testid="delete-company">
          <h2 className="text-base font-semibold text-red-800">{t("Delete company “{name}”", { name: ctx.company.name })}</h2>
          <p className="mt-1 text-sm text-gray-700">
            {t("All data of this company will be permanently deleted from the database: its data space with every imported and synced number, uploaded files, connections and stored sign-ins. It cannot be undone.")}
          </p>
          <div className="mt-3"><DeleteCompanyButton companyId={ctx.company.id} companyName={ctx.company.name} /></div>
        </section>
      )}
    </div>
  );
}
