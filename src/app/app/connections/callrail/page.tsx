import { getManageContext } from "@/server/appContext";
import { Button, Card, EmptyState, Notice } from "@/components/ui";
import { connectCallRailAction } from "../../actions";
import { getT } from "@/server/i18n";
import { Rich } from "@/components/Rich";
import { ServiceInfo } from "@/components/ServiceInfo";

// CallRail: connected with the account's API key (no sign-in button for its API). The key is
// sent only to this server, stored encrypted, never shown again. Several CallRail companies:
// the person picks one and pastes the key again (it is not kept between the two steps).
export default async function CallRailConnectPage({ searchParams }: { searchParams: Promise<{ error?: string; choose?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getManageContext("connections");
  if (!ctx.company) return <EmptyState title={t("Add a company first")}>{t("Add a company first.")}</EmptyState>;
  let choices: { id: string; name: string }[] = [];
  try {
    const parsed = JSON.parse(sp.choose ?? "[]") as { id?: unknown; name?: unknown }[];
    choices = (Array.isArray(parsed) ? parsed : []).filter((x) => typeof x.id === "string" && typeof x.name === "string").slice(0, 50) as { id: string; name: string }[];
  } catch {
    choices = [];
  }
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <div className="space-y-4 lg:col-span-2">
        <a href="/app/connections/new" className="text-sm text-brand-700 hover:underline">{t("← Add a connector")}</a>
        <h1 className="text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{t("Connect CallRail")}</h1>
        <p className="text-sm text-gray-600">{t("Every incoming call per day and source (Google Business Profile, Google Ads, website, Yelp…): answered, missed, voicemails, first-time callers and talk time. Names and phone numbers of callers go only to your list \"Requests and calls\"; recordings are never collected.")}</p>
        <ServiceInfo id="callrail" t={t} />
        {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
        {choices.length > 0 && <Notice tone="blue">{t("This CallRail account has several companies. Choose the one that is {name} and paste the key again.", { name: ctx.company.name })}</Notice>}
        <Card title={t("Your CallRail key")}>
          <form action={connectCallRailAction} className="space-y-4 text-sm" data-testid="callrail-form" autoComplete="off">
            <input type="hidden" name="company_id" value={ctx.company.id} />
            {choices.length > 0 && (
              <label className="block">
                <span className="font-medium text-gray-800">{t("Company in CallRail")}</span>
                <select name="target" required className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2">
                  {choices.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>
            )}
            <label className="block">
              <span className="font-medium text-gray-800">{t("CallRail API key")}</span>
              <input name="key" type="password" required minLength={20} className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 font-mono" />
              <span className="mt-1 block text-xs text-gray-500">{t("Stored encrypted and never shown again. You can delete the key in CallRail at any time.")}</span>
            </label>
            <Button>{t("Check and connect")}</Button>
          </form>
        </Card>
      </div>
      <Card title={t("How to get the key (once)")}>
        <ol className="list-decimal space-y-2 pl-5 text-sm text-gray-700">
          <li><Rich text={t("Sign in to [CallRail](https://app.callrail.com) as an admin.")} /></li>
          <li><Rich text={t("Click your name (top right) → **Profile** → **API keys** → **Create API V3 Key**.")} /></li>
          <li><Rich text={t("Copy the key and paste it here.")} /></li>
        </ol>
        <p className="mt-4 text-xs text-gray-500">{t("No CallRail? Enter calls per month by hand on the dashboard, or upload a CSV from your phone system.")}</p>
      </Card>
    </div>
  );
}
