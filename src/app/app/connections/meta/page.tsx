import { getAppContext, getManageContext } from "@/server/appContext";
import { getUser } from "@/server/supabase/server";
import { loadConnections } from "@/server/companyStatus";
import { metaOAuthConfigured } from "@/server/config";
import { isPlatformAdmin, loadConfigWithKeys } from "@/server/platformKeys";
import { getPool } from "@/server/db";
import { listStudioAccounts } from "@/server/studio/accounts";
import { metaAccountStates, parseMissing, UUID } from "@/lib/studio/guides";
import { Badge, Card, LinkButton, Notice } from "@/components/ui";
import { AppLink } from "@/components/AppLink";
import { ServiceInfo } from "@/components/ServiceInfo";
import { getT } from "@/server/i18n";

export const dynamic = "force-dynamic";

const KIND = { facebook_page: "Facebook", instagram: "Instagram", meta_ads: "Meta Ads" } as const;

// The one place where a company connects Facebook and Instagram: one button, and both the reports and
// posting from the Media library work. The Media library only links here (?media= brings the person
// back to the file they were placing). The app's own Meta setup is on Platform setup, not here.
export default async function MetaConnectPage({ searchParams }: { searchParams: Promise<{ error?: string; connected?: string; missing?: string; refused?: string; media?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  // Someone invited only to the Media library connects here too.
  const { tabs } = await getAppContext();
  const ctx = await getManageContext(tabs.includes("connections") ? "connections" : "studio");
  const { supabase } = await getUser();
  const [cfg, { connections }, channels] = await Promise.all([loadConfigWithKeys(), loadConnections(supabase, ctx.company.id), listStudioAccounts(getPool(), ctx.company.id)]);
  const ready = metaOAuthConfigured(cfg);
  const admin = !ready && (await isPlatformAdmin(getPool(), ctx.userId));
  const media = sp.media && UUID.test(sp.media) ? sp.media : null;
  const missing = parseMissing(sp.missing);
  const accounts = metaAccountStates(connections, channels);
  const expired = accounts.some((a) => a.expired);
  const leadsOn = channels.some((c) => c.platform === "facebook_page" && c.status === "connected" && c.details.leads === true);
  const needsPosting = accounts.some((a) => a.provider !== "meta_ads" && !a.posting);
  const start = `/api/oauth/meta/start?${new URLSearchParams({ company: ctx.company.id, ...(media ? { media } : {}) })}`;
  const guide = tabs.includes("studio") ? `/app/studio/channels/meta${missing ? `?missing=${missing}` : ""}` : null;
  const back = media ? { href: `/app/studio/place?media=${media}`, label: t("← Back to the file") } : tabs.includes("connections") ? { href: "/app/connections", label: t("← Connectors") } : { href: "/app/studio/channels", label: t("← Connectors") };

  return (
    <div className="max-w-2xl space-y-5">
      <div>
        <a href={back.href} className="text-sm text-brand-700 hover:underline">{back.label}</a>
        <h1 className="mt-1 text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{t("Facebook and Instagram")}</h1>
      </div>
      {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
      {sp.connected && <Notice tone="green">{t("Done, everything is connected. The numbers appear on the dashboard in a few minutes.")}</Notice>}
      {missing === "page" && <Notice tone="amber">{t("Facebook did not share a Page. If you have one, press the button again and tick it in Facebook's window. If not, create it first.")}</Notice>}
      {missing === "instagram" && <Notice tone="amber">{t("Instagram was not connected: it is not linked to your Facebook Page yet. Link it, then press the button again.")}</Notice>}
      {sp.refused && <Notice tone="amber">{t("Reports work, but Facebook did not allow posting. Press the button again and leave every switch on.")}</Notice>}

      {accounts.length > 0 && (
        <Card title={t("Connected")}>
          <ul className="divide-y divide-gray-100" data-testid="meta-accounts">
            {accounts.map((a) => (
              <li key={`${a.provider}:${a.id}`} className="flex flex-wrap items-center gap-2 py-3 first:pt-0 last:pb-0">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium text-gray-900">{a.name}</span>
                  <span className="block text-xs text-gray-500">{KIND[a.provider]}</span>
                </span>
                {a.expired ? <Badge tone="red">{t("Sign-in expired")}</Badge> : (
                  <>
                    {a.reports && <Badge tone="green">{t("Reports")} ✓</Badge>}
                    {a.posting && <Badge tone="green">{a.provider === "meta_ads" ? t("Running ads") : t("Posting")} ✓</Badge>}
                  </>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card>
        {accounts.length === 0 && (
          <ul className="mb-5 space-y-2 text-[15px] text-gray-700">
            <li>✓ {t("Your ads, Page and Instagram numbers on the dashboard")}</li>
            <li>✓ {t("Photos and videos posted to both from here")}</li>
          </ul>
        )}
        {ready ? (
          <>
            <LinkButton href={start} variant={accounts.length && !expired && !needsPosting ? "secondary" : "primary"}>
              {accounts.length === 0 ? t("Connect with Facebook") : expired ? t("Sign in with Facebook again") : needsPosting ? t("Allow posting") : t("Add another Page or renew the sign-in")}
            </LinkButton>
            {accounts.length > 0 && !accounts.some((a) => a.provider === "meta_ads" && a.posting) && (
              <p className="mt-3">
                <LinkButton href={`${start}&ads=1`} variant="secondary">{t("Allow ads on Facebook and Instagram")}</LinkButton>
              </p>
            )}
            {accounts.some((a) => a.provider === "meta_ads" && a.posting) && (
              <div className="mt-4 border-t border-gray-100 pt-4">
                {leadsOn ? <p className="text-sm text-green-800">✓ {t("Requests from Facebook and Instagram forms come to your list.")}</p> : (
                  <>
                    <LinkButton href={`${start}&ads=1&leads=1`} variant="secondary">{t("Allow requests")}</LinkButton>
                    <p className="mt-2 text-sm text-gray-600">{t("People leave their phone in a form right in Facebook or Instagram, and the request comes to \"Requests and calls\".")}</p>
                  </>
                )}
              </div>
            )}
            <p className="mt-3 text-sm text-gray-600">{t("Facebook opens. Sign in and press Continue, leaving everything switched on.")}</p>
          </>
        ) : admin ? (
          <>
            <LinkButton href="/app/platform#meta">{t("Switch on Meta (once, about 15 minutes)")}</LinkButton>
            <p className="mt-3 text-sm text-gray-600">{t("Only you see this: after it, everyone connects with one button.")}</p>
          </>
        ) : (
          <p className="text-[15px] text-gray-700">{t("Coming soon. The Connect button will appear here.")}</p>
        )}
      </Card>

      {guide && (missing || accounts.length === 0) && (
        <p className="text-sm text-gray-600">
          <AppLink href={guide} className="font-medium text-brand-700 hover:underline">{missing === "instagram" ? t("How to link Instagram to the Page") : t("No Facebook Page yet? We show how to create one")}</AppLink>
        </p>
      )}
      <ServiceInfo id="facebook_instagram" t={t} />
    </div>
  );
}
