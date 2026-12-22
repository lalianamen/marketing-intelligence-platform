import { getCompanyContext } from "@/server/appContext";
import { getT } from "@/server/i18n";
import { StudioHeader } from "@/components/studio/StudioTabs";
import { StudioChannels, type ChannelNotices } from "@/components/studio/StudioChannels";
import { PageHelp } from "@/components/ServiceInfo";

// Media library → Connectors: the pages and ad accounts files are published and advertised on.
export default async function StudioChannelsPage({ searchParams }: { searchParams: Promise<ChannelNotices> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getCompanyContext("studio");
  return (
    <div className="space-y-6">
      <StudioHeader
        section="channels"
        title={`${t("Media library")} — ${ctx.company.name}`}
        subtitle={t("Connect once: publish and advertise from the Media library, and the ad numbers flow into Analytics by themselves.")}
      />
      <PageHelp id="studio_channels" t={t} />
      <StudioChannels sp={sp} />
    </div>
  );
}
