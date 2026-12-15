import { redirect } from "next/navigation";
import { getCompanyContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { loadConfig, studioStorageConfigured } from "@/server/config";
import { listCampaigns, listMedia, listPosts } from "@/server/studio/data";
import { listStudioAccounts } from "@/server/studio/accounts";
import { signedDownloadUrls } from "@/server/studio/storage";
import { AD_PLATFORMS, AREA_IDS, AREAS, GOALS, PLATFORMS, PUBLISH_PLATFORMS } from "@/lib/studio/platforms";
import { localDate } from "@/lib/dates";
import { MediaThumb, StudioHeader, fmtSize } from "@/components/studio/StudioTabs";
import { Placements } from "@/components/studio/Placements";
import { SubmitButton } from "@/components/SubmitButton";
import { AutoRefresh } from "@/components/AutoRefresh";
import { Card, Notice } from "@/components/ui";
import { Rich } from "@/components/Rich";
import { placeMediaAction } from "../actions";
import { getT } from "@/server/i18n";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const input = "mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm";
const pick = "flex items-center gap-2 rounded-lg px-3 py-2 text-sm ring-1";

// Media library → one file → Place: tick the pages to post on and the ad accounts to advertise on,
// set the budget and dates, press one button. Below: everywhere this file is already placed.
export default async function PlaceMediaPage({ searchParams }: { searchParams: Promise<{ media?: string; error?: string; posted?: string; ads?: string; switched?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getCompanyContext("studio");
  const db = getPool();
  const cfg = loadConfig();
  if (!studioStorageConfigured(cfg) || !sp.media || !UUID.test(sp.media)) redirect("/app/studio");
  const [media, accounts, posts, campaigns] = await Promise.all([listMedia(db, ctx.company.id), listStudioAccounts(db, ctx.company.id), listPosts(db, ctx.company.id), listCampaigns(db, ctx.company.id)]);
  const file = media.find((m) => m.id === sp.media);
  if (!file) redirect("/app/studio");
  const images = media.filter((m) => m.kind === "image");
  const urls = await signedDownloadUrls([file!.storage_path]).catch(() => new Map<string, string>());
  const publish = accounts.filter((a) => (PUBLISH_PLATFORMS as readonly string[]).includes(a.platform));
  const ads = accounts.filter((a) => (AD_PLATFORMS as readonly string[]).includes(a.platform));
  const manage = ctx.access === "manage";
  const back = `/app/studio/place?media=${file!.id}`;
  const myPosts = posts.filter((p) => p.media_ids.includes(file!.id));
  const myCampaigns = campaigns.filter((c) => c.media_ids.includes(file!.id));
  const busy = myPosts.some((p) => ["scheduled", "publishing"].includes(p.status)) || myCampaigns.some((c) => c.status === "creating");
  const today = localDate(new Date(), ctx.company.timezone);
  const hasYouTube = publish.some((a) => a.platform === "youtube");
  const hasGoogleAds = ads.some((a) => a.platform === "google_ads");
  const notes = [...new Set(accounts.map((a) => a.platform))].filter((p) => PLATFORMS[p].note);

  return (
    <div className="space-y-5">
      <StudioHeader title={t("Place: {name}", { name: file!.file_name })} back={{ href: "/app/studio", label: "Media library" }} />
      <AutoRefresh active={busy} everyMs={15000} />
      {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
      {sp.posted === "now" && <Notice tone="green">{t("Publishing has started. Each platform's result shows below in a minute or two (videos can take longer).")}</Notice>}
      {sp.posted === "later" && <Notice tone="green">{t("Scheduled. It will be published at the chosen time; you can cancel it until then.")}</Notice>}
      {sp.ads && <Notice tone="green">{t("Ad campaigns are being built, switched off: {n}. When one shows \"Ready, switched off\", check it and press Switch on.", { n: sp.ads })}</Notice>}
      {sp.switched === "on" && <Notice tone="green">{t("The campaign is on. The platform reviews new ads first (usually within a day); then it starts spending.")}</Notice>}
      {sp.switched === "off" && <Notice tone="blue">{t("The campaign is switched off. It no longer spends.")}</Notice>}

      <div className="grid gap-5 lg:grid-cols-[280px_1fr]">
        <div className="space-y-2">
          <MediaThumb kind={file!.kind} url={urls.get(file!.storage_path)} name={file!.file_name} className="h-64" />
          <p className="text-xs text-gray-500">
            {file!.kind === "video" ? t("Video") : t("Picture")} · {fmtSize(file!.size_bytes)}
            {file!.width && file!.height ? ` · ${file!.width}×${file!.height}` : ""}
            {file!.duration_sec ? ` · ${Math.round(file!.duration_sec)} ${t("s")}` : ""}
          </p>
        </div>

        {manage ? (
          <form action={placeMediaAction} className="space-y-5" data-testid="place-form">
            <input type="hidden" name="media" value={file!.id} />

            <Card title={t("Publish")}>
              {publish.length === 0 ? (
                <p className="text-sm text-gray-600">
                  <Rich text={t("No pages connected yet. [Connect Facebook, Instagram, TikTok or YouTube](/app/connections#channels).")} />
                </p>
              ) : (
                <div className="space-y-4">
                  <div className="flex flex-wrap gap-2">
                    {publish.map((a) => (
                      <label key={a.id} className={`${pick} ${a.status === "expired" ? "text-gray-400 ring-gray-200" : "ring-gray-300 has-[:checked]:bg-brand-50 has-[:checked]:ring-brand-500"}`}>
                        <input type="checkbox" name="account" value={a.id} disabled={a.status === "expired"} />
                        <span>
                          <span className="font-medium">{PLATFORMS[a.platform].label}</span> · {a.name}
                          {a.status === "expired" && ` ${t("(sign-in expired)")}`}
                        </span>
                      </label>
                    ))}
                  </div>
                  <div className="grid gap-4 lg:grid-cols-3">
                    <label className="block lg:col-span-2">
                      <span className="text-sm font-medium text-gray-800">{t("Text")}</span>
                      <textarea name="caption" rows={4} maxLength={5000} placeholder={t("What to say with the post. Hashtags and links work as usual.")} className={input} />
                      <span className="mt-1 block text-xs text-gray-500">{t("The same text is used for the ads below, unless you write a separate one there.")}</span>
                    </label>
                    <div className="space-y-3">
                      {hasYouTube && (
                        <label className="block">
                          <span className="text-sm font-medium text-gray-800">{t("Title")} <span className="font-normal text-gray-500">{t("(YouTube)")}</span></span>
                          <input name="title" maxLength={100} className={input} />
                        </label>
                      )}
                      <fieldset className="space-y-2 text-sm">
                        <legend className="font-medium text-gray-800">{t("When")}</legend>
                        <label className="flex items-center gap-2"><input type="radio" name="when" value="now" defaultChecked /> {t("Now")}</label>
                        <label className="flex items-center gap-2">
                          <input type="radio" name="when" value="at" /> {t("At")}
                          <input type="datetime-local" name="at" className="rounded-lg border border-gray-300 px-2 py-1 text-sm" />
                        </label>
                        <p className="text-xs text-gray-500">{t("Time zone:")} {ctx.company.timezone}</p>
                      </fieldset>
                    </div>
                  </div>
                </div>
              )}
            </Card>

            <Card title={t("Advertise")}>
              {ads.length === 0 ? (
                <p className="text-sm text-gray-600">
                  <Rich text={t("No ad accounts connected yet. [Connect Meta, TikTok ads or Google Ads](/app/connections#channels).")} />
                </p>
              ) : (
                <div className="group space-y-4">
                  <div className="flex flex-wrap gap-2">
                    {ads.map((a) => (
                      <label key={a.id} className={`${pick} ${a.status === "expired" ? "text-gray-400 ring-gray-200" : "ring-gray-300 has-[:checked]:bg-brand-50 has-[:checked]:ring-brand-500"}`}>
                        <input type="checkbox" name="ad_account" value={a.id} disabled={a.status === "expired"} className="ad-pick" />
                        <span>
                          <span className="font-medium">{PLATFORMS[a.platform].label}</span> · {a.name}
                          {a.status === "expired" && ` ${t("(sign-in expired)")}`}
                        </span>
                      </label>
                    ))}
                  </div>
                  <p className="text-xs text-gray-500 group-has-[.ad-pick:checked]:hidden">{t("Tick an ad account to set the budget and dates.")}</p>
                  <div className="hidden space-y-4 group-has-[.ad-pick:checked]:block" data-testid="ad-fields">
                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                      <label className="block">
                        <span className="text-sm font-medium text-gray-800">{t("Budget per day")}</span>
                        <input name="budget" type="number" min={1} step="0.01" placeholder="20" className={input} />
                        <span className="mt-1 block text-xs text-gray-500">{t("For each ticked ad account, in its currency.")}</span>
                      </label>
                      <label className="block">
                        <span className="text-sm font-medium text-gray-800">{t("Start")}</span>
                        <input name="start" type="date" defaultValue={today} min={today} className={input} />
                      </label>
                      <label className="block">
                        <span className="text-sm font-medium text-gray-800">{t("End")} <span className="font-normal text-gray-500">{t("(optional)")}</span></span>
                        <input name="end" type="date" min={today} className={input} />
                      </label>
                      <label className="block">
                        <span className="text-sm font-medium text-gray-800">{t("Where to show")}</span>
                        <select name="area" className={input} defaultValue="la_radius">
                          {AREA_IDS.map((id) => <option key={id} value={id}>{t(AREAS[id].label)}</option>)}
                        </select>
                      </label>
                    </div>
                    <fieldset>
                      <legend className="text-sm font-medium text-gray-800">{t("What should the ad bring?")}</legend>
                      <div className="mt-1 flex flex-wrap gap-2">
                        {(Object.keys(GOALS) as (keyof typeof GOALS)[]).map((g, i) => (
                          <label key={g} className="flex items-start gap-2 rounded-lg px-3 py-2 text-sm ring-1 ring-gray-300 has-[:checked]:bg-brand-50 has-[:checked]:ring-brand-500">
                            <input type="radio" name="goal" value={g} defaultChecked={i === 0} className="mt-1" />
                            <span><span className="font-medium">{t(GOALS[g].label)}</span><span className="block text-xs text-gray-500">{t(GOALS[g].hint)}</span></span>
                          </label>
                        ))}
                      </div>
                    </fieldset>
                    <div className="grid gap-4 lg:grid-cols-3">
                      <label className="block">
                        <span className="text-sm font-medium text-gray-800">{t("Website address")}</span>
                        <input name="link" type="text" inputMode="url" placeholder="your-site.com" className={input} />
                      </label>
                      <label className="block">
                        <span className="text-sm font-medium text-gray-800">{t("Headline")}</span>
                        <input name="headline" maxLength={200} placeholder={t("Same-day AC repair in LA")} className={input} />
                      </label>
                      <label className="block">
                        <span className="text-sm font-medium text-gray-800">{t("Phone")} <span className="font-normal text-gray-500">{t("(for phone-call ads)")}</span></span>
                        <input name="phone" type="tel" placeholder="+1 213 555 0100" className={input} />
                      </label>
                    </div>
                    <details className="rounded-lg border border-gray-200 px-3 py-2 text-sm">
                      <summary className="cursor-pointer font-medium text-gray-700">{t("More: separate ad text, radius, campaign name{logo}", { logo: hasGoogleAds ? t(", logo") : "" })}</summary>
                      <div className="mt-3 grid gap-4 lg:grid-cols-3">
                        <label className="block lg:col-span-3">
                          <span className="text-sm font-medium text-gray-800">{t("Ad text")} <span className="font-normal text-gray-500">{t("(empty = the post text)")}</span></span>
                          <textarea name="ad_text" rows={3} maxLength={2000} className={input} />
                        </label>
                        <label className="block">
                          <span className="text-sm font-medium text-gray-800">{t("Radius, miles")}</span>
                          <input name="radius" type="number" min={1} max={50} defaultValue={15} className={input} />
                          <span className="mt-1 block text-xs text-gray-500">{t("Meta, for \"Around Los Angeles\".")}</span>
                        </label>
                        <label className="block">
                          <span className="text-sm font-medium text-gray-800">{t("Campaign name")} <span className="font-normal text-gray-500">{t("(only you see it)")}</span></span>
                          <input name="name" maxLength={150} placeholder={t("AC repair · December")} className={input} />
                        </label>
                        {hasGoogleAds && (
                          <label className="block">
                            <span className="text-sm font-medium text-gray-800">{t("Logo")} <span className="font-normal text-gray-500">{t("(Google Ads: square picture)")}</span></span>
                            <select name="logo" className={input}>
                              <option value="">—</option>
                              {images.map((m) => <option key={m.id} value={m.id}>{m.file_name}{m.width && m.height ? ` (${m.width}×${m.height})` : ""}</option>)}
                            </select>
                          </label>
                        )}
                      </div>
                    </details>
                    <p className="text-xs text-gray-500">{t("The campaign is created switched off. Nothing is spent until you press Switch on. Payment goes from the card in your ad account.")}</p>
                  </div>
                </div>
              )}
            </Card>

            {notes.length > 0 && (
              <ul className="space-y-0.5 text-xs text-gray-500">
                {notes.map((p) => (
                  <li key={p}><span className="font-medium">{PLATFORMS[p].label}:</span> {t(PLATFORMS[p].note!)}</li>
                ))}
              </ul>
            )}
            {(publish.length > 0 || ads.length > 0) && <SubmitButton pendingText={t("Saving…")}>{t("Place")}</SubmitButton>}
          </form>
        ) : (
          <p className="text-sm text-gray-500">{t("View-only access")}</p>
        )}
      </div>

      <section className="space-y-3">
        <h2 className="text-base font-semibold">{t("Where this file is placed")}</h2>
        <Placements posts={myPosts} campaigns={myCampaigns} manage={manage} tz={ctx.company.timezone} back={back} />
      </section>
    </div>
  );
}
