import { type ReactNode, Suspense } from "react";
import { redirect } from "next/navigation";
import { PaymentCheck } from "@/components/studio/PaymentCheck";
import { hasPaymentCheck } from "@/lib/studio/payment";
import { packFor } from "@/lib/packs";
import { getCompanyContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { studioProviders, studioStorageConfigured } from "@/server/config";
import { isPlatformAdmin, loadConfigWithKeys } from "@/server/platformKeys";
import { listCampaigns, listMedia, listPosts } from "@/server/studio/data";
import { listStudioAccounts } from "@/server/studio/accounts";
import { signedDownloadUrls } from "@/server/studio/storage";
import { AD_PLATFORMS, PLATFORMS, PUBLISH_PLATFORMS } from "@/lib/studio/platforms";
import { localDate } from "@/lib/dates";
import type { AdPlatform } from "@/lib/studio/targeting";
import { cleanOptions } from "@/lib/studio/postOptions";
import { PostOptionFields } from "@/components/studio/PostOptionFields";
import { adDefaultsFrom, optName, withPlace } from "@/lib/studio/placeForm";
import { AdVariants } from "@/components/studio/AdVariants";
import { adVariantProps } from "@/components/studio/adVariantProps";
import { youtubePlaylists } from "@/server/studio/playlists";
import { MediaThumb, StudioHeader, fmtSize } from "@/components/studio/StudioTabs";
import { FileFunnel } from "@/components/studio/FileResults";
import { loadLibraryResults } from "@/server/studio/fileResults";
import { Placements } from "@/components/studio/Placements";
import { SubmitButton } from "@/components/SubmitButton";
import { MagicLink } from "@/components/studio/MagicLink";
import { AutoRefresh } from "@/components/AutoRefresh";
import { Badge, Card, Notice } from "@/components/ui";
import { Rich } from "@/components/Rich";
import { placeMediaAction } from "../actions";
import { getT } from "@/server/i18n";
import { PageHelp, ServiceInfo } from "@/components/ServiceInfo";
import { Hint } from "@/components/Hint";
import { AD_EXAMPLES } from "@/lib/help";
import { FieldName } from "@/components/studio/AdHelp";
import { XText } from "@/components/studio/XText";
import { AdTextFields } from "@/components/studio/AdTextFields";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const input = "mt-1 block w-full rounded-xl border border-gray-300 min-h-11 px-3 py-2 text-[15px]";
const pick = "flex items-center gap-2 rounded-lg px-3 py-2 text-sm ring-1";

// Media library → one file → Place: tick the pages to post on and the ad accounts to advertise on,
// set the budget and dates, press one button. Below: everywhere this file is already placed.
export default async function PlaceMediaPage({ searchParams }: { searchParams: Promise<{ media?: string; error?: string; posted?: string; ads?: string; switched?: string; magic?: string; where?: string; connected?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getCompanyContext("studio");
  const db = getPool();
  const cfg = await loadConfigWithKeys();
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
  const isVideo = file!.kind === "video";
  const ytTargets = myPosts.flatMap((p) => p.targets.filter((x) => x.platform === "youtube").map((x) => x.status));
  const onYouTube = ytTargets.includes("published") ? "yes" : ytTargets.some((x) => x === "pending" || x === "working") ? "soon" : "no";
  const pack = packFor(ctx.company.business_type);
  const today = localDate(new Date(), ctx.company.timezone);
  const hasYouTube = publish.some((a) => a.platform === "youtube");
  const hasGoogleAds = ads.some((a) => a.platform === "google_ads");
  // Facebook/Instagram not connected for posting yet: offer it right here and come back to this file.
  const offerMeta = studioProviders(cfg).meta && !publish.some((a) => a.platform === "facebook_page" || a.platform === "instagram");
  // Facebook/Instagram connected without the right to run ads: one more press on Facebook opens the form.
  const allowMetaAds = studioProviders(cfg).meta && !offerMeta && !ads.some((a) => a.platform === "meta_ads" && a.status === "connected");
  const notes = [...new Set(accounts.map((a) => a.platform))].filter((p) => PLATFORMS[p].note);
  const playlists = await youtubePlaylists(db, ctx.company.id, publish.filter((a) => a.platform === "youtube" && a.status === "connected").map((a) => a.id));
  // From the reach map: "Advertise here" fills the ad's place.
  const where = (sp.where ?? "").trim().slice(0, 120);

  const isMeta = (p: string) => p === "facebook_page" || p === "instagram" || p === "meta_ads";
  const metaPosts = publish.filter((a) => isMeta(a.platform));
  const isGoogle = (p: string) => p === "youtube" || p === "google_business" || p === "google_ads";
  const googlePosts = publish.filter((a) => isGoogle(a.platform));
  const googleAds = ads.filter((a) => isGoogle(a.platform));
  const otherPosts = publish.filter((a) => !isMeta(a.platform) && !isGoogle(a.platform));
  const metaAds = ads.filter((a) => isMeta(a.platform));
  const otherAds = ads.filter((a) => !isMeta(a.platform) && !isGoogle(a.platform));
  const ready = studioProviders(cfg);
  const admin = manage && (await isPlatformAdmin(db, ctx.userId));

  const connectMeta = (
    <a
      href={`/app/connections/meta?media=${file!.id}`}
      className="inline-flex min-h-11 items-center rounded-xl bg-brand-600 px-4 py-2 text-[15px] font-semibold text-white hover:bg-brand-700"
      data-testid="place-connect-meta"
    >
      {t("Connect Facebook and Instagram")}
    </a>
  );
  const connectGoogle = (provider: "google" | "google_ads" | "google_business", label: string) => (
    <a
      href={`/api/studio/oauth/${provider}/start?company=${ctx.company.id}&media=${file!.id}`}
      className="inline-flex min-h-11 items-center rounded-xl bg-brand-600 px-4 py-2 text-[15px] font-semibold text-white hover:bg-brand-700"
      data-testid={`place-connect-${provider}`}
    >
      {label}
    </a>
  );
  // One page to post on, with its own settings behind the gear.
  const postAccount = (a: (typeof accounts)[number]) => {
    const d = cleanOptions(a.platform, ((a.defaults?.post ?? {}) as Record<string, unknown>));
    return (
      <div key={a.id} className="group/post rounded-xl bg-white ring-1 ring-gray-200 has-[.pub-pick:checked]:ring-brand-500" data-testid="publish-account">
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
          <label className={`flex items-center gap-2 text-sm ${a.status === "expired" ? "text-gray-400" : ""}`}>
            <input type="checkbox" name="account" value={a.id} disabled={a.status === "expired"} className="pub-pick" />
            <span>
              <span className="font-medium">{PLATFORMS[a.platform].label}</span> · {a.name}
              {a.status === "expired" && ` ${t("(sign-in expired)")}`}
            </span>
          </label>
        </div>
        {a.platform === "x_twitter" && (
          <div className="hidden border-t border-gray-100 px-3 py-2 group-has-[.pub-pick:checked]/post:block"><XText name={optName(a.id, "caption")} /></div>
        )}
        <details className="border-t border-gray-100 px-3 py-2 text-sm" data-testid="post-gear">
          <summary className="cursor-pointer text-xs font-medium text-gray-600">⚙ {t("Settings for this channel")}</summary>
          <div className="mt-2 grid gap-3 lg:grid-cols-2">
            {(a.platform === "facebook_page" || a.platform === "instagram") && (
              <p className="text-xs text-gray-600 lg:col-span-2">
                {t("This is a free post. Audience, places and budget belong to a paid ad:")}{" "}
                <a href="#ads" className="font-medium text-brand-700 underline">{t("set up an ad below")}</a>
              </p>
            )}
            <PostOptionFields account={a.id} platform={a.platform} defaults={d} playlists={playlists.get(a.id) ?? []} video={file!.kind === "video"} />
            <label className="flex items-center gap-2 text-xs text-gray-600 lg:col-span-2">
              <input type="checkbox" name={optName(a.id, "save_default")} /> {t("Save as this channel's default")}
            </label>
          </div>
        </details>
      </div>
    );
  };
  // One ad account: its settings open when it is ticked.
  const adAccount = (a: (typeof accounts)[number]) => (
    <div key={a.id} className={`group/acc rounded-xl bg-white p-3 ring-1 ${a.status === "expired" ? "ring-gray-200" : "ring-gray-300 has-[.ad-pick:checked]:ring-brand-500"}`} data-testid="ad-account">
      <label className={`flex items-center gap-2 text-sm ${a.status === "expired" ? "text-gray-400" : ""}`}>
        <input type="checkbox" name="ad_account" value={a.id} disabled={a.status === "expired"} className="ad-pick" />
        <span>
          <span className="font-medium">{PLATFORMS[a.platform].label}</span> · {a.name}
          {a.status === "expired" && ` ${t("(sign-in expired)")}`}
        </span>
      </label>
      <div className="mt-3 hidden group-has-[.ad-pick:checked]/acc:block">
        {hasPaymentCheck(a.platform) && a.status === "connected" && <div className="mb-3"><PaymentCheck account={a.id} platform={a.platform} externalId={a.external_id} name={a.name} /></div>}
        <div className="mb-3"><ServiceInfo id={a.platform} t={t} /></div>
        <p className="mb-3 text-sm text-gray-600">{t("Tap \"?\" next to any setting: why it is there, what it raises and what it lowers. What you do not touch already has a good value.")}</p>
        <AdVariants
          account={a.id}
          defaults={withPlace(adDefaultsFrom(a.defaults?.ad, pack.adGoal?.[a.platform]), where)}
          today={today}
          {...adVariantProps(t, a.platform as AdPlatform)}
          meta={a.platform === "meta_ads"}
          google={a.platform === "google_ads"}
          currency={typeof a.details.currency === "string" ? a.details.currency : null}
        />
      </div>
    </div>
  );

  return (
    <div className="space-y-5">
      <StudioHeader title={t("Place: {name}", { name: file!.file_name })} back={{ href: "/app/studio", label: "Media library" }} />
      <PageHelp id="place" t={t} />
      <AutoRefresh active={busy} everyMs={15000} />
      {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
      {sp.connected && <Notice tone="green">{t("Connected. Tick where to publish and press the button below.")}</Notice>}
      {sp.posted === "now" && <Notice tone="green">{t("Publishing has started. Each platform's result shows below in a minute or two (videos can take longer).")}</Notice>}
      {sp.posted === "later" && <Notice tone="green">{t("Scheduled. It will be published at the chosen time; you can cancel it until then.")}</Notice>}
      {sp.ads && <Notice tone="green">{t("Ad campaigns are being built, switched off: {n}. When one shows \"Ready, switched off\", check it and press Switch on.", { n: sp.ads })}</Notice>}
      {sp.magic && <Notice tone="green">{t("The ad is on its way. It is built in a minute or two and then switched on by itself. The platform reviews new ads first (usually within a day); then it starts spending.")}</Notice>}
      {sp.switched === "kept" && <Notice tone="blue">{t("It will not be switched on by itself. When it is ready, you can press Switch on.")}</Notice>}
      {sp.switched === "on" && <Notice tone="green">{t("The campaign is on. The platform reviews new ads first (usually within a day); then it starts spending.")}</Notice>}
      {sp.switched === "off" && <Notice tone="blue">{t("The campaign is switched off. It no longer spends.")}</Notice>}

      {(myPosts.length > 0 || myCampaigns.length > 0) && (
        <Suspense fallback={<p className="text-sm text-gray-500">{t("Counting views, clicks and sales…")}</p>}>
          <FileFunnel id={file!.id} results={loadLibraryResults(db, cfg, ctx.company.id).catch(() => null)} />
        </Suspense>
      )}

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
          <form action={placeMediaAction} className="group/place space-y-5" data-testid="place-form">
            <input type="hidden" name="media" value={file!.id} />

            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border-2 border-brand-500 bg-brand-50 p-4" data-testid="magic-offer">
              <MagicLink media={file!.id} where={where} label={t("Make an ad with AI")} />
              <p className="min-w-0 flex-1 basis-60 text-[15px] text-gray-800">{t("Say what you want to achieve: your AI looks at this file and sets up the ad. You check it and publish. Or set everything up yourself below.")}</p>
            </div>

            <Card title={t("Facebook and Instagram")}>
              <div data-testid="meta-block">
                {metaPosts.length === 0 && metaAds.length === 0 ? (
                  studioProviders(cfg).meta ? connectMeta : (
                    <p className="text-sm text-gray-600"><Rich text={t("Not connected yet. [Connect Facebook and Instagram](/app/studio/channels).")} /></p>
                  )
                ) : (
                  <div className="space-y-4">
                    <PlaceSection paid={false} t={t}>
                      {offerMeta && connectMeta}
                      {metaPosts.map(postAccount)}
                    </PlaceSection>
                    <PlaceSection paid id="ads" t={t}>
                      {allowMetaAds && (
                        <div className="space-y-2" data-testid="place-allow-ads">
                          <a
                            href={`/api/oauth/meta/start?company=${ctx.company.id}&media=${file!.id}&ads=1`}
                            className="inline-flex min-h-11 items-center rounded-xl bg-brand-600 px-4 py-2 text-[15px] font-semibold text-white hover:bg-brand-700"
                          >
                            {t("Allow ads on Facebook and Instagram")}
                          </a>
                          <p className="text-sm text-gray-600">
                            {t("Facebook opens: press Continue and leave everything switched on. You come back here, and the ad settings appear: goal, budget, places, age, interests, dates. Nothing is spent until you switch an ad on.")}
                          </p>
                        </div>
                      )}
                      {metaAds.length === 0 && !allowMetaAds && (
                        <p className="text-sm text-gray-600"><Rich text={t("No ad account connected yet. [Connect](/app/studio/channels).")} /></p>
                      )}
                      {metaAds.map(adAccount)}
                    </PlaceSection>
                  </div>
                )}
              </div>
            </Card>

            <Card title="Google">
              <div className="space-y-4" data-testid="google-block">
                <PlaceSection paid={false} t={t}>
                  {googlePosts.map(postAccount)}
                  {ready.google && !googlePosts.some((a) => a.platform === "youtube") && (
                    <div className="space-y-1">
                      {connectGoogle("google", t("Connect YouTube"))}
                      <p className="text-sm text-gray-600">{t("Your video channel. Videos keep bringing views for years.")}</p>
                    </div>
                  )}
                  {!googlePosts.some((a) => a.platform === "google_business") && (
                    <div className="space-y-2" data-testid="place-google-business">
                      {ready.googleBusiness && connectGoogle("google_business", t("Connect Google Business Profile"))}
                      <p className="text-sm text-gray-600">{t("Your card on Google Maps: photos, videos and posts that people see when they look for your service nearby.")}</p>
                      {admin && <p className="text-sm text-gray-600"><Rich text={t("Google lets a platform in only after a request: [send it once](/app/platform#google-business).")} /></p>}
                      <details className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm">
                        <summary className="cursor-pointer font-medium text-gray-700">{t("Put it up by hand meanwhile (1 minute)")}</summary>
                        <ol className="mt-2 list-decimal space-y-1 pl-5 text-gray-700">
                          <li>
                            <a href={urls.get(file!.storage_path)} target="_blank" rel="noopener noreferrer" className="font-medium text-brand-700 underline">{t("Open this file")}</a> {t("and save it to your device.")}
                          </li>
                          <li>
                            <a href="https://business.google.com/locations" target="_blank" rel="noopener noreferrer" className="font-medium text-brand-700 underline">{t("Open your Business Profile")}</a>{" "}
                            {file!.kind === "video" ? t("and press Add photo, then choose the video (up to 30 seconds).") : t("and press Add photo, or Add update for a post with text.")}
                          </li>
                        </ol>
                      </details>
                    </div>
                  )}
                </PlaceSection>
                <PlaceSection paid fold={isVideo ? t("Google Ads: show this video on YouTube, in Gmail and Discover") : t("Google Ads: show this picture on YouTube, in Gmail and Discover")} open={Boolean(where)} t={t}>
                  <div className="space-y-3 text-sm text-gray-700" data-testid="google-ad-why">
                    <p>
                      <Rich text={isVideo
                        ? t("**This ad:** people who are not looking for you yet watch YouTube and see your video there (Google also shows it in Gmail and in Discover, the feed of articles and videos in the Google app on a phone). Good for getting known.")
                        : t("**This ad:** people who are not looking for you yet see your picture on YouTube, in Gmail and in Discover (the feed of articles and videos in the Google app on a phone). Good for getting known.")} />
                    </p>
                    <p data-testid="to-search-ads"><Rich text={t("**The other one, [Google Search ads](/app/search-ads):** a person types what they need into Google and sees your text. No video or picture there, so it has its own page.")} /></p>
                    {isVideo && (
                      <ol className="list-decimal space-y-1 pl-5" data-testid="video-steps">
                        <li>
                          {t("The video goes to your YouTube channel. Free.")}{" "}
                          {onYouTube === "yes" ? <Badge tone="green">{t("Already there")}</Badge>
                            : onYouTube === "soon" ? <Badge tone="blue">{t("On its way")}</Badge>
                            : <strong>{hasYouTube ? t("Tick YouTube above.") : t("Connect YouTube above.")}</strong>}
                        </li>
                        <li>{t("Google shows the same video as an ad to the people you choose. This costs money.")}</li>
                      </ol>
                    )}
                    {isVideo && onYouTube === "no" && <p>{t("You can tick both at once: the ad waits for the video and is built by itself. The video must be Public or Unlisted: Google cannot show a private one.")}</p>}
                    {isVideo && admin && <p data-testid="youtube-check"><Rich text={t("Until YouTube checks this platform, it keeps every video uploaded from here private, and the ad cannot show it. The request is sent once: [YouTube check](/app/platform#google).")} /></p>}
                  </div>
                  {googleAds.length === 0 && (ready.googleAds ? (
                    <div className="space-y-1">
                      {connectGoogle("google_ads", t("Connect Google Ads"))}
                      <p className="text-sm text-gray-600">{t("After the sign-in the settings appear here: goal, budget, place and radius, age, interests, days and hours. Nothing is spent until you switch an ad on.")}</p>
                    </div>
                  ) : (
                    <p className="text-sm text-gray-600" data-testid="google-ads-off">
                      {admin ? <Rich text={t("Google Ads is not switched on for the platform yet: [switch it on once](/app/platform#google-ads). Then the budget and audience settings appear here.")} /> : t("Google Ads is not switched on yet. The platform team will do it.")}
                    </p>
                  ))}
                  {googleAds.map(adAccount)}
                </PlaceSection>
              </div>
            </Card>

            {otherPosts.length + otherAds.length > 0 || ready.x ? (
              <Card title={t("Other channels")}>
                <div className="space-y-4" data-testid="other-block">
                  <PlaceSection paid={false} t={t}>
                    {otherPosts.map(postAccount)}
                    {ready.x && !otherPosts.some((a) => a.platform === "x_twitter") && (
                      <div className="space-y-1">
                        <a
                          href={`/api/studio/oauth/x_twitter/start?company=${ctx.company.id}&media=${file!.id}`}
                          className="inline-flex min-h-11 items-center rounded-xl bg-brand-600 px-4 py-2 text-[15px] font-semibold text-white hover:bg-brand-700"
                          data-testid="place-connect-x_twitter"
                        >
                          {t("Connect X (Twitter)")}
                        </a>
                        <p className="text-sm text-gray-600">{t("Your account on X. Short posts with a picture or a video, a link in the text can be tapped. X charges the platform about 1.5¢ for a post, 20¢ with a link.")}</p>
                      </div>
                    )}
                    {!otherPosts.some((a) => a.platform === "tiktok") && <p className="text-sm text-gray-600"><Rich text={t("Also want TikTok? [Connect it](/app/studio/channels).")} /></p>}
                  </PlaceSection>
                  {otherAds.length > 0 && <PlaceSection paid t={t}>{otherAds.map(adAccount)}</PlaceSection>}
                </div>
              </Card>
            ) : (
              <p className="text-sm text-gray-600"><Rich text={t("Also want TikTok or X? [Connect them](/app/studio/channels).")} /></p>
            )}

            {(publish.length > 0 || ads.length > 0) && (
              <Card title={t("Text and time")}>
                <div className="grid gap-4 lg:grid-cols-3">
                  <div className="lg:col-span-2">
                    <span className="flex items-center gap-1.5">
                      <label htmlFor="post-text" className="text-sm font-medium text-gray-800">{t("Text")}</label>
                      <Hint text={`${t("Used under the picture of the post and, if you leave the ad text empty, in the ad too.")}\n\n${t("Say the main thing in the first line, then one action. A clear text brings more comments and visits to the page.")}`} />
                    </span>
                    <textarea id="post-text" name="caption" rows={4} maxLength={5000} placeholder={t("What to say with the post. Hashtags and links work as usual.")} className={input} />
                    <span className="mt-1 block text-xs text-gray-500">{t("The same text goes into the ad, unless you write a separate one for it.")}</span>
                    <span className="mt-1 block text-xs text-gray-500">{t("A full link to your site (https://…) in a Facebook, YouTube or X post gets a short tag at the end, so you see the sales this file brings.")}</span>
                  </div>
                  <div className="space-y-3">
                    {hasYouTube && (
                      <label className="block">
                        <span className="text-sm font-medium text-gray-800">{t("Title")} <span className="font-normal text-gray-500">{t("(YouTube)")}</span></span>
                        <input name="title" maxLength={100} className={input} />
                      </label>
                    )}
                    <fieldset className="min-w-0 space-y-2 text-sm">
                      <legend className="font-medium text-gray-800">{t("When to publish the post")}</legend>
                      <label className="flex items-center gap-2"><input type="radio" name="when" value="now" defaultChecked /> {t("Now")}</label>
                      <label className="flex items-center gap-2">
                        <input type="radio" name="when" value="at" /> {t("At")}
                        <input type="datetime-local" name="at" className="w-full min-w-0 max-w-64 rounded-lg border border-gray-300 px-3 py-2 text-sm" />
                      </label>
                      <p className="text-xs text-gray-500">{t("Time zone:")} {ctx.company.timezone}</p>
                    </fieldset>
                  </div>
                </div>
                <div className="mt-5 hidden space-y-4 border-t border-gray-100 pt-4 group-has-[.ad-pick:checked]/place:block" data-testid="ad-fields">
                  <p className="text-sm font-medium text-gray-800">{t("The ad itself (the same for all ticked accounts)")}</p>
                  <AdTextFields pack={pack.id} />
                  <details className="rounded-lg border border-gray-200 px-3 py-2 text-sm">
                    <summary className="cursor-pointer font-medium text-gray-700">{t("More: campaign name{logo}", { logo: hasGoogleAds ? t(", logo") : "" })}</summary>
                    <div className="mt-3 grid gap-4 lg:grid-cols-3">
                      <div>
                        <FieldName help="name" htmlFor="ad-name" note={t("(only you see it)")}>{t("Campaign name")}</FieldName>
                        <input id="ad-name" name="name" maxLength={150} placeholder={t(AD_EXAMPLES[pack.id].name)} className={input} />
                      </div>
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
                  <p className="text-xs text-gray-500">{t("Each variant becomes its own campaign. Campaigns are created switched off. Nothing is spent until you press Switch on. Payment goes from the card in your ad account.")}</p>
                </div>
              </Card>
            )}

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
        <Placements posts={myPosts} campaigns={myCampaigns} manage={manage} tz={ctx.company.timezone} back={back} company={ctx.company.id} />
      </section>
    </div>
  );
}

/** Free posts and paid ads of one block, told apart by colour and by a "Free" / "Paid" mark. */
/** One part of a channel's block. With `fold` it is a single line that opens on a tap. */
function PlaceSection({ paid, id, fold, open, t, children }: { paid: boolean; id?: string; fold?: string; open?: boolean; t: Awaited<ReturnType<typeof getT>>; children: ReactNode }) {
  const box = `scroll-mt-20 rounded-xl border-l-4 bg-gray-50 p-3 sm:p-4 ${paid ? "border-amber-400" : "border-green-500"}`;
  const badge = <Badge tone={paid ? "amber" : "green"}>{paid ? t("Costs money") : t("Free")}</Badge>;
  const foot = paid && <p className="text-xs text-gray-500">{t("Tick an ad account to open its settings. The ad is created switched off: nothing is spent until you press Switch on.")}</p>;
  if (fold) {
    return (
      <details id={id} open={open} className={`group/fold ${box}`} data-testid={paid ? "paid-section" : "free-section"}>
        <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 text-base font-semibold text-gray-900 [&::-webkit-details-marker]:hidden">
          {fold}
          {badge}
          <span className="ml-auto text-gray-400 transition group-open/fold:rotate-180" aria-hidden>▾</span>
        </summary>
        <div className="mt-3 space-y-3">
          {children}
          {foot}
        </div>
      </details>
    );
  }
  return (
    <section id={id} className={`space-y-3 ${box}`} data-testid={paid ? "paid-section" : "free-section"}>
      <h3 className="flex flex-wrap items-center gap-2 text-base font-semibold text-gray-900">
        {paid ? t("Advertise") : t("Publish a post")}
        {badge}
        <Hint text={paid ? t("A paid ad that is shown to new people in the place you choose. You pay the ad platform from the card in your ad account.") : t("A regular post on your page. Free. Mostly your followers see it.")} />
      </h3>
      {children}
      {foot}
    </section>
  );
}
