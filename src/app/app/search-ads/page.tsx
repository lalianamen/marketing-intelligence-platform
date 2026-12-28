import { getCompanyContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { studioProviders } from "@/server/config";
import { isPlatformAdmin, loadConfigWithKeys } from "@/server/platformKeys";
import { getT } from "@/server/i18n";
import { listingAiProviders } from "@/server/listingAi";
import { listCampaigns } from "@/server/studio/data";
import { listStudioAccounts } from "@/server/studio/accounts";
import { localDate } from "@/lib/dates";
import { packFor } from "@/lib/packs";
import { adDefaultsFrom } from "@/lib/studio/placeForm";
import { AutoRefresh } from "@/components/AutoRefresh";
import { PageHelp } from "@/components/ServiceInfo";
import { Rich } from "@/components/Rich";
import { Card, Notice } from "@/components/ui";
import { Placements } from "@/components/studio/Placements";
import { SearchAdBuilder } from "@/components/studio/SearchAdBuilder";

export const dynamic = "force-dynamic";
// The assistant reads the page and writes the draft from this page: up to a minute or so.
export const maxDuration = 120;

// Google Search ads: site, place and budget → the assistant suggests words, stop words and texts →
// the person checks them → the ad is built on Google switched off → one button switches it on.
export default async function SearchAdsPage({ searchParams }: { searchParams: Promise<{ error?: string; created?: string; switched?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getCompanyContext("studio");
  const db = getPool();
  const cfg = await loadConfigWithKeys();
  const manage = ctx.access === "manage";
  const [all, campaigns, ai] = await Promise.all([listStudioAccounts(db, ctx.company.id), listCampaigns(db, ctx.company.id), manage ? listingAiProviders(db, ctx.userId) : []]);
  const accounts = all.filter((a) => a.platform === "google_ads");
  const usable = accounts.filter((a) => a.status === "connected");
  const mine = campaigns.filter((c) => c.search);
  const pack = packFor(ctx.company.business_type);
  const saved = usable[0]?.defaults?.ad ? adDefaultsFrom(usable[0].defaults.ad).targeting : null;
  const admin = manage && (await isPlatformAdmin(db, ctx.userId));

  return (
    <div className="space-y-5">
      <AutoRefresh active={mine.some((c) => c.status === "creating")} everyMs={8000} />
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold">{t("Google Search ads")}</h1>
        <p className="text-sm text-gray-600">{t("Your ad appears when a person types what you do into Google. No pictures or videos needed: only words, texts and a budget.")}</p>
        <p className="text-sm text-gray-600" data-testid="to-video-ads"><Rich text={t("Have a video or a picture? That is another kind of ad: people who are not looking for you yet see it on YouTube. It starts from the file: [Media library](/app/studio) → Place → “Google Ads”.")} /></p>
      </div>
      <PageHelp id="search_ads" t={t} />
      {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
      {sp.created && <Notice tone="green">{t("The ad is being built on Google, switched off. When it shows “Ready, switched off”, check it and press Switch on.")}</Notice>}
      {sp.switched === "on" && <Notice tone="green">{t("The ad is on. Google checks new ads first (usually within a day); then it starts spending.")}</Notice>}
      {sp.switched === "off" && <Notice tone="blue">{t("The ad is switched off. It no longer spends.")}</Notice>}

      {mine.length > 0 && (
        <section className="space-y-3" data-testid="search-ads-list">
          <h2 className="text-lg font-bold tracking-tight">{t("Your search ads")}</h2>
          <Placements posts={[]} campaigns={mine} manage={manage} tz={ctx.company.timezone} back="/app/search-ads" company={ctx.company.id} />
        </section>
      )}

      {!manage ? (
        <p className="text-sm text-gray-500">{t("View-only access")}</p>
      ) : usable.length === 0 ? (
        <Card title={t("First connect Google Ads")}>
          <div className="space-y-3 text-sm text-gray-700" data-testid="search-ads-connect">
            {!studioProviders(cfg).googleAds ? (
              <p>{admin ? <Rich text={t("Google Ads is not switched on for the platform yet: [switch it on once](/app/platform#google-ads).")} /> : t("Google Ads is not switched on yet. The platform team will do it.")}</p>
            ) : (
              <>
                <p>{accounts.length > 0 ? t("The Google Ads sign-in expired. Connect it again and come back here.") : t("Sign in with the Google account that has your Google Ads, then open this page again. Nothing is spent until you switch an ad on.")}</p>
                <a href={`/api/studio/oauth/google_ads/start?company=${ctx.company.id}`} className="inline-flex min-h-10 items-center rounded-xl bg-brand-600 px-4 py-2 font-semibold text-white hover:bg-brand-700">
                  {t("Connect Google Ads")}
                </a>
              </>
            )}
          </div>
        </Card>
      ) : (
        <SearchAdBuilder
          key={mine.length}
          accounts={usable.map((a) => ({ id: a.id, name: a.name, externalId: a.external_id, currency: typeof a.details.currency === "string" ? a.details.currency : null }))}
          company={ctx.company.name}
          website={ctx.company.website ?? ""}
          ai={ai}
          today={localDate(new Date(), ctx.company.timezone)}
          start={{
            goal: pack.id === "local" ? "calls" : "traffic",
            trade: pack.id === "local" ? "home" : "all",
            area: saved?.area ?? (pack.id === "local" ? "la_radius" : "california"),
            places: saved?.places.map((p) => p.q).join("\n") ?? "",
            radius: String(saved?.radiusMiles ?? 15),
          }}
        />
      )}
    </div>
  );
}
