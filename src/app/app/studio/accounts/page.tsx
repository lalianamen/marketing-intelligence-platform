import { getCompanyContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { loadConfig, studioProviders } from "@/server/config";
import { listStudioAccounts } from "@/server/studio/accounts";
import { PLATFORMS, type StudioPlatform } from "@/lib/studio/platforms";
import { StudioTabs } from "@/components/studio/StudioTabs";
import { ConfirmButton } from "@/components/ConfirmButton";
import { Badge, Button, Card, Notice } from "@/components/ui";
import { removeAccountAction, setAdsPageAction } from "../actions";

export const dynamic = "force-dynamic";

const CONNECT: { provider: "meta" | "google" | "tiktok" | "tiktok_ads"; title: string; brings: string; key: "meta" | "google" | "tiktok" | "tiktokAds" }[] = [
  { provider: "meta", key: "meta", title: "Facebook and Instagram", brings: "Your Facebook Pages, the Instagram business accounts linked to them, and your Meta ad accounts." },
  { provider: "google", key: "google", title: "YouTube and Google Ads", brings: "Your YouTube channel (to publish videos) and, when switched on for this server, your Google Ads accounts." },
  { provider: "tiktok", key: "tiktok", title: "TikTok", brings: "Your TikTok account, to publish videos and photo posts." },
  { provider: "tiktok_ads", key: "tiktokAds", title: "TikTok ads", brings: "Your TikTok ad accounts (TikTok Ads Manager)." },
];

// Ad Studio → Accounts: connect each platform with its own sign-in button; remove any account.
export default async function StudioAccountsPage({ searchParams }: { searchParams: Promise<{ error?: string; connected?: string; removed?: string; saved?: string }> }) {
  const sp = await searchParams;
  const ctx = await getCompanyContext();
  const cfg = loadConfig();
  const ready = studioProviders(cfg);
  const accounts = await listStudioAccounts(getPool(), ctx.company.id);
  const pages = accounts.filter((a) => a.platform === "facebook_page");
  const manage = ctx.access === "manage";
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
                <p className="text-gray-600">{c.brings}</p>
                {ready[c.key] ? (
                  <a href={`/api/studio/oauth/${c.provider}/start?company=${ctx.company.id}`} className="inline-flex items-center rounded-lg bg-brand-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-brand-700" data-testid={`connect-${c.provider}`}>
                    Connect {c.title}
                  </a>
                ) : (
                  <p className="text-xs text-amber-800" data-testid={`not-ready-${c.provider}`}>Not set up on the server yet (the administrator adds the app keys once).</p>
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
