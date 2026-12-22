import { getManageContext } from "@/server/appContext";
import { bingOAuthConfigured, loadConfig } from "@/server/config";
import { Button, Card, EmptyState, LinkButton, Notice } from "@/components/ui";
import { connectBingAction } from "../../actions";
import { getT } from "@/server/i18n";
import { Rich } from "@/components/Rich";
import { ServiceInfo } from "@/components/ServiceInfo";

// Bing Webmaster Tools. Normally one button: t("Connect with Bing") (Bing's own
// sign-in screen, nothing to copy). The API-key form is the fallback when the
// platform's Bing sign-in is not configured, or when the user asks for it.
export default async function BingConnectPage({ searchParams }: { searchParams: Promise<{ error?: string; key?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getManageContext("connections");
  if (!ctx.company) return <EmptyState title={t("Add a company first")}>{t("Add a company first.")}</EmptyState>;
  if (bingOAuthConfigured(loadConfig()) && sp.key !== "1") {
    return (
      <div className="max-w-xl space-y-4">
        <a href="/app/connections/new" className="text-sm text-brand-700 hover:underline">{t("← Add a connector")}</a>
        <h1 className="text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{t("Connect Bing")}</h1>
        <ServiceInfo id="bing_webmaster" t={t} />
        {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
        <Card>
          <p className="text-sm text-gray-700">{t("Press the button and allow access on Bing's page. That's all.")}</p>
          <div className="mt-4">
            <LinkButton href={`/api/oauth/bing/start?company=${ctx.company.id}`}>{t("Connect with Bing")}</LinkButton>
          </div>
          <p className="mt-4 text-xs text-gray-500">
            <Rich linkClassName="underline" text={t("Your site must already be in [Bing Webmaster Tools](https://www.bing.com/webmasters) (the quickest way to add it: Import from Google Search Console). The platform can only read statistics.")} />
          </p>
        </Card>
        <a href="/app/connections/bing?key=1" className="block text-xs text-gray-500 underline">{t("Connect with an API key instead")}</a>
      </div>
    );
  }
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <div className="space-y-4 lg:col-span-2">
        <a href="/app/connections/new" className="text-sm text-brand-700 hover:underline">{t("← Add a connector")}</a>
        <h1 className="text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{t("Connect Bing Webmaster Tools")}</h1>
        <ServiceInfo id="bing_webmaster" t={t} />
        {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
        <Card title={t("Paste your Bing Webmaster API key")}>
          <form action={connectBingAction} className="space-y-4 text-sm" data-testid="bing-form" autoComplete="off">
            <input type="hidden" name="company_id" value={ctx.company.id} />
            <label className="block">
              <span className="font-medium text-gray-800">{t("API key")}</span>
              <input name="key" type="password" required pattern="[A-Za-z0-9]{16,64}" className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 font-mono" />
              <span className="mt-1 block text-xs text-gray-500">{t("Stored encrypted and never shown again.")}</span>
            </label>
            <label className="block">
              <span className="font-medium text-gray-800">{t("Site")} <span className="font-normal text-gray-500">{t("(only if you have several sites in Bing)")}</span></span>
              <input name="site" type="text" placeholder={ctx.company.website ?? "https://example.com/"} maxLength={300} className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2" />
            </label>
            <Button>{t("Check and connect")}</Button>
          </form>
        </Card>
      </div>
      <Card title={t("How to get the key (1 minute)")}>
        <ol className="list-decimal space-y-2 pl-5 text-sm text-gray-700">
          <li><Rich text={t("Open [Bing Webmaster Tools](https://www.bing.com/webmasters) and sign in. If your site is not there yet, add it — the quickest way is **Import from Google Search Console**.")} /></li>
          <li><Rich text={t("Click **Settings** (gear icon, top right) → **API Access**.")} /></li>
          <li><Rich text={t("Accept the terms if asked and click **Generate API Key** (or **View API Key** if you already have one).")} /></li>
          <li>{t("Copy the key and paste it here.")}</li>
        </ol>
        <div className="mt-4 space-y-1 text-xs text-gray-500">
          <p>{t("The platform only reads statistics with this key. Bing gives one key per account for all your sites; generating a new key in Bing cuts this connection (reconnect with the new key).")}</p>
          <p>{t("Bing shares only the history it keeps; older days stay empty. Top queries and pages are refreshed by Bing once a week.")}</p>
        </div>
      </Card>
    </div>
  );
}
