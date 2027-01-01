import { getCompanyContext } from "@/server/appContext";
import { Button, Card, Field, LinkButton, Notice } from "@/components/ui";
import { updateCompanyAction } from "../actions";
import { DeleteCompanyButton } from "@/components/DeleteCompanyButton";
import { BUSINESS_PROFILES } from "@/lib/businessTypes";
import { PACKS } from "@/lib/packs";
import { getT } from "@/server/i18n";
import { getUser } from "@/server/supabase/server";
import { cancelTransferAction, offerTransferAction } from "../transfer-actions";
import { getPool } from "@/server/db";
import { listAiKeys } from "@/server/assistant/credentials";
import { PageHelp } from "@/components/ServiceInfo";

export default async function CompanySettingsPage({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string; cleared?: string; transfer_sent?: string; transfer_error?: string; transfer_cancelled?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getCompanyContext("settings");
  // Deleting or clearing a company: owner/admin of the company's own workspace only (not invited editors).
  const isAdmin = ctx.company.workspace_id === ctx.workspace.id && ["owner", "admin"].includes(ctx.workspace.role);
  const ais = (await listAiKeys(getPool(), ctx.userId)).length;
  const canEdit = ctx.access === "manage";
  // The open handover of this company, if any (only owner/admin may see or start one).
  const offer = isAdmin
    ? ((await (await getUser()).supabase.rpc("company_transfer_offer", { p_company_id: ctx.company.id })).data as
        | { id: string; to_email: string; keep_sender_access: boolean; expires_at: string }[]
        | null)?.[0] ?? null
    : null;
  return (
    <div className="max-w-2xl space-y-6">
      <h1 className="text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{t("Company settings")}</h1>
      <PageHelp id="settings" t={t} />
      {sp.saved && <Notice tone="green">{t("Saved.")}</Notice>}
      {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
      {sp.cleared && <Notice tone="green">{t("All data of this company was cleared. You can connect sources and upload files again.")}</Notice>}
      <Card title={t("Your AI")} actions={<LinkButton href="/app/ai" variant="secondary">{ais ? t("Open") : t("Connect AI")}</LinkButton>}>
        <p className="text-sm text-gray-700">{ais ? t("Connected: {n}", { n: ais }) : t("Not connected yet. It answers questions and writes ads for you.")}</p>
      </Card>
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
        <section id="transfer" className="rounded-xl border border-brand-200 bg-white p-5" data-testid="transfer-company">
          <h2 className="text-base font-semibold text-gray-900">{t("Hand the company over to its owner")}</h2>
          <p className="mt-1 text-sm text-gray-700">
            {t("For when the business owner wants to run it on their own. Everything moves to their account: numbers, dashboard, connections, settings and people with access. Nothing is copied or lost.")}
          </p>
          {sp.transfer_error && <div className="mt-3"><Notice tone="red">{t(sp.transfer_error)}</Notice></div>}
          {sp.transfer_cancelled && <div className="mt-3"><Notice tone="green">{t("Handover cancelled.")}</Notice></div>}
          {offer ? (
            <div className="mt-3 space-y-3">
              <Notice tone={sp.transfer_sent === "nomail" ? "amber" : "blue"}>
                <p>{t("Waiting for {email} to accept (until {date}).", { email: offer.to_email, date: offer.expires_at.slice(0, 10) })}</p>
                {sp.transfer_sent === "nomail" && <p className="mt-1">{t("We could not send the letter. Tell them yourself: sign in with this email and press “Accept” on the Companies page.")}</p>}
                {sp.transfer_sent === "1" && <p className="mt-1">{t("We sent them a letter with the link.")}</p>}
                <p className="mt-1 text-sm">{offer.keep_sender_access ? t("After they accept, you stay on as Editor.") : t("After they accept, you lose access to this company.")}</p>
              </Notice>
              <form action={cancelTransferAction}>
                <input type="hidden" name="transfer_id" value={offer.id} />
                <Button variant="secondary">{t("Cancel handover")}</Button>
              </form>
            </div>
          ) : (
            <form action={offerTransferAction} className="mt-3 space-y-3">
              <input type="hidden" name="company_id" value={ctx.company.id} />
              <Field label={t("Business owner's email")} name="email" type="email" required autoComplete="off" hint={t("They sign in (or sign up) with this email and press “Accept”. Until then nothing changes.")} />
              <label className="flex items-start gap-2 text-sm text-gray-800">
                <input type="checkbox" name="keep_access" className="mt-1 h-4 w-4" />
                <span>{t("Keep my access as Editor (to keep helping them). Leave it off to leave the company completely.")}</span>
              </label>
              <p className="text-xs text-gray-500">{t("Sources you connected with your own Google, Meta or other accounts keep working, so there is no gap in the numbers. The owner will see which ones to reconnect with their own accounts.")}</p>
              <Button>{t("Hand over")}</Button>
            </form>
          )}
        </section>
      )}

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
