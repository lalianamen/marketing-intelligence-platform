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
import { checkGoogleAction, checkPlatformKeyAction, removePlatformKeyAction, savePlatformKeyAction } from "./actions";
import { getT } from "@/server/i18n";
import { Rich } from "@/components/Rich";
import type { TFunction } from "@/lib/i18n";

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
  const googleReady = Boolean(cfg.google.clientId && cfg.google.clientSecret);
  const fromEnv = (p: PlatformKeyProvider, ready: boolean) => ready && !saved[p] ? <p className="mb-3 text-xs text-gray-500">{t("Keys currently come from the server settings. Saving keys here replaces them.")}</p> : null;

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">{t("Platform setup")}</h1>
        <p className="mt-1 text-sm text-gray-600">
          <Rich text={t("A one-time job for the platform owner. Each social network needs an “app” that belongs to this platform. Once its keys are saved here, every user only presses **Connect** in Ad Studio → Accounts and signs in to their own account. Nothing else is needed from them.")} />
        </p>
      </div>
      {sp.ok && <Notice tone="green">{t(sp.ok)}</Notice>}
      {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}

      <div className="grid gap-2 sm:grid-cols-4" data-testid="setup-overview">
        {[
          { id: "meta", label: "Facebook & Instagram", ready: metaReady },
          { id: "google", label: "YouTube", ready: googleReady },
          { id: "tiktok", label: "TikTok", ready: tiktokReady },
          { id: "tiktok-ads", label: t("TikTok ads"), ready: tiktokAdsReady },
        ].map((x) => (
          <a key={x.id} href={`#${x.id}`} className="flex items-center justify-between rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm hover:bg-gray-50">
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
        intro={t("Lets users post to their Facebook Pages and Instagram business accounts and run Meta ads. You need a Facebook account that manages your business portfolio.")}
      >
        {fromEnv("meta", metaReady)}
        <Steps
          steps={[
            { text: <Rich text={t("Open Meta for Developers and press **Create app**. Name it, for example, after this platform.")} />, link: { href: "https://developers.facebook.com/apps/creation/", label: t("Create a Meta app") } },
            { text: <Rich text={t("When asked what the app should do, choose **Other**, press Next, then choose the app type **Business**. (This type can post to Pages, Instagram and run ads with one sign-in.)")} /> },
            { text: <Rich text={t("Pick your **business portfolio** (the one that owns your Page and ad account) and finish with **Create app**.")} /> },
            {
              text: <Rich text={t("In the app’s left menu: **Add product** → **Facebook Login for Business** → **Settings**. Paste both addresses into **Valid OAuth Redirect URIs** and press Save changes.")} />,
              copy: [
                { label: t("Ad Studio return address"), value: `${site}/api/studio/oauth/meta/callback` },
                { label: t("Data Connections return address (Meta Ads numbers)"), value: `${site}/api/oauth/meta/callback` },
              ],
            },
            { text: <Rich text={t("Again **Add product** → **Marketing API** → Set up.")} /> },
            {
              text: <Rich text={t("Open **App settings → Basic**. Fill in the fields below and press Save changes.")} />,
              copy: [
                { label: t("App domains"), value: domain },
                { label: t("Privacy Policy URL"), value: `${site}/privacy` },
                { label: t("Terms of Service URL"), value: `${site}/terms` },
              ],
            },
            { text: <Rich text={t("On the same page copy **App ID** and **App Secret** (press Show) into the form below and press **Save and check**.")} /> },
            {
              text: <Rich text={t("Done. While the app is in **Development** mode only people with a role in the app (you) can connect, which is enough for your own Pages. To let other businesses connect, switch the app to **Live** after Meta’s Business Verification and App Review of the permissions pages_manage_posts, instagram_content_publish, ads_management and business_management.")} />,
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
        id="dataforseo"
        title={t("Google positions by city (DataForSEO)")}
        ready={Boolean(saved.dataforseo)}
        minutes={t("about 5 minutes")}
        intro={t("Lets the dashboard map show where each site stands in Google for chosen searches in chosen cities or ZIP codes. Checks run weekly in the background; one check costs about $0.0018 (first 30 results).")}
      >
        <Steps
          steps={[
            { text: <Rich text={t("Create a DataForSEO account and confirm the email.")} />, link: { href: "https://app.dataforseo.com/register", label: t("DataForSEO → Sign up") } },
            { text: <Rich text={t("Add money to the balance (the minimum payment is **$50**; it lasts a long time at weekly checks).")} />, link: { href: "https://app.dataforseo.com/payment", label: t("DataForSEO → Payment") } },
            { text: <Rich text={t("Open **API Access**: copy the **API login** (your email) and the **API password** (not your site password) into the form below and press **Save and check**.")} />, link: { href: "https://app.dataforseo.com/api-access", label: t("DataForSEO → API Access") } },
          ]}
        />
        <KeyForm t={t} provider="dataforseo" idLabel={t("API login")} secretLabel={t("API password")} saved={saved.dataforseo} />
      </Section>

      <p className="text-xs text-gray-500">
        {t("Google Ads campaigns need a Google Ads account and Google’s API approval (developer token); they are switched on in the server settings when ready.")}
      </p>
    </div>
  );
}
