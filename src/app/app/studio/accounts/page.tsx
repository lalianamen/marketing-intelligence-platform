import { getCompanyContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { studioProviders } from "@/server/config";
import { loadConfigWithKeys } from "@/server/platformKeys";
import { listStudioAccounts } from "@/server/studio/accounts";
import { isPlatformAdmin } from "@/server/platformKeys";
import { PLATFORMS, type StudioPlatform } from "@/lib/studio/platforms";
import { StudioTabs } from "@/components/studio/StudioTabs";
import { ConfirmButton } from "@/components/ConfirmButton";
import { Badge, Button, Card, Notice } from "@/components/ui";
import { removeAccountAction, setAdsPageAction } from "../actions";

export const dynamic = "force-dynamic";

const CONNECT: { provider: "meta" | "google" | "tiktok" | "tiktok_ads"; title: string; brings: string; how: string; need: string; key: "meta" | "google" | "tiktok" | "tiktokAds"; anchor: string }[] = [
  {
    provider: "meta", key: "meta", anchor: "meta", title: "Facebook and Instagram",
    brings: "Post to your Facebook Pages and Instagram, and run Meta ads.",
    how: "Press Connect, sign in to Facebook and tick the Pages, Instagram accounts and ad accounts to use. That is all.",
    need: "Instagram must be a Business or Creator account linked to your Facebook Page (Instagram app → Settings → Account type).",
  },
  {
    provider: "google", key: "google", anchor: "google", title: "YouTube and Google Ads",
    brings: "Publish videos to your YouTube channel (and, when switched on, run Google Ads).",
    how: "Press Connect, choose your Google account and allow access. If Google says the app is not verified, press Advanced → Continue.",
    need: "A YouTube channel on that Google account.",
  },
  {
    provider: "tiktok", key: "tiktok", anchor: "tiktok", title: "TikTok",
    brings: "Post videos to your TikTok account.",
    how: "Press Connect, sign in to TikTok and press Authorize.",
    need: "Until TikTok approves this platform, new posts are visible only to you (TikTok’s rule).",
  },
  {
    provider: "tiktok_ads", key: "tiktokAds", anchor: "tiktok-ads", title: "TikTok ads",
    brings: "Create paid campaigns in your TikTok Ads Manager.",
    how: "Press Connect, sign in to TikTok for Business and tick your ad accounts.",
    need: "A TikTok Ads Manager account. To show ads as your TikTok profile, link it in Ads Manager → Assets → Identities.",
  },
];

// Ad Studio → Accounts: connect each platform with its own sign-in button; remove any account.
export default async function StudioAccountsPage({ searchParams }: { searchParams: Promise<{ error?: string; connected?: string; removed?: string; saved?: string }> }) {
  const sp = await searchParams;
  const ctx = await getCompanyContext();
  const cfg = await loadConfigWithKeys();
  const ready = studioProviders(cfg);
  const accounts = await listStudioAccounts(getPool(), ctx.company.id);
  const pages = accounts.filter((a) => a.platform === "facebook_page");
  const manage = ctx.access === "manage";
  const admin = await isPlatformAdmin(getPool(), ctx.userId);
  const order: StudioPlatform[] = ["facebook_page", "instagram", "tiktok", "youtube", "meta_ads", "tiktok_ads", "google_ads"];

  return (
    <div className="space-y-5">
      <StudioTabs current="/app/studio/accounts" companyName={ctx.company.name} />
      {sp.error && <Notice tone="red">{sp.error}</Notice>}
      {sp.connected && <Notice tone="green">Connected: {sp.connected} account(s). You can publish and advertise with them now.</Notice>}
      {sp.removed && <Notice tone="blue">The account was removed from Ad Studio.</Notice>}
      {sp.saved && <Notice tone="green">Saved.</Notice>}

      {manage && (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {CONNECT.map((c) => (
            <Card key={c.provider} title={c.title}>
              <div className="space-y-3 text-sm">
                <p className="text-gray-700">{c.brings}</p>
                {ready[c.key] ? (
                  <>
                    <a href={`/api/studio/oauth/${c.provider}/start?company=${ctx.company.id}`} className="inline-flex items-center rounded-lg bg-brand-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-brand-700" data-testid={`connect-${c.provider}`}>
                      Connect {c.title}
                    </a>
                    <p className="text-xs text-gray-600"><b>How:</b> {c.how}</p>
                    <p className="text-xs text-gray-500"><b>Good to know:</b> {c.need}</p>
                  </>
                ) : admin ? (
                  <div className="space-y-2" data-testid={`not-ready-${c.provider}`}>
                    <p className="text-xs text-amber-800">Not switched on yet. As the platform owner you do this once (about 15 minutes), then everyone just presses Connect.</p>
                    <a href={`/app/platform#${c.anchor}`} className="inline-flex items-center rounded-lg bg-white px-3.5 py-2 text-sm font-medium text-brand-700 ring-1 ring-brand-300 hover:bg-brand-50">
                      Set up {c.title} →
                    </a>
                  </div>
                ) : (
                  <p className="text-xs text-amber-800" data-testid={`not-ready-${c.provider}`}>Coming soon: the platform team has not switched this on yet. You will see a Connect button here once it is ready.</p>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}

      <section className="space-y-3">
        <h2 className="text-base font-semibold">Connected accounts</h2>
        {accounts.length === 0 && <p className="text-sm text-gray-500">No accounts yet.</p>}
        <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white shadow-sm">
          {[...accounts].sort((a, b) => order.indexOf(a.platform) - order.indexOf(b.platform)).map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm" data-testid="studio-account">
              <span className="w-56 font-medium text-gray-900">{PLATFORMS[a.platform].label}</span>
              <span className="min-w-0 flex-1 truncate text-gray-700">{a.name}</span>
              {a.status === "expired" ? <Badge tone="red" title={a.last_error ?? undefined}>Sign-in expired</Badge> : <Badge tone="green">Connected</Badge>}
              {manage && a.platform === "meta_ads" && pages.length > 0 && (
                <form action={setAdsPageAction} className="flex items-center gap-2 text-xs">
                  <input type="hidden" name="account" value={a.id} />
                  <span className="text-gray-500">Ads show as</span>
                  <select name="page" defaultValue={pages.find((p) => p.external_id === a.details.page_id)?.id} className="rounded-lg border border-gray-300 px-2 py-1 text-xs">
                    {pages.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                  <Button variant="secondary">Save</Button>
                </form>
              )}
              {manage && (
                <ConfirmButton
                  action={removeAccountAction}
                  fields={{ account: a.id }}
                  label="Remove"
                  title={`Remove ${a.name}?`}
                  lines={["Ad Studio forgets this account and its sign-in.", "Posts and campaigns already on the platform stay there."]}
                  confirmLabel="Remove"
                  pendingLabel="Removing…"
                  triggerClassName="text-xs text-red-700 hover:underline"
                />
              )}
            </li>
          ))}
        </ul>
        <p className="text-xs text-gray-500">
          Sign-ins are stored encrypted and never shown. To reconnect an expired account, press its Connect button again.
          {!ready.googleAds && ready.google && " Google Ads is not switched on for this server yet (it needs Google's API approval and an ad account)."}
        </p>
      </section>
    </div>
  );
}
