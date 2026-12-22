import { redirect } from "next/navigation";
import { getManageContext } from "@/server/appContext";
import { googleOAuthConfigured } from "@/server/config";
import { loadConfigWithKeys } from "@/server/platformKeys";
import { Button, Card, Notice } from "@/components/ui";
import { getT } from "@/server/i18n";
import { ServiceInfo } from "@/components/ServiceInfo";

// "Create it for me": a new Google Analytics property or Search Console site for the company,
// under the Google account the person picks (their own sign-in email by default).
export default async function CreateGoogleServicePage({ searchParams }: { searchParams: Promise<{ provider?: string; error?: string; none?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getManageContext("connections");
  const cfg = await loadConfigWithKeys();
  if (!googleOAuthConfigured(cfg)) redirect("/app/connections/new");
  const provider = sp.provider === "google_search_console" ? "google_search_console" : "ga4";
  const isGa4 = provider === "ga4";
  const company = ctx.company;
  const what = isGa4 ? "Google Analytics" : "Google Search Console";

  return (
    <div className="max-w-2xl space-y-4">
      <div>
        <a href="/app/connections/new" className="text-sm text-brand-700 hover:underline">{t("← Add a connector")}</a>
        <h1 className="mt-1 text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{t("Create {what} for {name}", { what, name: company.name })}</h1>
        <p className="text-sm text-gray-600">
          {isGa4
            ? t("The platform creates the Analytics property and site stream, connects it here and gives you the code for the site.")
            : t("The platform adds the site to Search Console, confirms it's yours and connects it here.")}
        </p>
        <ServiceInfo id={provider} t={t} />
      </div>
      {sp.none && <Notice tone="blue">{isGa4 ? t("This Google account has no Google Analytics yet. Create it here in one step.") : t("This Google account has no sites in Search Console yet. Add the site here in one step.")}</Notice>}
      {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
      <Card>
        <form action="/api/oauth/google/start" method="get" className="space-y-5">
          <input type="hidden" name="provider" value={provider} />
          <input type="hidden" name="company" value={company.id} />
          <input type="hidden" name="purpose" value="create" />
          <label className="block">
            <span className="text-[15px] font-medium text-gray-800">{t("Website")}</span>
            <input name="site" required defaultValue={company.website ?? ""} placeholder="https://example.com" className="mt-1.5 block min-h-11 w-full rounded-xl border border-gray-300 px-3.5 py-2.5 text-[15px] shadow-sm focus:border-brand-500" />
          </label>
          <fieldset className="space-y-2">
            <legend className="mb-1 text-[15px] font-medium text-gray-800">{t("Under which Google account?")}</legend>
            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-gray-200 p-3 text-sm hover:bg-gray-50">
              <input type="radio" name="who" value="me" defaultChecked className="mt-1" />
              <span>
                <span className="font-medium text-gray-900">{t("My account")}</span>
                <span className="block text-xs text-gray-500">{ctx.email} · {t("the one you use for the platform")}</span>
              </span>
            </label>
            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-gray-200 p-3 text-sm hover:bg-gray-50">
              <input type="radio" name="who" value="other" className="mt-1" />
              <span className="flex-1">
                <span className="font-medium text-gray-900">{t("Another Google account (for example the business owner's)")}</span>
                <input name="email" type="email" placeholder="owner@gmail.com" className="mt-1.5 block min-h-10 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
                <span className="mt-1 block text-xs text-gray-500">{t("Google will ask to sign in to this account, so its owner should be next to you.")}</span>
              </span>
            </label>
          </fieldset>
          <label className="block">
            <span className="text-[15px] font-medium text-gray-800">{t("Also give full access to")} <span className="font-normal text-gray-500">{t("(optional)")}</span></span>
            <input name="share" type="email" placeholder="owner@gmail.com" className="mt-1.5 block min-h-11 w-full rounded-xl border border-gray-300 px-3.5 py-2.5 text-[15px] shadow-sm focus:border-brand-500" />
            <span className="mt-1 block text-xs text-gray-500">
              {isGa4
                ? t("For example the business owner: becomes Administrator of the Analytics account. Must be a Google account.")
                : t("For example the business owner: becomes a verified owner of the site in Search Console. Must be a Google account.")}
            </span>
          </label>
          <div>
            <Button>{t("Create with Google")}</Button>
            <p className="mt-2 text-xs text-gray-500">
              {isGa4
                ? t("If this Google account has no Analytics account for the business yet, Google shows its terms once: press “I accept” and you come back here.")
                : t("If the site has the Google Analytics or Tag Manager code, it is confirmed by itself. If not, we give you one line to add to the site.")}
            </p>
          </div>
        </form>
      </Card>
    </div>
  );
}
