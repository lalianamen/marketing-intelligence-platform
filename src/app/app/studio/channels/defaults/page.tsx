import { redirect } from "next/navigation";
import { packFor } from "@/lib/packs";
import { getCompanyContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { getT } from "@/server/i18n";
import { listStudioAccounts } from "@/server/studio/accounts";
import { youtubePlaylists } from "@/server/studio/playlists";
import { AD_PLATFORMS, PLATFORMS } from "@/lib/studio/platforms";
import type { AdPlatform } from "@/lib/studio/targeting";
import { cleanOptions } from "@/lib/studio/postOptions";
import { adDefaultsFrom } from "@/lib/studio/placeForm";
import { localDate } from "@/lib/dates";
import { StudioHeader } from "@/components/studio/StudioTabs";
import { AdVariants } from "@/components/studio/AdVariants";
import { adVariantProps } from "@/components/studio/adVariantProps";
import { PostOptionFields } from "@/components/studio/PostOptionFields";
import { SubmitButton } from "@/components/SubmitButton";
import { Card, Notice } from "@/components/ui";
import { saveDefaultsAction } from "../../actions";

export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Media library → Connectors → one account → Default settings: what Place fills in for it.
export default async function ChannelDefaultsPage({ searchParams }: { searchParams: Promise<{ account?: string; error?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getCompanyContext("studio");
  if (ctx.access !== "manage" || !sp.account || !UUID.test(sp.account)) redirect("/app/studio/channels");
  const db = getPool();
  const a = (await listStudioAccounts(db, ctx.company.id)).find((x) => x.id === sp.account);
  if (!a) redirect("/app/studio/channels");
  const isAd = (AD_PLATFORMS as readonly string[]).includes(a!.platform);
  const playlists = a!.platform === "youtube" ? await youtubePlaylists(db, ctx.company.id, [a!.id]) : new Map();
  return (
    <div className="space-y-5">
      <StudioHeader
        title={t("Default settings: {name}", { name: `${PLATFORMS[a!.platform].label} · ${a!.name}` })}
        subtitle={t("These fill in the Place form for this account. You can still change them for each file.")}
        back={{ href: "/app/studio/channels", label: "Connectors" }}
      />
      {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
      <form action={saveDefaultsAction} className="space-y-4" data-testid="defaults-form">
        <input type="hidden" name="account" value={a!.id} />
        <Card title={isAd ? t("Ads") : t("Posts")}>
          {isAd ? (
            <AdVariants
              account={a!.id}
              defaults={adDefaultsFrom(a!.defaults?.ad, packFor(ctx.company.business_type).adGoal?.[a!.platform])}
              today={localDate(new Date(), ctx.company.timezone)}
              {...adVariantProps(t, a!.platform as AdPlatform)}
              meta={a!.platform === "meta_ads"}
              google={a!.platform === "google_ads"}
              currency={typeof a!.details.currency === "string" ? a!.details.currency : null}
              single
            />
          ) : (
            <div className="grid gap-3 text-sm lg:grid-cols-2">
              <PostOptionFields
                account={a!.id}
                platform={a!.platform}
                defaults={cleanOptions(a!.platform, (a!.defaults?.post ?? {}) as Record<string, unknown>)}
                playlists={playlists.get(a!.id) ?? []}
                withText={false}
              />
            </div>
          )}
        </Card>
        <SubmitButton pendingText={t("Saving…")}>{t("Save")}</SubmitButton>
      </form>
    </div>
  );
}
