import { getCompanyContext } from "@/server/appContext";
import { getT } from "@/server/i18n";
import { studioProviders } from "@/server/config";
import { loadConfigWithKeys } from "@/server/platformKeys";
import { SetupGuide, type GuideSection } from "@/components/studio/SetupGuide";
import { Card } from "@/components/ui";

export const dynamic = "force-dynamic";

const btn = "inline-flex items-center min-h-11 rounded-xl px-4 py-2 text-[15px] font-semibold";

// TikTok from zero: account, switch to Business, connect for posting; then (optional) TikTok Ads
// Manager with a payment method and the TikTok account as the ad identity, connect for ads.
export default async function TikTokSetupPage() {
  const ctx = await getCompanyContext("studio");
  const t = await getT();
  const ready = studioProviders(await loadConfigWithKeys());
  const manage = ctx.access === "manage";

  const connectButton = (provider: "tiktok" | "tiktok_ads", on: boolean, label: string) =>
    on && manage ? (
      <a href={`/api/studio/oauth/${provider}/start?company=${ctx.company.id}`} className={`${btn} bg-brand-600 text-white hover:bg-brand-700`} data-testid={`tt-connect-${provider}`}>
        {label}
      </a>
    ) : (
      <p className="text-xs text-amber-800" data-testid={`tt-not-ready-${provider}`}>
        {t("The Connect button appears here once the platform team switches this on. You can already create everything above.")}
      </p>
    );

  const sections: GuideSection[] = [
    {
      id: "account",
      title: t("TikTok account"),
      intro: t("Already have a TikTok account for the business? Skip to step 2."),
      steps: [
        t("Sign up with the business email (not a personal phone number), so the account can be handed over later."),
        t("Choose a username close to the business name, add a profile photo and a short bio with the website."),
      ],
      links: [{ href: "https://www.tiktok.com/signup", label: t("Create a TikTok account"), testId: "tt-step-account" }],
    },
    {
      id: "business",
      title: t("Switch to a Business account"),
      intro: t("Free, takes a minute, and unlocks statistics, a website link and ads from the profile."),
      steps: [
        t("In the TikTok app: **Profile** → ☰ → **Settings and privacy** → **Account**."),
        t("Press **Switch to Business Account**, choose the category that fits, press **Next**."),
      ],
      links: [{ href: "https://ads.tiktok.com/help/article/switch-to-tiktok-business-account", label: t("TikTok’s own instructions") }],
    },
    {
      id: "connect",
      title: t("Connect for posting"),
      steps: [t("Press the button, sign in to the same TikTok account and press **Authorize**.")],
      extra: connectButton("tiktok", ready.tiktok, t("Connect TikTok")),
    },
    {
      id: "ads",
      title: t("TikTok Ads Manager"),
      badge: t("only for paid ads, can be done later"),
      steps: [
        t("Press the button and sign up with the same business email. Choose the country and currency carefully: they cannot be changed later."),
        t("Add a payment method: **Ads Manager** → **Payments**."),
        t("Link the TikTok account so ads show as your profile: **Ads Manager** → **Assets** → **Identities** → **Create** → **TikTok account**."),
      ],
      links: [
        { href: "https://ads.tiktok.com/i18n/signup", label: t("Create a TikTok Ads Manager account"), testId: "tt-step-ads" },
        { href: "https://business.tiktok.com/", label: t("TikTok Business Center") },
      ],
    },
    {
      id: "connect-ads",
      title: t("Connect for ads"),
      steps: [t("Press the button, sign in to TikTok for Business and tick your ad account.")],
      extra: connectButton("tiktok_ads", ready.tiktokAds, t("Connect TikTok ads")),
    },
  ];

  return (
    <div className="space-y-5">
      <a href="/app/studio/channels" className="text-sm text-brand-700 hover:underline">← {t("Connectors")}</a>
      <div className="max-w-3xl space-y-5">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{t("TikTok: step by step")}</h1>
          <p className="mt-1 text-sm text-gray-600">{t("About 10 minutes for posting, 10 more for ads. Each button opens TikTok in a new window; keep this page open.")}</p>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <Card title={t("I already have TikTok")}>
            <div className="space-y-3 text-sm text-gray-700">
              <p>{t("Best if it is a Business account (step 2 shows how to switch).")}</p>
              {connectButton("tiktok", ready.tiktok, t("Connect TikTok"))}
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

        <p className="text-xs text-gray-500">{t("Until TikTok approves this platform, new posts are visible only to you (TikTok’s rule).")}</p>
        <a href="/app/studio/channels" className="text-sm text-brand-700 hover:underline">
          ← {t("Back to connectors")}
        </a>
      </div>
    </div>
  );
}
