import { getManageContext } from "@/server/appContext";
import { Button, Card, EmptyState, Notice } from "@/components/ui";
import { connectClarityAction } from "../../actions";
import { getT } from "@/server/i18n";
import { Rich } from "@/components/Rich";
import { ServiceInfo } from "@/components/ServiceInfo";

// Microsoft Clarity has no "sign in with Microsoft" for its data: the user pastes a
// project API token created in Clarity. It is sent only to this server, stored
// encrypted, and never shown again.
export default async function ClarityConnectPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getManageContext("connections");
  if (!ctx.company) return <EmptyState title={t("Add a company first")}>{t("Add a company first.")}</EmptyState>;
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <div className="space-y-4 lg:col-span-2">
        <a href="/app/connections/new" className="text-sm text-brand-700 hover:underline">{t("← Add a connector")}</a>
        <h1 className="text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{t("Connect Microsoft Clarity")}</h1>
        <ServiceInfo id="microsoft_clarity" t={t} />
        {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
        <Card title={t("Paste your Clarity key")}>
          <form action={connectClarityAction} className="space-y-4 text-sm" data-testid="clarity-form" autoComplete="off">
            <input type="hidden" name="company_id" value={ctx.company.id} />
            <label className="block">
              <span className="font-medium text-gray-800">{t("Clarity key (API token)")}</span>
              <input name="token" type="password" required minLength={20} className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 font-mono" />
              <span className="mt-1 block text-xs text-gray-500">{t("Stored encrypted and never shown again. You can delete it in Clarity at any time to cut access.")}</span>
            </label>
            <Button>{t("Check and connect")}</Button>
            <p className="text-xs text-gray-500">{t("Checking the token uses 1 of Clarity's 10 daily requests for this project.")}</p>
          </form>
        </Card>
      </div>
      <Card title={t("How to get the key (1 minute)")}>
        <ol className="list-decimal space-y-2 pl-5 text-sm text-gray-700">
          <li><Rich text={t("Open [your Clarity projects](https://clarity.microsoft.com/projects) and click your site.")} /></li>
          <li><Rich text={t("Click **Settings** (gear icon) → **Data Export**.")} /></li>
          <li><Rich text={t("Click **Generate new API token**, type any name (e.g. `platform`) and click **Generate**.")} /></li>
          <li><Rich text={t("Click **Copy** and paste it into the field on this page.")} /></li>
        </ol>
        <div className="mt-4 space-y-1 text-xs text-gray-500">
          <p>{t("Microsoft offers no \"Sign in with Microsoft\" for Clarity data; this key is the only way it shares the numbers. It can only read statistics — it cannot change anything in Clarity — and you can delete it there at any time.")}</p>
          <p>{t("Clarity shares the last 24 hours only, so the platform loads once a day right after midnight and history builds up from today.")}</p>
        </div>
      </Card>
    </div>
  );
}
