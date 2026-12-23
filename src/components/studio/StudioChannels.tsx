import { getCompanyContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { studioProviders } from "@/server/config";
import { loadConfigWithKeys } from "@/server/platformKeys";
import { listStudioAccounts } from "@/server/studio/accounts";
import { isPlatformAdmin } from "@/server/platformKeys";
import { PLATFORMS, type StudioPlatform } from "@/lib/studio/platforms";
import { ConfirmButton } from "@/components/ConfirmButton";
import { Badge, Button, Card, Notice } from "@/components/ui";
import { removeAccountAction, setAdsPageAction } from "@/app/app/studio/actions";
import { getT } from "@/server/i18n";
import { Rich } from "@/components/Rich";
import { tk } from "@/lib/i18n";
import { ServiceInfo } from "@/components/ServiceInfo";

const CONNECT: {
  provider: "meta" | "google" | "tiktok" | "tiktok_ads";
  title: string;
  brings: string;
  how: string;
  need: string;
  key: "meta" | "google" | "tiktok" | "tiktokAds";
  anchor: string;
  /** "I already have…" label for the Connect button. */
  have?: string;
  /** Step-by-step guide for creating the account from zero. */
  create?: { href: string; label: string };
}[] = [
  {
    provider: "meta", key: "meta", anchor: "meta", title: tk("Facebook and Instagram"),
    brings: tk("Post pictures and videos to your Facebook Page and Instagram. The same sign-in also fills the reports."),
    how: tk("Have a Facebook Page? Press Connect, sign in, tick the Page and Instagram and leave every switch on. Starting from zero? Press Create new: a step-by-step guide shows the account, business portfolio, Page and Instagram, with a button for each."),
    need: tk("Instagram must be a Business or Creator account linked to your Facebook Page (Instagram app → Settings → Account type)."),
    have: tk("I have a Page: Connect"),
    create: { href: "/app/studio/channels/meta", label: tk("Create new: step by step") },
  },
  {
    provider: "google", key: "google", anchor: "google", title: tk("YouTube and Google Ads"),
    brings: tk("Publish videos to your YouTube channel (and, when switched on, run Google Ads)."),
    how: tk("Have a channel? Press Connect and choose the Google account or the business channel. No channel yet? Press Create a new channel: YouTube opens, and the new channel connects by itself. If Google says the app is not verified, press Advanced → Continue."),
    need: tk("Until YouTube reviews this platform, videos published from here stay private; you can make them public in YouTube Studio."),
  },
  {
    provider: "tiktok", key: "tiktok", anchor: "tiktok", title: "TikTok",
    brings: tk("Post videos to your TikTok account."),
    how: tk("Have TikTok? Press Connect, sign in and press Authorize. Starting from zero? Press Create new: a guide shows the account, the switch to Business and the ad account."),
    need: tk("Until TikTok approves this platform, new posts are visible only to you (TikTok’s rule)."),
    have: tk("I have TikTok: Connect"),
    create: { href: "/app/studio/channels/tiktok", label: tk("Create new: step by step") },
  },
  {
    provider: "tiktok_ads", key: "tiktokAds", anchor: "tiktok-ads", title: tk("TikTok ads"),
    brings: tk("Create paid campaigns in your TikTok Ads Manager."),
    how: tk("Press Connect, sign in to TikTok for Business and tick your ad accounts."),
    need: tk("A TikTok Ads Manager account. To show ads as your TikTok profile, link it in Ads Manager → Assets → Identities."),
    create: { href: "/app/studio/channels/tiktok#ads", label: tk("No ad account yet: how to create") },
  },
];

// Which connected accounts belong to each Connect button, and its label once one is connected.
const PROVIDER_PLATFORMS: Record<string, StudioPlatform[]> = {
  meta: ["facebook_page", "instagram", "meta_ads"],
  google: ["youtube", "google_ads"],
  tiktok: ["tiktok"],
  tiktok_ads: ["tiktok_ads"],
};
/** Explanation and price shown on each card (src/lib/help/services.ts). */
const INFO = { meta: "facebook_instagram", google: "youtube", tiktok: "tiktok", tiktok_ads: "tiktok_ads" } as const;
const ANOTHER: Record<string, string> = {
  meta: tk("+ Add another Page or ad account"),
  google: tk("+ Add another channel"),
  tiktok: tk("+ Add another TikTok"),
  tiktok_ads: tk("+ Add another ad account"),
};

export interface ChannelNotices {
  channel_error?: string;
  channels?: string;
  channel_removed?: string;
  channel_saved?: string;
  missing?: string;
}

// Media library → Connectors: where to publish and advertise (Facebook/Instagram, YouTube, TikTok, TikTok ads).
// Each card: "I have one: Connect" or "Create new: step by step". One sign-in also feeds the ad
// numbers into Analytics (see linkStudioDataSources).
export async function StudioChannels({ sp }: { sp: ChannelNotices }) {
  const t = await getT();
  const ctx = await getCompanyContext("studio");
  const cfg = await loadConfigWithKeys();
  const ready = studioProviders(cfg);
  const accounts = await listStudioAccounts(getPool(), ctx.company.id);
  const pages = accounts.filter((a) => a.platform === "facebook_page");
  const manage = ctx.access === "manage";
  const admin = await isPlatformAdmin(getPool(), ctx.userId);
  const connectedOf = (provider: string) => accounts.filter((a) => PROVIDER_PLATFORMS[provider]?.includes(a.platform));
  const order: StudioPlatform[] = ["facebook_page", "instagram", "tiktok", "youtube", "meta_ads", "tiktok_ads", "google_ads"];

  return (
    <section id="channels" className="scroll-mt-20 space-y-4">
      {sp.channel_error && <Notice tone="red">{t(sp.channel_error)}</Notice>}
      {sp.channels && <Notice tone="green">{t("Connected: {n} account(s). You can publish and advertise with them now.", { n: sp.channels })}</Notice>}
      {sp.missing === "instagram" && (
        <Notice tone="amber">
          <Rich text={t("No Instagram business account is linked to your Page yet, so Instagram was not connected. [How to link it](/app/studio/channels/meta#instagram), then press Connect again.")} />
        </Notice>
      )}
      {sp.channel_removed && <Notice tone="blue">{t("The account was removed from Ad Studio.")}</Notice>}
      {sp.channel_saved && <Notice tone="green">{t("Saved.")}</Notice>}

      {manage && (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {CONNECT.map((c) => (
            <Card key={c.provider} title={t(c.title)}>
              <div className="space-y-3 text-sm">
                <p className="text-gray-700">{t(c.brings)}</p>
                <ServiceInfo id={INFO[c.provider]} t={t} />
                {ready[c.key] ? (
                  <>
                    <div className="flex flex-wrap gap-2">
                    <a href={`/api/studio/oauth/${c.provider}/start?company=${ctx.company.id}`} className="inline-flex items-center rounded-lg bg-brand-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-brand-700" data-testid={`connect-${c.provider}`}>
                      {connectedOf(c.provider).length
                        ? t(ANOTHER[c.provider] ?? "Connect")
                        : c.provider === "google" ? t("I have a channel: Connect") : c.have ? t(c.have) : t("Connect {name}", { name: t(c.title) })}
                    </a>
                    {c.create && (
                      <a href={c.create.href} className="inline-flex items-center rounded-lg bg-white px-3.5 py-2 text-sm font-medium text-brand-700 ring-1 ring-brand-300 hover:bg-brand-50" data-testid={`create-${c.provider}`}>
                        {t(c.create.label)}
                      </a>
                    )}
                    {c.provider === "google" && (
                      <a href="/app/studio/channels/youtube" className="inline-flex items-center rounded-lg bg-white px-3.5 py-2 text-sm font-medium text-red-700 ring-1 ring-red-200 hover:bg-red-50" data-testid="yt-create-new">
                        {t("Create a new channel")}
                      </a>
                    )}
                    </div>
                    {c.provider === "meta" && connectedOf("meta").length > 0 && !accounts.some((a) => a.platform === "meta_ads") && (
                      <a href={`/api/studio/oauth/meta/start?company=${ctx.company.id}&ads=1`} className="inline-block text-xs font-medium text-brand-700 underline" data-testid="meta-allow-ads">
                        {t("Also allow running Meta ads from here")}
                      </a>
                    )}
                    {connectedOf(c.provider).length > 0 && (
                      <p className="text-xs text-green-800" data-testid={`connected-${c.provider}`}>
                        <b>{t("Connected:")}</b> {connectedOf(c.provider).map((a) => a.name).join(", ")}.{" "}
                        {t("A business can connect several. Connecting the same one again only renews the sign-in.")}
                      </p>
                    )}
                    <p className="text-xs text-gray-600"><b>{t("How:")}</b> {t(c.how)}</p>
                    <p className="text-xs text-gray-500"><b>{t("Good to know:")}</b> {t(c.need)}</p>
                  </>
                ) : admin ? (
                  <div className="space-y-2" data-testid={`not-ready-${c.provider}`}>
                    <p className="text-xs text-amber-800">{t("Not switched on yet. As the platform owner you do this once (about 15 minutes), then everyone just presses Connect.")}</p>
                    <a href={`/app/platform#${c.anchor}`} className="inline-flex items-center rounded-lg bg-white px-3.5 py-2 text-sm font-medium text-brand-700 ring-1 ring-brand-300 hover:bg-brand-50">
                      {t("Set up {name} →", { name: t(c.title) })}
                    </a>
                    {c.create && (
                      <p className="text-xs text-gray-600">
                        <a href={c.create.href} className="font-medium text-brand-700 underline" data-testid={`create-${c.provider}`}>{t("Business accounts not created yet? Step-by-step guide")}</a>
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="space-y-2">
                    <p className="text-xs text-amber-800" data-testid={`not-ready-${c.provider}`}>{t("Coming soon: the platform team has not switched this on yet. You will see a Connect button here once it is ready.")}</p>
                    {c.create && (
                      <p className="text-xs text-gray-600">
                        <a href={c.create.href} className="font-medium text-brand-700 underline" data-testid={`create-${c.provider}`}>{t("Business accounts not created yet? Step-by-step guide")}</a>
                      </p>
                    )}
                  </div>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}

      <section className="space-y-3">
        <h3 className="text-base font-semibold">{t("Connected channels")}</h3>
        {accounts.length === 0 && <p className="text-sm text-gray-500">{t("No accounts yet.")}</p>}
        <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white shadow-sm">
          {[...accounts].sort((a, b) => order.indexOf(a.platform) - order.indexOf(b.platform)).map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm" data-testid="studio-account">
              <span className="w-56 font-medium text-gray-900">{PLATFORMS[a.platform].label}</span>
              <span className="min-w-0 flex-1 truncate text-gray-700">{a.name}</span>
              {a.status === "expired" ? <Badge tone="red" title={a.last_error ? t(a.last_error) : undefined}>{t("Sign-in expired")}</Badge> : <Badge tone="green">{t("Connected")}</Badge>}
              {a.platform === "youtube" && (
                <a href={`/app/studio/channels/youtube/manage?ch=${a.id}`} className="text-xs font-medium text-brand-700 hover:underline" data-testid="yt-manage">
                  {t("Manage channel")}
                </a>
              )}
              {(a.platform === "meta_ads" || a.platform === "google_ads") && (
                <span className="text-xs text-gray-500" title={t("Spend, impressions, clicks and results load into Analytics every night.")}>{t("Numbers → Analytics")}</span>
              )}
              {manage && a.status === "connected" && (
                <a href={`/app/studio/channels/defaults?account=${a.id}`} className="text-xs font-medium text-brand-700 hover:underline" data-testid="defaults-link">
                  ⚙ {t("Default settings")}
                </a>
              )}
              {manage && a.platform === "meta_ads" && pages.length > 0 && (
                <form action={setAdsPageAction} className="flex items-center gap-2 text-xs">
                  <input type="hidden" name="account" value={a.id} />
                  <span className="text-gray-500">{t("Ads show as")}</span>
                  <select name="page" defaultValue={pages.find((p) => p.external_id === a.details.page_id)?.id} className="rounded-lg border border-gray-300 px-3 py-2 text-xs">
                    {pages.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                  <Button variant="secondary">{t("Save")}</Button>
                </form>
              )}
              {manage && (
                <ConfirmButton
                  action={removeAccountAction}
                  fields={{ account: a.id }}
                  label={t("Remove")}
                  title={t("Remove {name}?", { name: a.name })}
                  lines={[t("Ad Studio forgets this account and its sign-in."), t("Posts and campaigns already on the platform stay there.")]}
                  confirmLabel={t("Remove")}
                  pendingLabel={t("Removing…")}
                  triggerClassName="text-xs text-red-700 hover:underline"
                />
              )}
            </li>
          ))}
        </ul>
        <p className="text-xs text-gray-500">
          {t("Sign-ins are stored encrypted and never shown. To reconnect an expired account, press its Connect button again.")}
          {!ready.googleAds && ready.google && ` ${t("Google Ads is not switched on yet: the platform owner switches it on in Platform setup → Google Ads.")}`}
        </p>
      </section>
    </section>
  );
}
