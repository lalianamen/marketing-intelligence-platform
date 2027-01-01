import { getCompanyContext } from "@/server/appContext";
import { getT } from "@/server/i18n";
import { studioProviders } from "@/server/config";
import { loadConfigWithKeys } from "@/server/platformKeys";
import { SetupGuide, type GuideSection } from "@/components/studio/SetupGuide";
import { Card, Notice } from "@/components/ui";
import { parseMissing } from "@/lib/studio/guides";

export const dynamic = "force-dynamic";

const btn = "inline-flex items-center min-h-11 rounded-xl px-4 py-2 text-[15px] font-semibold";

// Facebook + Instagram from zero: personal Facebook account, business portfolio, Page, Instagram
// professional account linked to the Page, ad account (optional), then one Connect. After a sign-in
// that found no Page (?missing=page) or no Instagram (?missing=instagram) the missing step is marked.
export default async function MetaSetupPage({ searchParams }: { searchParams: Promise<{ missing?: string }> }) {
  const sp = await searchParams;
  const ctx = await getCompanyContext("studio");
  const t = await getT();
  const ready = studioProviders(await loadConfigWithKeys()).meta;
  const missing = parseMissing(sp.missing);
  const connect = `/api/oauth/meta/start?company=${ctx.company.id}`;
  const manage = ctx.access === "manage";

  const connectButton = (label: string) =>
    ready && manage ? (
      <a href={connect} className={`${btn} bg-brand-600 text-white hover:bg-brand-700`} data-testid="meta-connect">
        {label}
      </a>
    ) : (
      <p className="text-xs text-amber-800" data-testid="meta-not-ready">
        {t("The Connect button appears here once the platform team switches Facebook on. You can already create everything above.")}
      </p>
    );

  const sections: GuideSection[] = [
    {
      id: "account",
      title: t("Facebook account"),
      intro: t("Pages and businesses are always managed from a personal Facebook account. Nobody sees which person manages the Page. Already have one? Skip to step 2."),
      steps: [
        t("Sign up with the business email and your real name (Meta blocks made-up names)."),
        t("Add a profile photo and turn on **two-factor authentication** right away: new empty accounts are often blocked."),
        t("Do not use a VPN while setting up, and do not create ads on the first day."),
      ],
      links: [
        { href: "https://www.facebook.com/r.php", label: t("Create a Facebook account"), testId: "meta-step-account" },
        { href: "https://accountscenter.facebook.com/password_and_security/two_factor", label: t("Turn on two-factor") },
      ],
    },
    {
      id: "portfolio",
      title: t("Business portfolio"),
      intro: t("The business’s home on Meta: it holds the Page, Instagram and ad accounts, and lets you add employees or an agency later without sharing passwords."),
      steps: [t("Press **Create a business portfolio**."), t("Type the business name, your name and the business email, press **Create**."), t("Confirm the email Meta sends.")],
      links: [{ href: "https://business.facebook.com/overview", label: t("Create a business portfolio"), testId: "meta-step-portfolio" }],
    },
    {
      id: "page",
      title: t("Facebook Page"),
      attention: missing === "page",
      intro: t("Posts and ads appear on behalf of the Page."),
      steps: [
        t("Press the button: the portfolio’s Pages list opens."),
        t("Press **Add** → **Create a new Facebook Page**, type the business name and category, press **Create**."),
        t("Already have a Page on your personal account? Choose **Add** → **Add an existing Facebook Page** instead."),
        t("Add a profile picture and a cover: a Page without them looks abandoned."),
      ],
      links: [{ href: "https://business.facebook.com/latest/settings/pages", label: t("Create or add a Page"), testId: "meta-step-page" }],
    },
    {
      id: "instagram",
      title: t("Instagram business account"),
      attention: missing === "instagram",
      intro: t("Instagram can be posted to only if it is a **professional** account **linked to the Page**."),
      steps: [
        t("No Instagram yet? Create one (in the app or with the button), using the business name."),
        t("In the Instagram app: profile → ☰ → **Settings** → **Account type and tools** → **Switch to professional account** → **Business**."),
        t("Link it to the Page: press **Link Instagram to the Page**, then **Connect account** and sign in to Instagram. (Facebook must be switched to the Page: tap your picture at the top right and choose the Page.)"),
        t("Also add it to the portfolio: **Instagram accounts** → **Add**."),
      ],
      links: [
        { href: "https://www.instagram.com/accounts/emailsignup/", label: t("Create an Instagram account") },
        { href: "https://www.facebook.com/settings/?tab=linked_instagram", label: t("Link Instagram to the Page"), testId: "meta-step-instagram" },
        { href: "https://business.facebook.com/latest/settings/instagram_account", label: t("Add Instagram to the portfolio") },
      ],
    },
    {
      id: "ads",
      title: t("Ad account"),
      badge: t("only for paid ads, can be done later"),
      steps: [
        t("Press **Add** → **Create a new ad account**. Choose the currency and time zone carefully: they cannot be changed later."),
        t("Add a payment method in **Billing**."),
        t("Without an ad account you can still post to the Page and Instagram."),
      ],
      links: [
        { href: "https://business.facebook.com/latest/settings/ad_accounts", label: t("Create an ad account"), testId: "meta-step-ads" },
        { href: "https://business.facebook.com/billing_hub/payment_settings", label: t("Add a payment method") },
      ],
    },
    {
      id: "connect",
      title: t("Connect to the platform"),
      steps: [
        t("Press the button and sign in with the same Facebook account."),
        t("Facebook asks which businesses, Pages, Instagram accounts and ad accounts to share: tick the new ones and press **Continue**."),
        t("Connected before? In Facebook’s window press **Edit previous settings** (or **Edit access**) and tick the new Page too."),
      ],
      extra: connectButton(t("Connect with Facebook")),
    },
  ];

  return (
    <div className="space-y-5">
      <a href="/app/studio/channels" className="text-sm text-brand-700 hover:underline">← {t("Connectors")}</a>
      <div className="max-w-3xl space-y-5">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{t("Facebook and Instagram: step by step")}</h1>
          <p className="mt-1 text-sm text-gray-600">{t("About 20 minutes, once. Each button opens Facebook or Instagram in a new window; keep this page open and come back after each step.")}</p>
        </div>

        {missing === "page" && (
          <Notice tone="amber">{t("Facebook did not share any Page. Create one in step 3 (or add the Page to your portfolio), then connect again and tick it.")}</Notice>
        )}
        {missing === "instagram" && (
          <Notice tone="amber">{t("The Page is connected, but no Instagram business account is linked to it. Do step 4, then press Connect again.")}</Notice>
        )}

        <div className="grid gap-4 md:grid-cols-2">
          <Card title={t("I already have a Page")}>
            <div className="space-y-3 text-sm text-gray-700">
              <p>{t("You need: a Facebook Page you manage, and (for Instagram) an Instagram business account linked to it.")}</p>
              {connectButton(t("Connect with Facebook"))}
            </div>
          </Card>
          <Card title={t("Starting from zero")}>
            <div className="space-y-3 text-sm text-gray-700">
              <p>{t("Follow the steps below in order. Each one takes a few minutes.")}</p>
              <a href="#account" className={`${btn} bg-white text-brand-700 ring-1 ring-brand-300 hover:bg-brand-50`}>
                {t("Start with step 1 ↓")}
              </a>
            </div>
          </Card>
        </div>

        <SetupGuide sections={sections} />

        <p className="text-xs text-gray-500">{t("Your Facebook password stays with Facebook. The platform only gets the access you tick, and you can remove it any time in Ad Studio → Accounts.")}</p>
        <a href="/app/studio/channels" className="text-sm text-brand-700 hover:underline">
          ← {t("Back to connectors")}
        </a>
      </div>
    </div>
  );
}
