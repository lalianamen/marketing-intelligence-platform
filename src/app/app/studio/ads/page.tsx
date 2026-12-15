import { getCompanyContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { loadConfig, studioStorageConfigured } from "@/server/config";
import { listCampaigns, listMedia } from "@/server/studio/data";
import { listStudioAccounts } from "@/server/studio/accounts";
import { signedDownloadUrls } from "@/server/studio/storage";
import { AD_PLATFORMS, AREA_IDS, AREAS, GOALS, PLATFORMS } from "@/lib/studio/platforms";
import { fmtDateTime, fmtMoney } from "@/lib/format";
import { localDate } from "@/lib/dates";
import { StudioTabs, MediaThumb, STATUS_LABEL, STATUS_TONE } from "@/components/studio/StudioTabs";
import { SubmitButton } from "@/components/SubmitButton";
import { ConfirmButton } from "@/components/ConfirmButton";
import { AutoRefresh } from "@/components/AutoRefresh";
import { Badge, Card, EmptyState, Notice } from "@/components/ui";
import { createCampaignAction, deleteCampaignAction, retryCampaignAction, switchCampaignAction } from "../actions";
import { getT } from "@/server/i18n";
import { Rich } from "@/components/Rich";

export const dynamic = "force-dynamic";

const input = "mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm";

// Ad Studio → Ads: a paid campaign from one picture or video. It is built switched off on the
// platform; the person checks it and switches it on here. Money is paid to the platform directly.
export default async function StudioAdsPage({ searchParams }: { searchParams: Promise<{ error?: string; created?: string; switched?: string; media?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getCompanyContext("studio");
  const db = getPool();
  const cfg = loadConfig();
  const ready = studioStorageConfigured(cfg);
  const [media, accounts, campaigns] = ready ? await Promise.all([listMedia(db, ctx.company.id), listStudioAccounts(db, ctx.company.id), listCampaigns(db, ctx.company.id)]) : [[], [], []];
  const adAccounts = accounts.filter((a) => (AD_PLATFORMS as readonly string[]).includes(a.platform));
  const urls = ready ? await signedDownloadUrls(media.slice(0, 200).map((m) => m.storage_path)).catch(() => new Map<string, string>()) : new Map<string, string>();
  const byId = new Map(media.map((m) => [m.id, m]));
  const manage = ctx.access === "manage";
  const today = localDate(new Date(), ctx.company.timezone);
  const building = campaigns.some((c) => c.status === "creating");

  return (
    <div className="space-y-5">
      <StudioTabs current="/app/studio/ads" companyName={ctx.company.name} />
      <AutoRefresh active={building} everyMs={15000} />
      {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
      {sp.created && <Notice tone="green">{t("The campaign is being built on the platform, switched off. When it shows \"Ready, switched off\", check it and press Switch on.")}</Notice>}
      {sp.switched === "on" && <Notice tone="green">{t("The campaign is on. The platform reviews new ads first (usually within a day); then it starts spending.")}</Notice>}
      {sp.switched === "off" && <Notice tone="blue">{t("The campaign is switched off. It no longer spends.")}</Notice>}

      {manage && ready && (
        adAccounts.length === 0 ? (
          <EmptyState title={t("Connect an ad account")}>
            <Rich text={t("Connect Meta (Facebook + Instagram ads), TikTok ads or Google Ads on the [Accounts](/app/studio/accounts) page.")} />
          </EmptyState>
        ) : media.length === 0 ? (
          <EmptyState title={t("Add files first")}><Rich text={t("Upload the ad picture or video in the [Library](/app/studio).")} /></EmptyState>
        ) : (
          <Card title={t("New ad campaign")}>
            <form action={createCampaignAction} className="space-y-5" data-testid="campaign-form">
              <div className="grid gap-4 lg:grid-cols-3">
                <label className="block">
                  <span className="text-sm font-medium text-gray-800">{t("1. Ad account")}</span>
                  <select name="account" required className={input}>
                    {adAccounts.map((a) => (
                      <option key={a.id} value={a.id} disabled={a.status === "expired"}>
                        {PLATFORMS[a.platform].label} · {a.name}{a.status === "expired" ? ` ${t("(sign-in expired)")}` : ""}
                      </option>
                    ))}
                  </select>
                </label>
                <fieldset className="lg:col-span-2">
                  <legend className="text-sm font-medium text-gray-800">{t("2. What should the ad bring?")}</legend>
                  <div className="mt-1 flex flex-wrap gap-2">
                    {(Object.keys(GOALS) as (keyof typeof GOALS)[]).map((g, i) => (
                      <label key={g} className="flex items-start gap-2 rounded-lg px-3 py-2 text-sm ring-1 ring-gray-300 has-[:checked]:bg-brand-50 has-[:checked]:ring-brand-500">
                        <input type="radio" name="goal" value={g} defaultChecked={i === 0} className="mt-1" />
                        <span><span className="font-medium">{t(GOALS[g].label)}</span><span className="block text-xs text-gray-500">{t(GOALS[g].hint)}</span></span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              </div>
              <fieldset>
                <legend className="text-sm font-medium text-gray-800">{t("3. Picture or video")}</legend>
                <div className="mt-2 grid max-h-72 grid-cols-3 gap-2 overflow-y-auto sm:grid-cols-5 lg:grid-cols-8">
                  {media.map((m, i) => (
                    <label key={m.id} className="relative cursor-pointer rounded-lg ring-brand-500 has-[:checked]:ring-2">
                      <input type="radio" name="media" value={m.id} defaultChecked={sp.media ? sp.media === m.id : i === 0} className="absolute left-1.5 top-1.5 z-10 h-4 w-4" />
                      <MediaThumb kind={m.kind} url={urls.get(m.storage_path)} name={m.file_name} className="h-20" />
                      <span className="block truncate px-0.5 text-[11px] text-gray-600">{m.kind === "video" ? "▶ " : ""}{m.file_name}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <div className="grid gap-4 lg:grid-cols-3">
                <label className="block">
                  <span className="text-sm font-medium text-gray-800">{t("Campaign name")} <span className="font-normal text-gray-500">{t("(only you see it)")}</span></span>
                  <input name="name" maxLength={150} placeholder={t("AC repair · December")} className={input} />
                </label>
                <label className="block">
                  <span className="text-sm font-medium text-gray-800">{t("Headline")}</span>
                  <input name="headline" maxLength={200} placeholder={t("Same-day AC repair in LA")} className={input} />
                </label>
                <label className="block">
                  <span className="text-sm font-medium text-gray-800">{t("Logo")} <span className="font-normal text-gray-500">{t("(Google Ads: square picture)")}</span></span>
                  <select name="logo" className={input}>
                    <option value="">—</option>
                    {media.filter((m) => m.kind === "image").map((m) => (
                      <option key={m.id} value={m.id}>{m.file_name}{m.width && m.height ? ` (${m.width}×${m.height})` : ""}</option>
                    ))}
                  </select>
                </label>
                <label className="block lg:col-span-3">
                  <span className="text-sm font-medium text-gray-800">{t("Ad text")}</span>
                  <textarea name="text" rows={3} maxLength={2000} placeholder={t("Licensed technicians, upfront prices. Call or book online today.")} className={input} />
                </label>
                <label className="block">
                  <span className="text-sm font-medium text-gray-800">{t("Website address")}</span>
                  <input name="link" type="text" inputMode="url" placeholder="your-site.com" className={input} />
                </label>
                <label className="block">
                  <span className="text-sm font-medium text-gray-800">{t("Phone")} <span className="font-normal text-gray-500">{t("(for phone-call ads)")}</span></span>
                  <input name="phone" type="tel" placeholder="+1 213 555 0100" className={input} />
                </label>
              </div>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
                <label className="block">
                  <span className="text-sm font-medium text-gray-800">{t("4. Budget per day")}</span>
                  <input name="budget" type="number" min={1} step="0.01" required placeholder="20" className={input} />
                  <span className="mt-1 block text-xs text-gray-500">{t("In the ad account's currency.")}</span>
                </label>
                <label className="block">
                  <span className="text-sm font-medium text-gray-800">{t("Start")}</span>
                  <input name="start" type="date" required defaultValue={today} min={today} className={input} />
                </label>
                <label className="block">
                  <span className="text-sm font-medium text-gray-800">{t("End")} <span className="font-normal text-gray-500">{t("(optional)")}</span></span>
                  <input name="end" type="date" min={today} className={input} />
                </label>
                <label className="block">
                  <span className="text-sm font-medium text-gray-800">{t("5. Where to show")}</span>
                  <select name="area" className={input} defaultValue="la_radius">
                    {AREA_IDS.map((id) => <option key={id} value={id}>{t(AREAS[id].label)}</option>)}
                  </select>
                </label>
                <label className="block">
                  <span className="text-sm font-medium text-gray-800">{t("Radius, miles")}</span>
                  <input name="radius" type="number" min={1} max={50} defaultValue={15} className={input} />
                  <span className="mt-1 block text-xs text-gray-500">{t("Meta, for \"Around Los Angeles\".")}</span>
                </label>
              </div>
              <ul className="space-y-0.5 text-xs text-gray-500">
                {[...new Set(adAccounts.map((a) => a.platform))].filter((p) => PLATFORMS[p].note).map((p) => (
                  <li key={p}><span className="font-medium">{PLATFORMS[p].label}:</span> {t(PLATFORMS[p].note!)}</li>
                ))}
                <li>{t("The campaign is created switched off. Nothing is spent until you press Switch on. Payment goes from the card in your ad account.")}</li>
              </ul>
              <SubmitButton pendingText={t("Saving…")}>{t("Create campaign (switched off)")}</SubmitButton>
            </form>
          </Card>
        )
      )}

      <section className="space-y-3">
        <h2 className="text-base font-semibold">{t("Campaigns")}</h2>
        {campaigns.length === 0 && <p className="text-sm text-gray-500">{t("No campaigns from Ad Studio yet.")}</p>}
        {campaigns.map((c) => {
          const m = byId.get(c.media_ids[0] ?? "");
          return (
            <div key={c.id} className="flex flex-wrap gap-4 rounded-xl border border-gray-200 bg-white p-4 shadow-sm" data-testid="campaign-row">
              <div className="w-20">{m ? <MediaThumb kind={m.kind} url={urls.get(m.storage_path)} name={m.file_name} className="h-20" /> : <div className="h-20 rounded-lg bg-gray-100" />}</div>
              <div className="min-w-0 flex-1 space-y-1 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-gray-900">{c.name}</span>
                  <Badge tone={STATUS_TONE[c.status] ?? "gray"}>{t(STATUS_LABEL[c.status] ?? c.status)}</Badge>
                </div>
                <p className="text-gray-600">
                  {PLATFORMS[c.platform as keyof typeof PLATFORMS]?.label ?? c.platform} · {c.account_name} · {t(GOALS[c.goal as keyof typeof GOALS]?.label ?? c.goal)}
                </p>
                <p className="text-gray-600">
                  {t("{money} a day", { money: fmtMoney(c.daily_budget, c.currency) })} · {t(AREAS[c.area.id as keyof typeof AREAS]?.label ?? c.area.id)}
                  {c.area.id === "la_radius" && c.platform === "meta_ads" ? `, ${c.area.radius_miles ?? 15} ${t("mi")}` : ""} · {t("from")} {fmtDateTime(c.start_at, ctx.company.timezone)}
                  {c.end_at ? ` ${t("to")} ${fmtDateTime(c.end_at, ctx.company.timezone)}` : `, ${t("no end date")}`}
                </p>
                {c.error && <p className="text-red-700">{t(c.error)}</p>}
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  {c.url && <a href={c.url} target="_blank" rel="noopener noreferrer" className="font-medium text-brand-700 hover:underline">{t("Open on the platform")}</a>}
                  {manage && c.status === "paused" && (
                    <ConfirmButton
                      action={switchCampaignAction}
                      fields={{ campaign: c.id, on: "1" }}
                      label={t("Switch on")}
                      title={t("Switch the campaign on?")}
                      lines={[t("It will spend up to about {money} a day from your ad account.", { money: fmtMoney(c.daily_budget, c.currency) }), t("The platform reviews the ad first; then it starts showing.")]}
                      confirmLabel={t("Switch on")}
                      pendingLabel={t("Switching on…")}
                      danger={false}
                      triggerClassName="rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700"
                    />
                  )}
                  {manage && c.status === "active" && (
                    <form action={switchCampaignAction}>
                      <input type="hidden" name="campaign" value={c.id} />
                      <input type="hidden" name="on" value="0" />
                      <SubmitButton pendingText={t("Switching off…")} variant="danger">{t("Switch off")}</SubmitButton>
                    </form>
                  )}
                  {manage && c.status === "failed" && (
                    <form action={retryCampaignAction}>
                      <input type="hidden" name="campaign" value={c.id} />
                      <button className="font-medium text-brand-700 hover:underline">{t("Try again")}</button>
                    </form>
                  )}
                  {manage && ["failed", "ended", "paused"].includes(c.status) && (
                    <form action={deleteCampaignAction}>
                      <input type="hidden" name="campaign" value={c.id} />
                      <button className="text-gray-500 hover:underline" title={t("Removes it from this list only")}>{t("Remove from list")}</button>
                    </form>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </section>
    </div>
  );
}
