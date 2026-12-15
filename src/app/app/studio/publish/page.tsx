import { getCompanyContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { loadConfig, studioStorageConfigured } from "@/server/config";
import { listMedia, listPosts } from "@/server/studio/data";
import { listStudioAccounts } from "@/server/studio/accounts";
import { signedDownloadUrls } from "@/server/studio/storage";
import { PLATFORMS, PUBLISH_PLATFORMS } from "@/lib/studio/platforms";
import { fmtDateTime } from "@/lib/format";
import { StudioTabs, MediaThumb, STATUS_LABEL, STATUS_TONE } from "@/components/studio/StudioTabs";
import { SubmitButton } from "@/components/SubmitButton";
import { AutoRefresh } from "@/components/AutoRefresh";
import { Badge, Card, EmptyState, Notice } from "@/components/ui";
import { cancelPostAction, createPostAction, retryTargetAction } from "../actions";
import { getT } from "@/server/i18n";
import { Rich } from "@/components/Rich";

export const dynamic = "force-dynamic";

// Ad Studio → Publish: pick files, tick the pages, write the text, publish now or at a time.
export default async function StudioPublishPage({ searchParams }: { searchParams: Promise<{ error?: string; created?: string; media?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getCompanyContext("studio");
  const db = getPool();
  const cfg = loadConfig();
  const ready = studioStorageConfigured(cfg);
  const [media, accounts, posts] = ready ? await Promise.all([listMedia(db, ctx.company.id), listStudioAccounts(db, ctx.company.id), listPosts(db, ctx.company.id)]) : [[], [], []];
  const publishAccounts = accounts.filter((a) => (PUBLISH_PLATFORMS as readonly string[]).includes(a.platform));
  const urls = ready ? await signedDownloadUrls(media.slice(0, 200).map((m) => m.storage_path)).catch(() => new Map<string, string>()) : new Map<string, string>();
  const byId = new Map(media.map((m) => [m.id, m]));
  const manage = ctx.access === "manage";
  const running = posts.some((p) => ["scheduled", "publishing"].includes(p.status));

  return (
    <div className="space-y-5">
      <StudioTabs current="/app/studio/publish" companyName={ctx.company.name} />
      <AutoRefresh active={running} everyMs={15000} />
      {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
      {sp.created === "now" && <Notice tone="green">{t("Publishing has started. Each platform's result shows below in a minute or two (videos can take longer).")}</Notice>}
      {sp.created === "later" && <Notice tone="green">{t("Scheduled. It will be published at the chosen time; you can cancel it until then.")}</Notice>}

      {manage && ready && (
        publishAccounts.length === 0 ? (
          <EmptyState title={t("Connect where to publish")}>
            <Rich text={t("First connect your Facebook Page, Instagram, TikTok or YouTube on the [Accounts](/app/studio/accounts) page.")} />
          </EmptyState>
        ) : media.length === 0 ? (
          <EmptyState title={t("Add files first")}><Rich text={t("Upload pictures or videos in the [Library](/app/studio).")} /></EmptyState>
        ) : (
          <Card title={t("New post")}>
            <form action={createPostAction} className="space-y-5" data-testid="post-form">
              <fieldset>
                <legend className="text-sm font-medium text-gray-800">{t("1. Pictures or video")}</legend>
                <p className="text-xs text-gray-500">{t("Several pictures make one post (a carousel). A video goes alone.")}</p>
                <div className="mt-2 grid max-h-80 grid-cols-3 gap-2 overflow-y-auto sm:grid-cols-5 lg:grid-cols-8">
                  {media.map((m) => (
                    <label key={m.id} className="relative cursor-pointer rounded-lg ring-brand-500 has-[:checked]:ring-2">
                      <input type="checkbox" name="media" value={m.id} defaultChecked={sp.media === m.id} className="absolute left-1.5 top-1.5 z-10 h-4 w-4" />
                      <MediaThumb kind={m.kind} url={urls.get(m.storage_path)} name={m.file_name} className="h-20" />
                      <span className="block truncate px-0.5 text-[11px] text-gray-600">{m.kind === "video" ? "▶ " : ""}{m.file_name}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <fieldset>
                <legend className="text-sm font-medium text-gray-800">{t("2. Where")}</legend>
                <div className="mt-2 flex flex-wrap gap-2">
                  {publishAccounts.map((a) => (
                    <label key={a.id} className={`flex items-center gap-2 rounded-lg px-3 py-2 text-sm ring-1 ${a.status === "expired" ? "text-gray-400 ring-gray-200" : "ring-gray-300 has-[:checked]:bg-brand-50 has-[:checked]:ring-brand-500"}`}>
                      <input type="checkbox" name="account" value={a.id} disabled={a.status === "expired"} />
                      <span>
                        <span className="font-medium">{PLATFORMS[a.platform].label}</span> · {a.name}
                        {a.status === "expired" && ` ${t("(sign-in expired)")}`}
                      </span>
                    </label>
                  ))}
                </div>
                <ul className="mt-2 space-y-0.5 text-xs text-gray-500">
                  {[...new Set(publishAccounts.map((a) => a.platform))].filter((p) => PLATFORMS[p].note).map((p) => (
                    <li key={p}><span className="font-medium">{PLATFORMS[p].label}:</span> {t(PLATFORMS[p].note!)}</li>
                  ))}
                </ul>
              </fieldset>
              <div className="grid gap-4 lg:grid-cols-3">
                <label className="block lg:col-span-2">
                  <span className="text-sm font-medium text-gray-800">{t("3. Text")}</span>
                  <textarea name="caption" rows={5} maxLength={5000} placeholder={t("What to say with the post. Hashtags and links work as usual.")} className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
                </label>
                <div className="space-y-4">
                  <label className="block">
                    <span className="text-sm font-medium text-gray-800">{t("Title")} <span className="font-normal text-gray-500">{t("(YouTube; optional elsewhere)")}</span></span>
                    <input name="title" maxLength={100} className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
                  </label>
                  <fieldset className="space-y-2 text-sm">
                    <legend className="font-medium text-gray-800">{t("4. When")}</legend>
                    <label className="flex items-center gap-2"><input type="radio" name="when" value="now" defaultChecked /> {t("Now")}</label>
                    <label className="flex items-center gap-2">
                      <input type="radio" name="when" value="at" /> {t("At")}
                      <input type="datetime-local" name="at" className="rounded-lg border border-gray-300 px-2 py-1 text-sm" />
                    </label>
                    <p className="text-xs text-gray-500">{t("Time zone:")} {ctx.company.timezone}</p>
                  </fieldset>
                </div>
              </div>
              <SubmitButton pendingText={t("Saving…")}>{t("Publish")}</SubmitButton>
            </form>
          </Card>
        )
      )}

      <section className="space-y-3">
        <h2 className="text-base font-semibold">{t("Posts")}</h2>
        {posts.length === 0 && <p className="text-sm text-gray-500">{t("Nothing published from Ad Studio yet.")}</p>}
        {posts.map((p) => (
          <div key={p.id} className="flex flex-wrap gap-4 rounded-xl border border-gray-200 bg-white p-4 shadow-sm" data-testid="post-row">
            <div className="flex gap-1">
              {p.media_ids.slice(0, 3).map((id) => {
                const m = byId.get(id);
                return <div key={id} className="w-16">{m ? <MediaThumb kind={m.kind} url={urls.get(m.storage_path)} name={m.file_name} className="h-16" /> : <div className="h-16 rounded-lg bg-gray-100" />}</div>;
              })}
            </div>
            <div className="min-w-0 flex-1 space-y-2 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={STATUS_TONE[p.status] ?? "gray"}>{t(STATUS_LABEL[p.status] ?? p.status)}</Badge>
                <span className="text-gray-500">{fmtDateTime(p.scheduled_at, ctx.company.timezone)}</span>
                {manage && p.status === "scheduled" && new Date(p.scheduled_at).getTime() > Date.now() && (
                  <form action={cancelPostAction}>
                    <input type="hidden" name="post" value={p.id} />
                    <button className="text-xs font-medium text-red-700 hover:underline">{t("Cancel")}</button>
                  </form>
                )}
              </div>
              {(p.title || p.caption) && <p className="line-clamp-2 text-gray-800">{p.title ? <strong>{p.title} </strong> : null}{p.caption}</p>}
              <ul className="space-y-1">
                {p.targets.map((tg) => (
                  <li key={tg.id} className="flex flex-wrap items-center gap-2 text-xs">
                    <Badge tone={STATUS_TONE[tg.status] ?? "gray"}>{t(STATUS_LABEL[tg.status] ?? tg.status)}</Badge>
                    <span className="font-medium">{PLATFORMS[tg.platform as keyof typeof PLATFORMS]?.label ?? tg.platform}</span>
                    <span className="text-gray-500">{tg.account_name}</span>
                    {tg.external_url && <a href={tg.external_url} target="_blank" rel="noopener noreferrer" className="text-brand-700 hover:underline">{t("Open")}</a>}
                    {tg.error && <span className="text-red-700">{t(tg.error)}</span>}
                    {manage && tg.status === "failed" && (
                      <form action={retryTargetAction}>
                        <input type="hidden" name="target" value={tg.id} />
                        <button className="font-medium text-brand-700 hover:underline">{t("Try again")}</button>
                      </form>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}
