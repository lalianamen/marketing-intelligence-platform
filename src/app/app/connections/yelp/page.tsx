import { getManageContext } from "@/server/appContext";
import { Button, Card, EmptyState, Notice } from "@/components/ui";
import { connectYelpAction } from "../../actions";
import { getT } from "@/server/i18n";
import { Rich } from "@/components/Rich";
import { ServiceInfo } from "@/components/ServiceInfo";

// Yelp has no "sign in with Yelp" for business numbers: its Reporting API works with the
// business's own Yelp API key, which Yelp switches on for Reports on request (advertisers
// and partners). The key is sent only to this server, stored encrypted, never shown again.
export default async function YelpConnectPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getManageContext("connections");
  if (!ctx.company) return <EmptyState title={t("Add a company first")}>{t("Add a company first.")}</EmptyState>;
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <div className="space-y-4 lg:col-span-2">
        <a href="/app/connections/new" className="text-sm text-brand-700 hover:underline">{t("← Add a connector")}</a>
        <h1 className="text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{t("Connect Yelp")}</h1>
        <p className="text-sm text-gray-600">{t("Every number Yelp reports for your business, per day: page views, appearances in search, calls, messages and Request a Quote, leads, website clicks, directions, bookmarks, rating and review count, reply rate — and Yelp Ads spend, impressions, clicks and leads per campaign.")}</p>
        <ServiceInfo id="yelp_ads" t={t} />
        {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
        <Card title={t("Your Yelp page and key")}>
          <form action={connectYelpAction} className="space-y-4 text-sm" data-testid="yelp-form" autoComplete="off">
            <input type="hidden" name="company_id" value={ctx.company.id} />
            <label className="block">
              <span className="font-medium text-gray-800">{t("Link to your business on Yelp")}</span>
              <input name="business" required placeholder="https://www.yelp.com/biz/your-business-los-angeles" className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2" />
              <span className="mt-1 block text-xs text-gray-500">{t("Open your page on yelp.com and copy the address. The Yelp business ID works too. Several locations: connect each one separately.")}</span>
            </label>
            <label className="block">
              <span className="font-medium text-gray-800">{t("Yelp API key")}</span>
              <input name="key" type="password" required minLength={20} className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 font-mono" />
              <span className="mt-1 block text-xs text-gray-500">{t("Stored encrypted and never shown again. It can only read reports; you can replace it at yelp.com/developers at any time.")}</span>
            </label>
            <Button>{t("Check and connect")}</Button>
          </form>
        </Card>
        <Notice tone="blue">
          <Rich text={t("Yelp prepares each report in the background (usually about 30 minutes). After you press **Start loading**, the first numbers appear within the hour; the platform checks by itself.")} />
        </Notice>
      </div>
      <Card title={t("How to get the key (once)")}>
        <ol className="list-decimal space-y-2 pl-5 text-sm text-gray-700">
          <li><Rich text={t("Sign in at [yelp.com/developers → Manage App](https://www.yelp.com/developers/v3/manage_app) with a Yelp account (a personal one is fine) and click **Create App**: any name, your business email, Access Tier **Base**.")} /></li>
          <li><Rich text={t("Copy the **Client ID** and the **API Key** from the next page.")} /></li>
          <li><Rich text={t("Send the **Client ID** to your Yelp representative (the person who handles your Yelp Ads account, or [Yelp for Business support](https://business.yelp.com/support/)) and ask: \"Please enable the **Reporting API** for this Client ID for my business.\"")} /></li>
          <li><Rich text={t("When Yelp confirms, paste the **API Key** and your Yelp page link here.")} /></li>
        </ol>
        <div className="mt-4 space-y-1 text-xs text-gray-500">
          <p>{t("Yelp gives these numbers only through its Reporting API, which it switches on for advertisers (from a certain monthly ad spend) and for partners. There is no button sign-in for it. Without it, export a report from biz.yelp.com and upload it as CSV.")}</p>
          <p>{t("Review texts are not collected: Yelp's terms do not allow storing them. Rating and review count are collected every day.")}</p>
        </div>
      </Card>
    </div>
  );
}
