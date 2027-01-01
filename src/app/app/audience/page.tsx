import { getCompanyContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { getT } from "@/server/i18n";
import { listingAiProviders } from "@/server/listingAi";
import { listCampaigns, listMedia } from "@/server/studio/data";
import { listStudioAccounts } from "@/server/studio/accounts";
import { loadKit } from "@/server/studio/audienceKit";
import { signedDownloadUrls } from "@/server/studio/storage";
import { loadTelegram } from "@/server/telegram";
import { localDate } from "@/lib/dates";
import { packFor } from "@/lib/packs";
import { KIT_CHANNELS, type KitChannel } from "@/lib/studio/audience";
import { AudienceBuilder } from "@/components/audience/AudienceBuilder";
import { AutoRefresh } from "@/components/AutoRefresh";
import { PageHelp } from "@/components/ServiceInfo";
import { Notice } from "@/components/ui";
import { Placements } from "@/components/studio/Placements";

export const dynamic = "force-dynamic";
// The assistant reads the site and writes the ads from this page: up to a minute or so.
export const maxDuration = 120;

const PAGE = "/app/audience";

// "Who do you want to reach?": a kind of customers and a place → ready ads for the connected
// channels, made switched off. They are switched on here or on the channel's own page.
export default async function AudiencePage({ searchParams }: { searchParams: Promise<{ error?: string; switched?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getCompanyContext("studio");
  const db = getPool();
  const manage = ctx.access === "manage";
  const [saved, all, campaigns, media, ai, telegram] = await Promise.all([
    loadKit(db, ctx.company.id), listStudioAccounts(db, ctx.company.id), listCampaigns(db, ctx.company.id), listMedia(db, ctx.company.id), manage ? listingAiProviders(db, ctx.userId) : [], loadTelegram(db, ctx.company.id),
  ]);
  const made = campaigns.filter((c) => saved?.campaigns.includes(c.id));
  const files = media.slice(0, 24);
  const urls = manage && files.length ? await signedDownloadUrls(files.map((m) => m.storage_path)).catch(() => new Map<string, string>()) : new Map<string, string>();
  const accounts = all
    .filter((a) => a.status === "connected" && (KIT_CHANNELS as readonly string[]).includes(a.platform))
    .map((a) => ({ id: a.id, channel: a.platform as KitChannel, name: a.name, externalId: a.external_id, currency: typeof a.details.currency === "string" ? a.details.currency : null }));

  return (
    <div className="space-y-5">
      <AutoRefresh active={made.some((c) => c.status === "creating")} everyMs={8000} />
      <div className="space-y-1">
        <h1 className="text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{t("Who do you want to reach?")}</h1>
        <p className="text-sm text-gray-600">{t("Choose the customers and the city. The platform prepares the words, texts and settings for your channels. You check them and switch the ads on.")}</p>
      </div>
      <PageHelp id="audience" t={t} />
      {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
      {sp.switched === "on" && <Notice tone="green">{t("The campaign is on. The platform reviews new ads first (usually within a day); then it starts spending.")}</Notice>}
      {sp.switched === "off" && <Notice tone="blue">{t("The campaign is switched off. It no longer spends.")}</Notice>}

      {made.length > 0 && (
        <section className="space-y-3" data-testid="audience-made">
          <h2 className="text-lg font-bold tracking-tight">{t("Ads made here")}</h2>
          <Placements posts={[]} campaigns={made} manage={manage} tz={ctx.company.timezone} back={PAGE} company={ctx.company.id} />
        </section>
      )}

      {manage ? (
        <AudienceBuilder
          company={ctx.company.name}
          website={ctx.company.website ?? ""}
          goal={packFor(ctx.company.business_type).id === "local" ? "calls" : "traffic"}
          today={localDate(new Date(), ctx.company.timezone)}
          hasAi={ai.length > 0}
          accounts={accounts}
          files={files.map((m) => ({ id: m.id, name: m.file_name, kind: m.kind, url: urls.get(m.storage_path) ?? null }))}
          telegramText={telegram.settings.adText}
          made={saved ? made.filter((c) => new Date(c.created_at) > saved.updated_at).map((c) => c.platform) : []}
          saved={saved ? { form: saved.form, kit: saved.kit } : null}
        />
      ) : (
        <p className="text-sm text-gray-500">{t("View-only access")}</p>
      )}
    </div>
  );
}
