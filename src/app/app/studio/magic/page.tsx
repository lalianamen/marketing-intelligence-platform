import { redirect } from "next/navigation";
import { AIMS, type AimId } from "@/lib/studio/magic";
import { getCompanyContext } from "@/server/appContext";
import { studioProviders, studioStorageConfigured } from "@/server/config";
import { getPool } from "@/server/db";
import { getT } from "@/server/i18n";
import { listingAiProviders } from "@/server/listingAi";
import { loadConfigWithKeys } from "@/server/platformKeys";
import { listStudioAccounts } from "@/server/studio/accounts";
import { listMedia } from "@/server/studio/data";
import { magicAccounts } from "@/server/studio/magic";
import { signedDownloadUrls } from "@/server/studio/storage";
import { packFor } from "@/lib/packs";
import { MagicAd } from "@/components/studio/MagicAd";
import { StudioHeader } from "@/components/studio/StudioTabs";
import { PageHelp } from "@/components/ServiceInfo";
import { Notice } from "@/components/ui";
import { Rich } from "@/components/Rich";

export const dynamic = "force-dynamic";
// The AI looks at the file and the site from this page: up to a minute or so.
export const maxDuration = 120;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const main = "inline-flex min-h-11 items-center rounded-xl bg-brand-600 px-4 py-2 text-[15px] font-semibold text-white hover:bg-brand-700";

// Media library → one file → "Make an ad with AI": choose the aim, check what the AI prepared, publish.
export default async function MagicPage({ searchParams }: { searchParams: Promise<{ media?: string; where?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getCompanyContext("studio");
  const db = getPool();
  const cfg = await loadConfigWithKeys();
  if (!studioStorageConfigured(cfg) || !sp.media || !UUID.test(sp.media)) redirect("/app/studio");
  const [media, all, ai] = await Promise.all([listMedia(db, ctx.company.id), listStudioAccounts(db, ctx.company.id), listingAiProviders(db, ctx.userId)]);
  const file = media.find((m) => m.id === sp.media);
  if (!file) redirect("/app/studio");
  const back = `/app/studio/place?media=${file!.id}`;
  if (ctx.access !== "manage") redirect(back);
  const url = (await signedDownloadUrls([file!.storage_path]).catch(() => new Map<string, string>())).get(file!.storage_path) ?? null;
  const ready = magicAccounts(all).length > 0;
  const meta = studioProviders(cfg).meta;
  const metaSigned = all.some((a) => a.platform === "facebook_page" && a.status === "connected");

  return (
    <div className="space-y-5">
      <StudioHeader title={t("Make an ad with AI")} back={{ href: "/app/studio", label: "Media library" }} />
      <PageHelp id="magic" t={t} />
      {!ready && (
        <Notice tone="amber">
          <div className="space-y-3" data-testid="magic-no-account">
            <p>{t("One thing is missing: an ad account where the ad will run. You connect it once.")}</p>
            <p className="flex flex-wrap gap-2">
              {meta && <a href={metaSigned ? `/api/oauth/meta/start?company=${ctx.company.id}&media=${file!.id}&ads=1` : `/app/connections/meta?media=${file!.id}`} className={main}>{metaSigned ? t("Allow ads on Facebook and Instagram") : t("Connect Facebook and Instagram")}</a>}
              <a href="/app/studio/channels" className="inline-flex min-h-11 items-center font-medium underline">{t("All channels")}</a>
            </p>
          </div>
        </Notice>
      )}
      {ready && ai.length === 0 && (
        <Notice tone="amber">
          <div className="space-y-3" data-testid="magic-no-ai">
            <p>{t("One thing is missing: your AI. It looks at the file and prepares the ad. You connect it once, and pay the AI company only for what you use: a few cents per ad.")}</p>
            <p><a href="/app/assistant" className={main}>{t("Connect my AI")}</a></p>
            <p><Rich text={t("Without AI you can [set up the ad yourself]({href}).", { href: back })} /></p>
          </div>
        </Notice>
      )}
      <MagicAd
        file={{ id: file!.id, name: file!.file_name, kind: file!.kind, url }}
        aim={packFor(ctx.company.business_type).id === "local" ? "calls" : ctx.company.website ? "sales" : "known"}
        aims={Object.entries(AIMS).filter(([id]) => ctx.company.website || (id !== "sales" && id !== "visits")).map(([id]) => id as AimId)}
        where={(sp.where ?? "").trim().slice(0, 120)}
        can={ready && ai.length > 0}
      />
    </div>
  );
}
