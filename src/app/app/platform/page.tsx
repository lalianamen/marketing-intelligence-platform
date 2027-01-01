import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { getAppContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { loadConfig } from "@/server/config";
import { isPlatformAdmin, listPlatformKeyStatus, type PlatformKeyProvider, type PlatformKeyStatus } from "@/server/platformKeys";
import { CopyField } from "@/components/CopyField";
import { SubmitButton } from "@/components/SubmitButton";
import { ConfirmButton } from "@/components/ConfirmButton";
import { Badge, Button, Card, Notice } from "@/components/ui";
import { checkGoogleAction, checkPlatformKeyAction, forgetMerchantRegistrationAction, removePlatformKeyAction, saveEbayKeysAction, saveMicrosoftAdsKeysAction, savePlatformKeyAction, switchGoogleAdsAction } from "./actions";
import { ebayCallbackUrl, ebayDeletionEndpoint, ebayVerificationToken } from "@/server/connectors/ebay";
import { etsyRedirectUri } from "@/server/connectors/etsy";
import { MERCHANT_SCOPE } from "@/server/connectors/merchantCenter";
import { getT } from "@/server/i18n";
import { Rich } from "@/components/Rich";
import type { TFunction } from "@/lib/i18n";
import { PageHelp } from "@/components/ServiceInfo";

export const dynamic = "force-dynamic";

/** English text for YouTube's API audit form: what the platform does with the YouTube API. */
function youtubeAuditText(site: string): string {
  return [
    `Marketing Intelligence (${site}) is a marketing dashboard for small local businesses.`,
    "Each business connects its own YouTube channel with Google sign-in (OAuth) and uses the platform to:",
    "1) upload its own ad and promo videos (videos.insert) and set title, description, tags, thumbnail, privacy and scheduled release;",
    "2) edit its channel look: description, keywords, banner, watermark, trailer; manage its playlists;",
    "3) read and reply to comments on its own videos and hold spam for review;",
    "4) see its own channel statistics (YouTube Analytics: views, watch time, subscribers, top videos, traffic sources).",
    "Only the channel owner's data is used, only inside their own account; nothing is shared with other users or sold.",
    "Tokens are stored encrypted; the user can disconnect at any time, which deletes the stored sign-in.",
    `Privacy policy: ${site}/privacy. Terms: ${site}/terms.`,
  ].join(" ");
}

/** English text for X's question about how the API will be used. */
function xUseCase(site: string): string {
  return [
    `Marketing Intelligence (${site}) is a marketing dashboard for small businesses.`,
    "Each business connects its own X account with OAuth 2.0 and uses the platform to publish its own pictures and videos to that account,",
    "and to see the numbers of its own posts (views, clicks, likes, new followers) next to its other channels.",
    "Every post is written and confirmed by the account owner. We do not read, analyze or store other people's posts, do not send automated replies or messages, and do not share or sell X data.",
  ].join(" ");
}

interface Step {
  text: ReactNode;
  link?: { href: string; label: string };
  copy?: { label: string; value: string }[];
}

function Steps({ steps }: { steps: Step[] }) {
  return (
    <ol className="space-y-3">
      {steps.map((s, i) => (
        <li key={i} className="flex gap-3 text-sm text-gray-800">
          <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-50 text-xs font-semibold text-brand-700">{i + 1}</span>
          <div className="min-w-0 flex-1">
            <div>{s.text}</div>
            {s.link && (
              <a href={s.link.href} target="_blank" rel="noopener noreferrer" className="mt-1 inline-block text-xs font-medium text-brand-700 hover:underline">
                {s.link.label} ↗
              </a>
            )}
            {s.copy?.map((c) => <CopyField key={c.label} label={c.label} value={c.value} />)}
          </div>
        </li>
      ))}
    </ol>
  );
}

/** Keys of three parts. A saved secret can be left empty. */
function ThreeKeysForm({ provider, action, fields, saved, t }: { provider: PlatformKeyProvider; action: (form: FormData) => Promise<void>; fields: { name: string; label: string; value?: string; secret: boolean }[]; saved?: PlatformKeyStatus; t: TFunction }) {
  return (
    <div className="mt-4 rounded-lg border border-gray-200 bg-gray-50 p-4">
      <form action={action} className="grid gap-3 sm:grid-cols-3" data-testid={`key-form-${provider}`}>
        {fields.map((f) => (
          <label key={f.name} className="block text-sm">
            <span className="font-medium text-gray-800">{f.label}</span>
            <input
              name={f.name}
              type={f.secret ? "password" : "text"}
              required={!(f.secret && saved)}
              defaultValue={f.value}
              placeholder={f.secret && saved ? t("Saved. Leave empty to keep it") : ""}
              autoComplete={f.secret ? "new-password" : "off"}
              className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
          </label>
        ))}
        <div className="sm:col-span-3"><SubmitButton pendingText={t("Checking…")}>{t("Save and check")}</SubmitButton></div>
      </form>
      {saved && (
        <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-gray-600">
          <span>{t("Saved")} {new Date(saved.updatedAt).toLocaleString("en-US")}{saved.checkResult && ` · ${t("last check:")} ${t(saved.checkResult.replace(/^(ok|fail): /, ""))}`}</span>
          <ConfirmButton
            action={removePlatformKeyAction}
            fields={{ provider }}
            label={t("Remove keys")}
            title={t("Remove these app keys?")}
            lines={[t("Nobody can connect this platform until new keys are saved."), t("Accounts already connected stop working when their sign-in needs renewing.")]}
            confirmLabel={t("Remove")}
            pendingLabel={t("Removing…")}
            triggerClassName="text-xs text-red-700 hover:underline"
          />
        </div>
      )}
      <p className="mt-2 text-xs text-gray-500">{t("The secret is stored encrypted and is never shown again. Keys are checked with the platform before they are saved.")}</p>
    </div>
  );
}

function KeyForm({ provider, idLabel, secretLabel, saved, t }: { provider: PlatformKeyProvider; idLabel: string; secretLabel: string; saved?: PlatformKeyStatus; t: TFunction }) {
  return (
    <div className="mt-4 rounded-lg border border-gray-200 bg-gray-50 p-4">
      <form action={savePlatformKeyAction} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end" data-testid={`key-form-${provider}`}>
        <input type="hidden" name="provider" value={provider} />
        <label className="block text-sm">
          <span className="font-medium text-gray-800">{idLabel}</span>
          <input name="client_id" required defaultValue={saved?.clientId} autoComplete="off" className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
        </label>
        <label className="block text-sm">
          <span className="font-medium text-gray-800">{secretLabel}</span>
          <input
            name="secret"
            type="password"
            autoComplete="new-password"
            required={!saved}
            placeholder={saved ? t("Saved. Leave empty to keep it") : ""}
            className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
          />
        </label>
        <SubmitButton pendingText={t("Checking…")}>{t("Save and check")}</SubmitButton>
      </form>
      {saved && (
        <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-gray-600">
          <span>
            {t("Saved")} {new Date(saved.updatedAt).toLocaleString("en-US")}
            {saved.checkResult && ` · ${t("last check:")} ${t(saved.checkResult.replace(/^(ok|fail): /, ""))}`}
          </span>
          <form action={checkPlatformKeyAction}>
            <input type="hidden" name="provider" value={provider} />
            <Button variant="secondary">{t("Check again")}</Button>
          </form>
          <ConfirmButton
            action={removePlatformKeyAction}
            fields={{ provider }}
            label={t("Remove keys")}
            title={t("Remove these app keys?")}
            lines={[t("Nobody can connect this platform until new keys are saved."), t("Accounts already connected stop working when their sign-in needs renewing.")]}
            confirmLabel={t("Remove")}
            pendingLabel={t("Removing…")}
            triggerClassName="text-xs text-red-700 hover:underline"
          />
        </div>
      )}
      <p className="mt-2 text-xs text-gray-500">{t("The secret is stored encrypted and is never shown again. Keys are checked with the platform before they are saved.")}</p>
    </div>
  );
}

function Section({ id, title, ready, minutes, children, intro, t }: { id: string; title: string; ready: boolean; minutes: string; intro: ReactNode; children: ReactNode; t: TFunction }) {
  return (
    <Card
      className="scroll-mt-6"
      title={
        <span id={id} className="flex items-center gap-2">
          {title} {ready ? <Badge tone="green">{t("Ready")}</Badge> : <Badge tone="amber">{t("Not set up")}</Badge>}
        </span>
      }
      actions={<span className="text-xs text-gray-500">{minutes}</span>}
    >
      <p className="mb-4 text-sm text-gray-600">{intro}</p>
      {children}
    </Card>
  );
}

// Platform setup: the platform owner connects the platform apps once; afterwards every user only
// presses Connect in Ad Studio and signs in.
export default async function PlatformSetupPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getAppContext();
  const db = getPool();
  if (!(await isPlatformAdmin(db, ctx.userId))) redirect("/app/companies");
  const cfg = loadConfig();
  const saved = Object.fromEntries((await listPlatformKeyStatus(db)).map((s) => [s.provider, s])) as Partial<Record<PlatformKeyProvider, PlatformKeyStatus>>;
  const site = cfg.appUrl.replace(/\/$/, "");
  const domain = new URL(site).hostname;
  const metaReady = Boolean(saved.meta || (cfg.meta.appId && cfg.meta.appSecret));
  const tiktokReady = Boolean(saved.tiktok || (cfg.studio.tiktok.clientKey && cfg.studio.tiktok.clientSecret));
  const tiktokAdsReady = Boolean(saved.tiktok_ads || (cfg.studio.tiktokAds.appId && cfg.studio.tiktokAds.secret));
  const xReady = Boolean(saved.x_twitter || (cfg.studio.x.clientId && cfg.studio.x.clientSecret));
  const googleReady = Boolean(cfg.google.clientId && cfg.google.clientSecret);
  const googleAdsOn = Boolean(saved.google_ads) || cfg.google.adsEnabled;
  const microsoftReady = Boolean(saved.microsoft_ads || (cfg.studio.microsoftAds.clientId && cfg.studio.microsoftAds.clientSecret && cfg.studio.microsoftAds.developerToken));
  const ebayReady = Boolean(saved.ebay);
  const etsyReady = Boolean(saved.etsy);
  // Google's approval is not told to us; a connected profile proves it.
  const businessOn = Boolean((await db.query("select 1 from public.studio_accounts where platform = 'google_business' and status = 'connected' limit 1")).rows[0]);
  const merchantReady = Boolean(saved.google_merchant);
  const fromEnv = (p: PlatformKeyProvider, ready: boolean) => ready && !saved[p] ? <p className="mb-3 text-xs text-gray-500">{t("Keys currently come from the server settings. Saving keys here replaces them.")}</p> : null;

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{t("Platform setup")}</h1>
        <p className="mt-1 text-sm text-gray-600">
          <Rich text={t("A one-time job for the platform owner. Each social network needs an “app” that belongs to this platform. Once its keys are saved here, every user only presses **Connect** in Ad Studio → Accounts and signs in to their own account. Nothing else is needed from them.")} />
        </p>
      </div>
      <PageHelp id="platform" t={t} />
      {sp.ok && <Notice tone="green">{t(sp.ok)}</Notice>}
      {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}

      <div className="grid gap-2 sm:grid-cols-4" data-testid="setup-overview">
        {[
          { id: "meta", label: "Facebook & Instagram", ready: metaReady },
          { id: "google", label: "YouTube", ready: googleReady },
          { id: "google-ads", label: "Google Ads", ready: googleReady && googleAdsOn },
          { id: "google-business", label: "Google Business Profile", ready: businessOn },
          { id: "tiktok", label: "TikTok", ready: tiktokReady },
          { id: "tiktok-ads", label: t("TikTok ads"), ready: tiktokAdsReady },
          { id: "x_twitter", label: "X (Twitter)", ready: xReady },
          { id: "microsoft_ads", label: "Microsoft Ads (Bing)", ready: microsoftReady },
          { id: "merchant", label: "Google Merchant Center", ready: googleReady && merchantReady },
          { id: "ebay", label: "eBay", ready: ebayReady },
          { id: "etsy", label: "Etsy", ready: etsyReady },
        ].map((x) => (
          <a key={x.id} href={`#${x.id}`} className="min-h-11 flex items-center justify-between rounded-xl border border-gray-200 bg-white px-4 py-2 text-[15px] hover:bg-gray-50">
            <span>{x.label}</span>
            <span className={x.ready ? "text-green-700" : "text-amber-700"}>{x.ready ? "✓" : "○"}</span>
          </a>
        ))}
      </div>

      <Section
        t={t}
        id="meta"
        title={t("Facebook and Instagram (Meta)")}
        ready={metaReady}
        minutes={t("about 15 minutes")}
        intro={t("Lets users see reports on Meta ads, Facebook Pages and Instagram, post there and run ads. You need a Facebook account that manages your business portfolio.")}
      >
        {fromEnv("meta", metaReady)}
        <Steps
          steps={[
            { text: <Rich text={t("Open Meta for Developers and press **Create app**. Name it, for example, after this platform.")} />, link: { href: "https://developers.facebook.com/apps/creation/", label: t("Create a Meta app") } },
            { text: <Rich text={t("On the **Use cases** step tick three: **Measure ad performance data with Marketing API**, **Manage everything on your Page** and **Manage messaging and content on Instagram**.")} /> },
            { text: <Rich text={t("Pick your **business portfolio** (the one that owns your Page and ad account) and finish with **Create app**.")} /> },
            {
              text: <Rich text={t("In the app’s left menu: **Use cases** → **Customize** next to each one → **Permissions and features**. Press **Add** next to these:")} />,
              copy: [
                { label: t("Page: for reports"), value: "read_insights" },
                { label: t("Page: for posting"), value: "pages_manage_posts" },
                { label: t("Instagram: for reports"), value: "instagram_manage_insights" },
                { label: t("Instagram: for posting"), value: "instagram_content_publish" },
                { label: t("Requests from ads: read them"), value: "leads_retrieval" },
                { label: t("Requests from ads: make the form"), value: "pages_manage_ads" },
              ],
            },
            {
              text: <Rich text={t("In the left menu: **Facebook Login for Business** → **Settings**. Paste this address into **Valid OAuth Redirect URIs** and press **Save changes**. It is the same one for reports and for posting.")} />,
              copy: [{ label: t("Return address"), value: cfg.meta.redirectUri }],
            },
            {
              text: <Rich text={t("Open **App settings → Basic**. Fill in the fields below, choose any **Category**, upload the icon and press Save changes.")} />,
              copy: [
                { label: t("App domains"), value: domain },
                { label: t("Privacy Policy URL"), value: `${site}/privacy` },
                { label: t("Terms of Service URL"), value: `${site}/terms` },
                { label: t("User data deletion (Data deletion instructions URL)"), value: `${site}/privacy` },
              ],
              link: { href: "/icons/icon-512.png", label: t("Open the icon to save it") },
            },
            { text: <Rich text={t("On the same page copy **App ID** and **App Secret** (press Show) into the form below and press **Save and check**.")} /> },
            { text: <Rich text={t("In the left menu open **Publish** and press **Publish**. Important: while the app is **Unpublished**, only you see the posts made from here; other people do not.")} /> },
            {
              text: <Rich text={t("Done for your own Pages. To let other businesses connect, Meta must check your company (Business Verification) and the permissions (App Review): ads_read, read_insights, pages_show_list, pages_read_engagement, pages_manage_posts, instagram_basic, instagram_manage_insights, instagram_content_publish, business_management, ads_management for running ads, and leads_retrieval with pages_manage_ads for request forms.")} />,
              link: { href: "https://developers.facebook.com/docs/resp-plat-initiatives/individual-processes/app-review", label: t("About App Review") },
            },
          ]}
        />
        <KeyForm t={t} provider="meta" idLabel="App ID" secretLabel="App Secret" saved={saved.meta} />
      </Section>

      <Section
        t={t}
        id="google"
        title={t("YouTube (Google)")}
        ready={googleReady}
        minutes={t("about 5 minutes")}
        intro={t("Uses the same Google sign-in client as Data Connections. A few settings in Google Cloud switch on YouTube publishing, channel management and statistics.")}
      >
        <Steps
          steps={[
            { text: <Rich text={t("Switch on **YouTube Data API v3**: open the link and press **Enable**.")} />, link: { href: "https://console.cloud.google.com/apis/library/youtube.googleapis.com", label: "YouTube Data API v3" } },
            { text: <Rich text={t("Switch on **YouTube Analytics API** the same way (for channel statistics).")} />, link: { href: "https://console.cloud.google.com/apis/library/youtubeanalytics.googleapis.com", label: "YouTube Analytics API" } },
            {
              text: <Rich text={t("Open **Clients**, click your web client and add this address under **Authorized redirect URIs**. Press Save.")} />,
              link: { href: "https://console.cloud.google.com/auth/clients", label: t("Google Auth Platform → Clients") },
              copy: [{ label: t("Return address"), value: `${site}/api/studio/oauth/google/callback` }],
            },
            {
              text: <Rich text={t("Open **Data Access** → **Add or remove scopes**, paste the three scopes into “Manually add scopes”, press Add to table, Update, then Save.")} />,
              link: { href: "https://console.cloud.google.com/auth/scopes", label: t("Google Auth Platform → Data Access") },
              copy: [
                { label: t("Scope 1"), value: "https://www.googleapis.com/auth/youtube.upload" },
                { label: t("Scope 2"), value: "https://www.googleapis.com/auth/youtube.force-ssl" },
                { label: t("Scope 3"), value: "https://www.googleapis.com/auth/yt-analytics.readonly" },
              ],
            },
            {
              text: <Rich text={t("Open **Audience**. If the app is in **Testing**, add the Google accounts that will connect under Test users, or press **Publish app**. Until Google verifies the app, people see “Google hasn’t verified this app”: press **Advanced → Continue**.")} />,
              link: { href: "https://console.cloud.google.com/auth/audience", label: t("Google Auth Platform → Audience") },
            },
            {
              text: <Rich text={t("Ask YouTube for the **API audit** (free). Until it passes, videos published from the platform stay private. Open the form, choose “I would like to request an audit”, and paste the text below into the description.")} />,
              link: { href: "https://support.google.com/youtube/contact/yt_api_form", label: t("YouTube API Services audit form") },
              copy: [
                { label: t("Website"), value: site },
                { label: t("Privacy Policy URL"), value: `${site}/privacy` },
                { label: t("Text for the description"), value: youtubeAuditText(site) },
              ],
            },
          ]}
        />
        <div className="mt-4 flex items-center gap-3 rounded-lg border border-gray-200 bg-gray-50 p-4 text-sm">
          {googleReady ? (
            <>
              <span className="flex-1 text-gray-700">{t("The Google sign-in client is in the server settings.")}</span>
              <form action={checkGoogleAction}>
                <SubmitButton pendingText={t("Checking…")}>{t("Check")}</SubmitButton>
              </form>
            </>
          ) : (
            <span className="text-amber-800">{t("The Google sign-in client (GOOGLE_OAUTH_CLIENT_ID / SECRET) is not in the server settings yet.")}</span>
          )}
        </div>
      </Section>

      <Section
        t={t}
        id="google-business"
        title="Google Business Profile"
        ready={businessOn}
        minutes={t("about 10 minutes, then wait for Google’s answer")}
        intro={t("Lets every business put photos, videos and posts on its Google Maps card, fix the profile and answer reviews from here. Google opens this only to platforms it has approved.")}
      >
        <Steps
          steps={[
            { text: <Rich text={t("Have your own Business Profile that is **verified** and at least **60 days old**, with a website in it. Google refuses younger ones.")} />, link: { href: "https://business.google.com/locations", label: "Google Business Profile" } },
            {
              text: <Rich text={t("Find the **project number** of the platform’s Google Cloud project: open the link, check the project name at the top, copy the number.")} />,
              link: { href: "https://console.cloud.google.com/iam-admin/settings", label: t("Google Cloud → Settings") },
            },
            {
              text: <Rich text={t("Open the form, choose **Application for Basic API Access** and send it from the Google account that owns or manages the profile.")} />,
              link: { href: "https://support.google.com/business/contact/api_default", label: t("Request form") },
              copy: [{ label: t("Text for “how will you use the API”"), value: `Marketing Intelligence (${site}) is a marketing dashboard for small businesses. Each business owner signs in with Google (OAuth) and connects the Business Profile they manage. On the owner's request the platform publishes their photos, videos and posts, updates the description, phone, website and hours, shows reviews and publishes the owner's replies, and shows daily performance numbers (views, calls, website clicks). Data is used only inside the owner's own account. Privacy policy: ${site}/privacy.` }],
            },
            { text: <Rich text={t("When Google’s approval email arrives, open each link and press **Enable**.")} />, link: { href: "https://console.cloud.google.com/apis/library/mybusinessaccountmanagement.googleapis.com", label: "Account Management API" } },
            { text: <Rich text={t("Press **Enable** here too.")} />, link: { href: "https://console.cloud.google.com/apis/library/mybusinessbusinessinformation.googleapis.com", label: "Business Information API" } },
            { text: <Rich text={t("Press **Enable** here too.")} />, link: { href: "https://console.cloud.google.com/apis/library/businessprofileperformance.googleapis.com", label: "Business Profile Performance API" } },
            { text: <Rich text={t("Press **Enable** here too.")} />, link: { href: "https://console.cloud.google.com/apis/library/mybusiness.googleapis.com", label: "Google My Business API" } },
            {
              text: <Rich text={t("Open **Data Access** → **Add or remove scopes**, paste this scope into “Manually add scopes”, press Add to table, Update, then Save.")} />,
              link: { href: "https://console.cloud.google.com/auth/scopes", label: t("Google Auth Platform → Data Access") },
              copy: [{ label: t("Scope"), value: "https://www.googleapis.com/auth/business.manage" }],
            },
            { text: <Rich text={t("Done. Open **Media library** → **Connectors** → **Google Business Profile** and press Connect.")} /> },
          ]}
        />
      </Section>

      <Section
        t={t}
        id="google-ads"
        title="Google Ads"
        ready={googleReady && googleAdsOn}
        minutes={t("about 10 minutes")}
        intro={t("Lets every business connect its Google Ads with one Google sign-in: spend, clicks and conversions per campaign and day go to Analytics, and ads can be built from the Media library. Agencies sign in once and pick their clients’ accounts.")}
      >
        <Steps
          steps={[
            {
              text: <Rich text={t("Have a Google Ads account. If you have none, create one (free): sign in, and when it offers a first campaign choose **Switch to Expert Mode** → **Create an account without a campaign**. An agency can use a **manager account** instead.")} />,
              link: { href: "https://ads.google.com/home/", label: "Google Ads" },
            },
            {
              text: <Rich text={t("Switch on **Google Ads API** in the platform’s Google Cloud project (the same project as the Google sign-in client): open the link, check the project name at the top, press **Enable**.")} />,
              link: { href: "https://console.cloud.google.com/apis/library/googleads.googleapis.com", label: "Google Ads API" },
            },
            {
              text: <Rich text={t("Open **Data Access** → **Add or remove scopes**, paste this scope into “Manually add scopes”, press Add to table, Update, then Save.")} />,
              link: { href: "https://console.cloud.google.com/auth/scopes", label: t("Google Auth Platform → Data Access") },
              copy: [{ label: t("Scope"), value: "https://www.googleapis.com/auth/adwords" }],
            },
            {
              text: <Rich text={t("Ask for **Explorer access** (free, usually approved automatically): open the Google Ads API page, press **Upgrade access level** → **Apply for access**. Until then Google lets the platform read only test accounts. Explorer is enough for reports and ads (2,880 requests a day); Basic is for later, when there are many clients.")} />,
              link: { href: "https://console.cloud.google.com/apis/api/googleads.googleapis.com/overview", label: t("Google Ads API → Overview") },
              copy: [{ label: t("Text for “how will you use the API”"), value: `Marketing Intelligence (${site}) is a reporting and ad-management dashboard for small businesses and their agencies. Each advertiser signs in with Google (OAuth) and picks its own Google Ads accounts (or its clients' accounts under a manager account). The platform reads campaign performance by day (impressions, clicks, cost, conversions, conversion value) for the advertiser's own dashboard, and builds Demand Gen campaigns that are always created paused; the advertiser switches them on. Data is used only inside the advertiser's own account. Privacy policy: ${site}/privacy.` }],
            },
            { text: <Rich text={t("Press **Switch on Google Ads** below: it lets the Media library build Google Ads campaigns. The numbers connector is always there: a company → **Connectors** → **Add a connector** → **Google Ads**, sign in with Google, pick the account.")} /> },
          ]}
        />
        <div className="mt-4 rounded-lg border border-gray-200 bg-gray-50 p-4 text-sm" data-testid="google-ads-switch">
          {!googleReady ? (
            <span className="text-amber-800">{t("The Google sign-in client (GOOGLE_OAUTH_CLIENT_ID / SECRET) is not in the server settings yet.")}</span>
          ) : googleAdsOn ? (
            <div className="flex flex-wrap items-center gap-3">
              <span className="flex-1 text-gray-700">{saved.google_ads ? t("Google Ads is switched on.") : t("Google Ads is switched on in the server settings (GOOGLE_ADS_ENABLED).")}</span>
              {saved.google_ads && (
                <ConfirmButton
                  action={switchGoogleAdsAction}
                  fields={{ on: "0" }}
                  label={t("Switch off")}
                  title={t("Switch Google Ads off?")}
                  lines={[t("Nobody can connect new Google Ads accounts."), t("Accounts already connected keep loading data.")]}
                  confirmLabel={t("Switch off")}
                  pendingLabel={t("Switching off…")}
                  triggerClassName="text-xs text-red-700 hover:underline"
                />
              )}
            </div>
          ) : (
            <form action={switchGoogleAdsAction} className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
              <input type="hidden" name="on" value="1" />
              <label className="block text-sm">
                <span className="font-medium text-gray-800">{t("Developer token (not needed; only if you already have one)")}</span>
                <input name="developer_token" type="password" autoComplete="off" className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
              </label>
              <SubmitButton pendingText={t("Saving…")}>{t("Switch on Google Ads")}</SubmitButton>
            </form>
          )}
          <p className="mt-2 text-xs text-gray-500">{t("If something in Google is not done yet, the person connecting sees exactly which step is missing.")}</p>
        </div>
      </Section>

      <Section
        t={t}
        id="tiktok"
        title="TikTok"
        ready={tiktokReady}
        minutes={t("about 15 minutes + TikTok review")}
        intro={t("Lets users post videos to their TikTok accounts. Until TikTok reviews the app, posts are visible only to their author (TikTok’s rule).")}
      >
        {fromEnv("tiktok", tiktokReady)}
        <Steps
          steps={[
            { text: <Rich text={t("Sign in to TikTok for Developers, open **Manage apps** and press **Connect an app** (or Create app).")} />, link: { href: "https://developers.tiktok.com/apps/", label: t("TikTok for Developers → Manage apps") } },
            {
              text: <Rich text={t("Fill in the app details: icon, name, category, a short description, and these addresses. Platform: **Web**.")} />,
              copy: [
                { label: t("Website URL"), value: site },
                { label: t("Terms of Service URL"), value: `${site}/terms` },
                { label: t("Privacy Policy URL"), value: `${site}/privacy` },
              ],
            },
            { text: <Rich text={t("Under **Products** add **Login Kit** and **Content Posting API**. In Content Posting API switch on **Direct Post**.")} /> },
            { text: <Rich text={t("In Login Kit → **Redirect URI** (Web) paste this address.")} />, copy: [{ label: t("Redirect URI"), value: `${site}/api/studio/oauth/tiktok/callback` }] },
            { text: <Rich text={t("Under **Scopes** make sure **user.info.basic** and **video.publish** are added.")} /> },
            { text: <Rich text={t("Copy **Client key** and **Client secret** into the form below and press **Save and check**.")} /> },
            {
              text: <Rich text={t("Press **Submit for review**. TikTok usually answers within days. Until then you can test in the **Sandbox** tab: add your TikTok account as a target user and use the Sandbox’s own Client key and secret.")} />,
            },
          ]}
        />
        <KeyForm t={t} provider="tiktok" idLabel="Client key" secretLabel="Client secret" saved={saved.tiktok} />
      </Section>

      <Section
        t={t}
        id="tiktok-ads"
        title={t("TikTok ads")}
        ready={tiktokAdsReady}
        minutes={t("about 10 minutes + 1–2 days approval")}
        intro={t("Lets users create paid TikTok campaigns in their TikTok Ads Manager accounts. It is a separate app in TikTok API for Business.")}
      >
        {fromEnv("tiktok_ads", tiktokAdsReady)}
        <Steps
          steps={[
            { text: <Rich text={t("Open TikTok API for Business, sign in with your TikTok for Business account and press **Become a developer** (TikTok approves it in 1–2 days).")} />, link: { href: "https://business-api.tiktok.com/portal/apps", label: t("TikTok API for Business → My Apps") } },
            {
              text: <Rich text={t("Press **Create an app**. Paste this address as the **Advertiser redirect URL**. Under scopes tick everything for Ad Account, Ads Management, Creative and Reporting.")} />,
              copy: [{ label: t("Advertiser redirect URL"), value: `${site}/api/studio/oauth/tiktok_ads/callback` }],
            },
            { text: <Rich text={t("After TikTok approves the app, copy its **App ID** and **Secret** into the form below and press **Save and check**.")} /> },
          ]}
        />
        <KeyForm t={t} provider="tiktok_ads" idLabel="App ID" secretLabel="Secret" saved={saved.tiktok_ads} />
      </Section>

      <Section
        t={t}
        id="microsoft_ads"
        title="Microsoft Ads (Bing)"
        ready={microsoftReady}
        minutes={t("about 20 minutes")}
        intro={t("Lets users make search ads on Bing and see their spend next to other channels. Microsoft takes no money for this access.")}
      >
        {fromEnv("microsoft_ads", microsoftReady)}
        <Steps
          steps={[
            { text: <Rich text={t("Open a **Microsoft Advertising** account, if there is none yet. It is free. When it offers to make the first ad, skip it or leave it switched off.")} />, link: { href: "https://ads.microsoft.com", label: t("Open Microsoft Advertising") } },
            { text: <Rich text={t("In the same account open the developer settings and press **Request Token**. Copy the token: this is the first key.")} />, link: { href: "https://ads.microsoft.com/cc/Settings/DevSettings", label: t("Open the developer settings") } },
            {
              text: <Rich text={t("Register the platform as an app in **Microsoft Entra** (Azure). A personal @outlook.com or @hotmail.com account does not open this page by itself: Microsoft asks to create a free Azure directory first. Press **New registration**, give any name, and under supported accounts choose the option with **any Entra ID tenant and personal Microsoft accounts**.")} />,
              link: { href: "https://go.microsoft.com/fwlink/?linkid=2083908", label: t("Open app registrations") },
            },
            { text: <Rich text={t("In the same form, under Redirect URI choose **Web** and paste this address. Press **Register**.")} />, copy: [{ label: "Redirect URI", value: cfg.studio.microsoftAds.redirectUri }] },
            { text: <Rich text={t("Copy the **Application (client) ID** from the Overview page. Then open **Certificates & secrets** → **New client secret** and copy its **Value** (not the Secret ID): Microsoft shows it only once. It has an end date, choose the longest.")} /> },
            { text: <Rich text={t("Paste all three below and press **Save and check**.")} /> },
          ]}
        />
        <ThreeKeysForm
          t={t}
          provider="microsoft_ads"
          action={saveMicrosoftAdsKeysAction}
          saved={saved.microsoft_ads}
          fields={[
            { name: "client_id", label: "Application (client) ID", value: saved.microsoft_ads?.clientId, secret: false },
            { name: "client_secret", label: "Client secret (Value)", secret: true },
            { name: "developer_token", label: "Developer token", secret: true },
          ]}
        />
      </Section>

      <Section
        t={t}
        id="x_twitter"
        title="X (Twitter)"
        ready={xReady}
        minutes={t("about 10 minutes")}
        intro={t("Lets users post pictures and videos to X and see the numbers of their posts. X charges the platform for use, there is no monthly fee.")}
      >
        {fromEnv("x_twitter", xReady)}
        <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900" data-testid="x-prices">
          <p className="font-medium">{t("What X charges (prices of October 27, 2026)")}</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            <li>{t("A post without a link: 1.5 cents. A post with a link: 20 cents.")}</li>
            <li>{t("Numbers of posts: 0.1 cent per post for your own account, 0.5 cent for other people's accounts.")}</li>
            <li>{t("X does not name a price for uploading files and for statistics by day. Set a monthly limit to be safe.")}</li>
          </ul>
        </div>
        <Steps
          steps={[
            { text: <Rich text={t("Sign in to the X developer console with your own X account and accept the agreement. When it asks what you will use the API for, paste this text.")} />, link: { href: "https://console.x.com", label: t("Open the X developer console") }, copy: [{ label: t("Use case"), value: xUseCase(site) }] },
            { text: <Rich text={t("Press **Create App** (or New App) and give it any name, for example the name of this platform.")} /> },
            {
              text: <Rich text={t("In the app's sign-in settings (OAuth 2.0) choose the type **Web App** and the permission to read and write posts. Paste these addresses.")} />,
              copy: [
                { label: t("Callback URI"), value: cfg.studio.x.redirectUri },
                { label: t("Website URL"), value: site },
                { label: t("Terms of Service URL"), value: `${site}/terms` },
                { label: t("Privacy Policy URL"), value: `${site}/privacy` },
              ],
            },
            { text: <Rich text={t("Buy a small amount of credits (X takes the money from them) and set a **spending limit** for the month right there.")} /> },
            { text: <Rich text={t("Copy the OAuth 2.0 **Client ID** and **Client Secret** into the form below and press **Save and check**. X shows the secret only once. API Key and Access Token do not fit here.")} /> },
          ]}
        />
        <KeyForm t={t} provider="x_twitter" idLabel="Client ID" secretLabel="Client Secret" saved={saved.x_twitter} />
      </Section>

      <Section
        t={t}
        id="merchant"
        title="Google Merchant Center"
        ready={googleReady && merchantReady}
        minutes={t("about 10 minutes, once")}
        intro={t("Lets online stores connect Merchant Center with one Google sign-in: how often each product is shown and clicked on Google (free listings and Shopping ads). Google asks the platform to register with its Merchant API once, from a Merchant Center account of the platform itself.")}
      >
        <Steps
          steps={[
            {
              text: <Rich text={t("Have a Merchant Center account for this platform’s own website, with the website **verified**: Merchant Center → Settings → **Business info** → Website. (It is free; no products are needed.)")} />,
              link: { href: "https://merchants.google.com/", label: "Google Merchant Center" },
              copy: [{ label: t("Website"), value: site }],
            },
            {
              text: <Rich text={t("Switch on **Merchant API** in the platform’s Google Cloud project: open the link, check the project name at the top, press **Enable**.")} />,
              link: { href: "https://console.cloud.google.com/apis/library/merchantapi.googleapis.com", label: "Merchant API" },
            },
            {
              text: <Rich text={t("Open **Data Access** → **Add or remove scopes**, paste this scope into “Manually add scopes”, press Add to table, Update, then Save.")} />,
              link: { href: "https://console.cloud.google.com/auth/scopes", label: t("Google Auth Platform → Data Access") },
              copy: [{ label: t("Scope"), value: MERCHANT_SCOPE }],
            },
            { text: <Rich text={t("Copy the **Merchant Center ID** (the number at the top right of Merchant Center), paste it below and press **Register with Google**. Sign in with the Google account that is an **administrator** of that Merchant Center account.")} /> },
            { text: <Rich text={t("Done. Each store then connects on its own: a company → **Connectors** → **Add a connector** → **Google Merchant Center**, sign in with Google, pick the account.")} /> },
          ]}
        />
        <div className="mt-4 rounded-lg border border-gray-200 bg-gray-50 p-4 text-sm" data-testid="merchant-register">
          {!googleReady ? (
            <span className="text-amber-800">{t("The Google sign-in client (GOOGLE_OAUTH_CLIENT_ID / SECRET) is not in the server settings yet.")}</span>
          ) : merchantReady ? (
            <div className="flex flex-wrap items-center gap-3">
              <span className="flex-1 text-gray-700">{t("Registered with Merchant Center account {id}.", { id: saved.google_merchant!.clientId })}</span>
              <form action={forgetMerchantRegistrationAction}>
                <Button variant="secondary">{t("Register again")}</Button>
              </form>
            </div>
          ) : !ctx.company ? (
            <span className="text-amber-800">{t("Open any company first (the button needs one), then come back here.")}</span>
          ) : (
            <form method="get" action="/api/oauth/google/start" className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
              <input type="hidden" name="provider" value="google_merchant_center" />
              <input type="hidden" name="purpose" value="register_gcp" />
              <input type="hidden" name="company" value={ctx.company.id} />
              <label className="block text-sm">
                <span className="font-medium text-gray-800">{t("Merchant Center ID")}</span>
                <input name="account" required inputMode="numeric" pattern="[0-9]{1,20}" autoComplete="off" className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
              </label>
              <Button>{t("Register with Google")}</Button>
            </form>
          )}
        </div>
      </Section>

      <Section
        t={t}
        id="ebay"
        title="eBay"
        ready={ebayReady}
        minutes={t("about 15 minutes + eBay approval of the developer account")}
        intro={t("Lets eBay sellers connect with one eBay sign-in: orders, sales, refunds and products per day, plus listing views. It needs the platform’s own eBay app (free).")}
      >
        <Steps
          steps={[
            { text: <Rich text={t("Join the **eBay Developers Program** (free) with your eBay account. eBay may take up to a day to approve it.")} />, link: { href: "https://developer.ebay.com/signin?tab=register", label: t("eBay Developers Program") } },
            { text: <Rich text={t("Open **Application Keys** and create a keyset under **Production** (any app name).")} />, link: { href: "https://developer.ebay.com/my/keys", label: t("eBay → Application Keys") } },
            {
              text: <Rich text={t("eBay asks about **Marketplace account deletion** before it turns the Production keys on. Open Alerts & Notifications, choose this option, enter your email, paste the address and the token below, press **Save**, then **Send Test Notification**: it must show success.")} />,
              link: { href: "https://developer.ebay.com/my/push/?env=production&index=0", label: t("eBay → Alerts & Notifications") },
              copy: [
                { label: t("Notification endpoint URL"), value: ebayDeletionEndpoint(site) },
                { label: t("Verification token"), value: cfg.tokenEncryptionKey ? ebayVerificationToken(cfg.tokenEncryptionKey) : "—" },
              ],
            },
            {
              text: <Rich text={t("Open **User Tokens** → **Get a Token from eBay via Your Application** → **Add eBay Redirect URL**. Fill in the fields below, choose **OAuth**, press Save. Copy the **RuName** it shows (eBay Redirect URL name).")} />,
              link: { href: "https://developer.ebay.com/my/auth/?env=production&index=0", label: t("eBay → User Tokens") },
              copy: [
                { label: t("Privacy Policy URL"), value: `${site}/privacy` },
                { label: t("Your auth accepted URL"), value: ebayCallbackUrl(site) },
                { label: t("Your auth declined URL"), value: ebayCallbackUrl(site) },
              ],
            },
            { text: <Rich text={t("Paste **App ID**, **Cert ID** (Production) and the **RuName** below and press **Save and check**.")} /> },
          ]}
        />
        <ThreeKeysForm
          t={t}
          provider="ebay"
          action={saveEbayKeysAction}
          saved={saved.ebay}
          fields={[
            { name: "app_id", label: "App ID (Client ID)", value: saved.ebay?.clientId, secret: false },
            { name: "cert_id", label: "Cert ID (Client Secret)", secret: true },
            { name: "ru_name", label: "RuName", secret: false },
          ]}
        />
      </Section>

      <Section
        t={t}
        id="etsy"
        title="Etsy"
        ready={etsyReady}
        minutes={t("about 5 minutes")}
        intro={t("Lets Etsy shops connect with one Etsy sign-in: orders, sales, refunds and products per day. It needs the platform’s own Etsy app (free).")}
      >
        <Steps
          steps={[
            { text: <Rich text={t("Sign in to Etsy and create an app: name, short description, and the answers about how it is used (reading your own shop’s orders for analytics).")} />, link: { href: "https://www.etsy.com/developers/register", label: t("Etsy → Create a new app") } },
            {
              text: <Rich text={t("Open **Your apps** → the app → **Edit**, and add this address under **Callback URLs**. Press Save.")} />,
              link: { href: "https://www.etsy.com/developers/your-apps", label: t("Etsy → Your apps") },
              copy: [{ label: t("Callback URL"), value: etsyRedirectUri(site) }],
            },
            { text: <Rich text={t("Copy the **Keystring** and the **Shared secret** into the form below and press **Save and check**.")} /> },
            { text: <Rich text={t("New Etsy apps have **personal access**: they can read the shops of the Etsy account that made the app. To let other people’s shops connect, ask Etsy for **commercial access** on the app’s page.")} /> },
          ]}
        />
        <KeyForm t={t} provider="etsy" idLabel="Keystring" secretLabel="Shared secret" saved={saved.etsy} />
      </Section>

    </div>
  );
}
