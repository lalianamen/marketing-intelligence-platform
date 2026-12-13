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

export const dynamic = "force-dynamic";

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

function KeyForm({ provider, idLabel, secretLabel, saved }: { provider: PlatformKeyProvider; idLabel: string; secretLabel: string; saved?: PlatformKeyStatus }) {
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
            placeholder={saved ? "Saved. Leave empty to keep it" : ""}
            className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
          />
        </label>
        <SubmitButton pendingText="Checking…">Save and check</SubmitButton>
      </form>
      {saved && (
        <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-gray-600">
          <span>
            Saved {new Date(saved.updatedAt).toLocaleString("en-US")}
            {saved.checkResult && ` · last check: ${saved.checkResult.replace(/^(ok|fail): /, "")}`}
          </span>
          <form action={checkPlatformKeyAction}>
            <input type="hidden" name="provider" value={provider} />
            <Button variant="secondary">Check again</Button>
          </form>
          <ConfirmButton
            action={removePlatformKeyAction}
            fields={{ provider }}
            label="Remove keys"
            title="Remove these app keys?"
            lines={["Nobody can connect this platform until new keys are saved.", "Accounts already connected stop working when their sign-in needs renewing."]}
            confirmLabel="Remove"
            pendingLabel="Removing…"
            triggerClassName="text-xs text-red-700 hover:underline"
          />
        </div>
      )}
      <p className="mt-2 text-xs text-gray-500">The secret is stored encrypted and is never shown again. Keys are checked with the platform before they are saved.</p>
    </div>
  );
}

function Section({ id, title, ready, minutes, children, intro }: { id: string; title: string; ready: boolean; minutes: string; intro: ReactNode; children: ReactNode }) {
  return (
    <Card
      className="scroll-mt-6"
      title={
        <span id={id} className="flex items-center gap-2">
          {title} {ready ? <Badge tone="green">Ready</Badge> : <Badge tone="amber">Not set up</Badge>}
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
  const fromEnv = (p: PlatformKeyProvider, ready: boolean) => ready && !saved[p] ? <p className="mb-3 text-xs text-gray-500">Keys currently come from the server settings. Saving keys here replaces them.</p> : null;

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Platform setup</h1>
        <p className="mt-1 text-sm text-gray-600">
          A one-time job for the platform owner. Each social network needs an “app” that belongs to this platform. Once its keys are saved here,
          every user only presses <b>Connect</b> in Ad Studio → Accounts and signs in to their own account. Nothing else is needed from them.
        </p>
      </div>
      {sp.ok && <Notice tone="green">{sp.ok}</Notice>}
      {sp.error && <Notice tone="red">{sp.error}</Notice>}

      <div className="grid gap-2 sm:grid-cols-4" data-testid="setup-overview">
        {[
          { id: "meta", label: "Facebook & Instagram", ready: metaReady },
          { id: "google", label: "YouTube", ready: googleReady },
          { id: "tiktok", label: "TikTok", ready: tiktokReady },
          { id: "tiktok-ads", label: "TikTok ads", ready: tiktokAdsReady },
        ].map((x) => (
          <a key={x.id} href={`#${x.id}`} className="flex items-center justify-between rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm hover:bg-gray-50">
            <span>{x.label}</span>
            <span className={x.ready ? "text-green-700" : "text-amber-700"}>{x.ready ? "✓" : "○"}</span>
          </a>
        ))}
      </div>

      <Section
        id="meta"
        title="Facebook and Instagram (Meta)"
        ready={metaReady}
        minutes="about 15 minutes"
        intro="Lets users post to their Facebook Pages and Instagram business accounts and run Meta ads. You need a Facebook account that manages your business portfolio."
      >
        {fromEnv("meta", metaReady)}
        <Steps
          steps={[
            { text: <>Open Meta for Developers and press <b>Create app</b>. Name it, for example, after this platform.</>, link: { href: "https://developers.facebook.com/apps/creation/", label: "Create a Meta app" } },
            { text: <>When asked what the app should do, choose <b>Other</b>, press Next, then choose the app type <b>Business</b>. (This type can post to Pages, Instagram and run ads with one sign-in.)</> },
            { text: <>Pick your <b>business portfolio</b> (the one that owns your Page and ad account) and finish with <b>Create app</b>.</> },
            {
              text: <>In the app’s left menu: <b>Add product</b> → <b>Facebook Login for Business</b> → <b>Settings</b>. Paste both addresses into <b>Valid OAuth Redirect URIs</b> and press Save changes.</>,
              copy: [
                { label: "Ad Studio return address", value: `${site}/api/studio/oauth/meta/callback` },
                { label: "Data Connections return address (Meta Ads numbers)", value: `${site}/api/oauth/meta/callback` },
              ],
            },
            { text: <>Again <b>Add product</b> → <b>Marketing API</b> → Set up.</> },
            {
              text: <>Open <b>App settings → Basic</b>. Fill in the fields below and press Save changes.</>,
              copy: [
                { label: "App domains", value: domain },
                { label: "Privacy Policy URL", value: `${site}/privacy` },
                { label: "Terms of Service URL", value: `${site}/terms` },
              ],
            },
            { text: <>On the same page copy <b>App ID</b> and <b>App Secret</b> (press Show) into the form below and press <b>Save and check</b>.</> },
            {
              text: (
                <>
                  Done. While the app is in <b>Development</b> mode only people with a role in the app (you) can connect, which is enough for your own Pages.
                  To let other businesses connect, switch the app to <b>Live</b> after Meta’s Business Verification and App Review of the permissions
                  pages_manage_posts, instagram_content_publish, ads_management and business_management.
                </>
              ),
              link: { href: "https://developers.facebook.com/docs/resp-plat-initiatives/individual-processes/app-review", label: "About App Review" },
            },
          ]}
        />
        <KeyForm provider="meta" idLabel="App ID" secretLabel="App Secret" saved={saved.meta} />
      </Section>

      <Section
        id="google"
        title="YouTube (Google)"
        ready={googleReady}
        minutes="about 5 minutes"
        intro="Uses the same Google sign-in client as Data Connections. Three settings in Google Cloud switch on YouTube uploads."
      >
        <Steps
          steps={[
            { text: <>Switch on <b>YouTube Data API v3</b>: open the link and press <b>Enable</b>.</>, link: { href: "https://console.cloud.google.com/apis/library/youtube.googleapis.com", label: "YouTube Data API v3" } },
            {
              text: <>Open <b>Clients</b>, click your web client and add this address under <b>Authorized redirect URIs</b>. Press Save.</>,
              link: { href: "https://console.cloud.google.com/auth/clients", label: "Google Auth Platform → Clients" },
              copy: [{ label: "Return address", value: `${site}/api/studio/oauth/google/callback` }],
            },
            {
              text: <>Open <b>Data Access</b> → <b>Add or remove scopes</b>, paste both scopes into “Manually add scopes”, press Add to table, Update, then Save.</>,
              link: { href: "https://console.cloud.google.com/auth/scopes", label: "Google Auth Platform → Data Access" },
              copy: [
                { label: "Scope 1", value: "https://www.googleapis.com/auth/youtube.upload" },
                { label: "Scope 2", value: "https://www.googleapis.com/auth/youtube.readonly" },
              ],
            },
            {
              text: <>Open <b>Audience</b>. If the app is in <b>Testing</b>, add the Google accounts that will connect under Test users, or press <b>Publish app</b>. Until Google verifies the app, people see “Google hasn’t verified this app”: press <b>Advanced → Continue</b>.</>,
              link: { href: "https://console.cloud.google.com/auth/audience", label: "Google Auth Platform → Audience" },
            },
          ]}
        />
        <div className="mt-4 flex items-center gap-3 rounded-lg border border-gray-200 bg-gray-50 p-4 text-sm">
          {googleReady ? (
            <>
              <span className="flex-1 text-gray-700">The Google sign-in client is in the server settings.</span>
              <form action={checkGoogleAction}>
                <SubmitButton pendingText="Checking…">Check</SubmitButton>
              </form>
            </>
          ) : (
            <span className="text-amber-800">The Google sign-in client (GOOGLE_OAUTH_CLIENT_ID / SECRET) is not in the server settings yet.</span>
          )}
        </div>
      </Section>

      <Section
        id="tiktok"
        title="TikTok"
        ready={tiktokReady}
        minutes="about 15 minutes + TikTok review"
        intro="Lets users post videos to their TikTok accounts. Until TikTok reviews the app, posts are visible only to their author (TikTok’s rule)."
      >
        {fromEnv("tiktok", tiktokReady)}
        <Steps
          steps={[
            { text: <>Sign in to TikTok for Developers, open <b>Manage apps</b> and press <b>Connect an app</b> (or Create app).</>, link: { href: "https://developers.tiktok.com/apps/", label: "TikTok for Developers → Manage apps" } },
            {
              text: <>Fill in the app details: icon, name, category, a short description, and these addresses. Platform: <b>Web</b>.</>,
              copy: [
                { label: "Website URL", value: site },
                { label: "Terms of Service URL", value: `${site}/terms` },
                { label: "Privacy Policy URL", value: `${site}/privacy` },
              ],
            },
            { text: <>Under <b>Products</b> add <b>Login Kit</b> and <b>Content Posting API</b>. In Content Posting API switch on <b>Direct Post</b>.</> },
            { text: <>In Login Kit → <b>Redirect URI</b> (Web) paste this address.</>, copy: [{ label: "Redirect URI", value: `${site}/api/studio/oauth/tiktok/callback` }] },
            { text: <>Under <b>Scopes</b> make sure <b>user.info.basic</b> and <b>video.publish</b> are added.</> },
            { text: <>Copy <b>Client key</b> and <b>Client secret</b> into the form below and press <b>Save and check</b>.</> },
            {
              text: (
                <>
                  Press <b>Submit for review</b>. TikTok usually answers within days. Until then you can test in the <b>Sandbox</b> tab: add your TikTok account as a target user
                  and use the Sandbox’s own Client key and secret.
                </>
              ),
            },
          ]}
        />
        <KeyForm provider="tiktok" idLabel="Client key" secretLabel="Client secret" saved={saved.tiktok} />
      </Section>

      <Section
        id="tiktok-ads"
        title="TikTok ads"
        ready={tiktokAdsReady}
        minutes="about 10 minutes + 1–2 days approval"
        intro="Lets users create paid TikTok campaigns in their TikTok Ads Manager accounts. It is a separate app in TikTok API for Business."
      >
        {fromEnv("tiktok_ads", tiktokAdsReady)}
        <Steps
          steps={[
            { text: <>Open TikTok API for Business, sign in with your TikTok for Business account and press <b>Become a developer</b> (TikTok approves it in 1–2 days).</>, link: { href: "https://business-api.tiktok.com/portal/apps", label: "TikTok API for Business → My Apps" } },
            {
              text: <>Press <b>Create an app</b>. Paste this address as the <b>Advertiser redirect URL</b>. Under scopes tick everything for Ad Account, Ads Management, Creative and Reporting.</>,
              copy: [{ label: "Advertiser redirect URL", value: `${site}/api/studio/oauth/tiktok_ads/callback` }],
            },
            { text: <>After TikTok approves the app, copy its <b>App ID</b> and <b>Secret</b> into the form below and press <b>Save and check</b>.</> },
          ]}
        />
        <KeyForm provider="tiktok_ads" idLabel="App ID" secretLabel="Secret" saved={saved.tiktok_ads} />
      </Section>

      <p className="text-xs text-gray-500">
        Google Ads campaigns need a Google Ads account and Google’s API approval (developer token); they are switched on in the server settings when ready.
      </p>
    </div>
  );
}
