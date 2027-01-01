import { getCompanyContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { getT } from "@/server/i18n";
import { listMedia } from "@/server/studio/data";
import { hasAppDatabase } from "@/server/studio/fileResults";
import { getTracker } from "@/server/rank/tracker";
import { loadTelegram } from "@/server/telegram";
import { PageHelp } from "@/components/ServiceInfo";
import { TelegramBoard } from "@/components/telegram/TelegramBoard";

export const dynamic = "force-dynamic";
// A video for the own channel is sent from this page.
export const maxDuration = 120;

// Telegram: find groups and channels, keep the ones where the ad may go, post the ad by ticks.
export default async function TelegramPage({ searchParams }: { searchParams: Promise<{ topic?: string; city?: string; lang?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getCompanyContext("studio");
  const db = getPool();
  const [{ settings, places }, media, src, tracker] = await Promise.all([loadTelegram(db, ctx.company.id), listMedia(db, ctx.company.id), hasAppDatabase(db, ctx.company.id), getTracker(db, ctx.company.id)]);
  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <h1 className="text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">Telegram</h1>
        <p className="text-sm text-gray-600">{t("Find groups and channels for your ad, keep them in one list and place the ad by ticks.")}</p>
      </div>
      <PageHelp id="telegram" t={t} />
      <TelegramBoard
        manage={ctx.access === "manage"}
        settings={{ ...settings, adLink: settings.adLink || (ctx.company.website ?? "") }}
        places={places}
        media={media.map((m) => ({ id: m.id, name: m.file_name, kind: m.kind }))}
        src={src}
        canSearch={Boolean(tracker?.keySaved)}
        tz={ctx.company.timezone}
        find={sp.topic ? { topic: sp.topic.slice(0, 80), city: (sp.city ?? "").slice(0, 80), language: sp.lang ?? "" } : undefined}
      />
    </div>
  );
}
