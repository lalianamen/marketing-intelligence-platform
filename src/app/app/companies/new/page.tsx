import { getAppContext } from "@/server/appContext";
import { Card, Field, Notice } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";
import { createCompanyAction } from "../../actions";
import { BUSINESS_PROFILES } from "@/lib/businessTypes";
import { PACKS } from "@/lib/packs";
import { getT } from "@/server/i18n";
import { PageHelp } from "@/components/ServiceInfo";
import { SERVICES } from "@/lib/help";

const TIMEZONES = ["America/Los_Angeles", "America/Denver", "America/Chicago", "America/New_York", "America/Phoenix", "Pacific/Honolulu", "America/Anchorage", "Europe/London", "Europe/Berlin", "Asia/Yerevan", "Asia/Tokyo", "Australia/Sydney", "UTC"];

export default async function NewCompanyPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getAppContext();
  const canCreate = ["owner", "admin", "member"].includes(ctx.workspace.role);
  return (
    <div className="mx-auto max-w-xl space-y-4">
      <a href="/app/companies" className="text-sm text-brand-700 hover:underline">{t("← All companies")}</a>
      <h1 className="text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{t("Add a company")}</h1>
      <PageHelp id="company_new" t={t} />
      {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
      <Card>
        {canCreate ? (
        <form action={createCompanyAction} className="space-y-3">
          <input type="hidden" name="workspace_id" value={ctx.workspace.id} />
          <Field label={t("Company name")} name="name" required />
          <fieldset>
            <legend className="text-sm font-medium text-gray-800">{t("What kind of business is it?")}</legend>
            <p className="mb-2 text-xs text-gray-500">{t("We use this to suggest the right data sources and show the most useful numbers first.")}</p>
            <div className="space-y-3">
              {PACKS.map((pack, pi) => (
                <div key={pack.id} className="rounded-xl border border-gray-200 p-3" data-testid="pack-choice">
                  <p className="font-semibold text-gray-900">{t(pack.label)}</p>
                  {pack.id !== "other" && <p className="text-xs text-gray-500">{t(pack.description)}</p>}
                  {pack.sources.length > 0 && (
                    <p className="mt-1 text-xs text-gray-600">
                      <span className="font-medium">{t("You will connect:")}</span> {pack.sources.map((s) => (SERVICES[s.provider] ? `${t(s.label)} (${t(SERVICES[s.provider]!.price)})` : t(s.label))).join(" · ")}
                    </p>
                  )}
                  <div className="mt-2 space-y-1.5">
                    {pack.types.map((bt, i) => (
                      <label key={bt} className="flex cursor-pointer gap-2 rounded-lg border border-gray-200 p-2 text-sm hover:bg-gray-50">
                        <input type="radio" name="business_type" value={bt} defaultChecked={pi === 0 && i === 0} className="mt-1" />
                        <span><span className="font-medium">{t(BUSINESS_PROFILES[bt].label)}</span><span className="block text-xs text-gray-500">{t(BUSINESS_PROFILES[bt].description)}</span></span>
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            <p className="mt-2 text-xs text-gray-500">{t("Each direction comes with its own set: what to connect first, the dashboard, AI hints and ad settings. You can change it later in Settings.")}</p>
          </fieldset>
          <Field label={t("Website")} name="website" placeholder="example.com" />
          <Field label={t("Industry")} name="industry" placeholder={t("e.g. HVAC services")} />
          <Field label={t("Country")} name="country" placeholder="US" hint={t("Two-letter country code.")} />
          <label className="block">
            <span className="text-sm font-medium text-gray-800">{t("Time zone")} <span className="font-normal text-gray-500">{t("(optional)")}</span></span>
            <select name="timezone" defaultValue="America/Los_Angeles" className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm">
              {TIMEZONES.map((tz) => <option key={tz}>{tz}</option>)}
            </select>
            <span className="mt-1 block text-xs text-gray-500">{t("Used for daily reports and the nightly update time.")}</span>
          </label>
          <SubmitButton pendingText={t("Adding…")}>{t("Add company")}</SubmitButton>
        </form>
        ) : (
          <p className="text-sm text-gray-600">{t("Your role cannot add companies.")}</p>
        )}
      </Card>
    </div>
  );
}
