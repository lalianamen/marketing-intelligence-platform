import Link from "next/link";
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
import { openSearchAd } from "@/server/studio/changeSearchAd";
import { AutoRefresh } from "@/components/AutoRefresh";
import { PageHelp } from "@/components/ServiceInfo";
import { Rich } from "@/components/Rich";
import { Card, Notice } from "@/components/ui";
import { Placements } from "@/components/studio/Placements";
import { BingRepeat } from "@/components/studio/BingRepeat";
import { AboutBing } from "@/components/I18nProvider";
import { aboutBing, tk } from "@/lib/i18n";
import { forBing, isSearchGoal } from "@/lib/studio/searchAds";
import { SearchAdBuilder } from "@/components/studio/SearchAdBuilder";
import { YelpTab } from "./YelpTab";

export const dynamic = "force-dynamic";
// The assistant reads the page and writes the draft from this page: up to a minute or so.
export const maxDuration = 120;

// Search ads on Google or Bing: site, place and budget → the assistant suggests words, stop words and
// texts → the person checks them → the ad is built switched off → one button switches it on.
// A ready Google ad is repeated in Bing without filling the form again.
const ON = {
  google: { platform: "google_ads", name: "Google", ads: "Google Ads", ready: "googleAds", setup: "google-ads", path: "/app/search-ads" },
  bing: { platform: "microsoft_ads", name: "Bing", ads: "Microsoft Ads", ready: "microsoftAds", setup: "microsoft_ads", path: "/app/search-ads?on=bing" },
} as const;

const ADVICE_DONE: Record<string, string> = {
  off: tk("Done: switched off. You can put it back at any time."),
  keep: tk("Left as it is. This advice will not show again."),
  undo: tk("Put back. It works as before."),
  counting: tk("Done. From tomorrow the platform sees which phrase brings sign-ups."),
};

export default async function SearchAdsPage({ searchParams }: { searchParams: Promise<{ on?: string; error?: string; created?: string; changed?: string; edit?: string; copy?: string; connected?: string; switched?: string; advice?: string; saved?: string; done?: string }> }) {
  const sp = await searchParams;
  if (sp.on === "yelp") return <YelpPage sp={sp} />;
  const on = sp.on === "bing" ? "bing" : "google";
  const bing = on === "bing";
  const where = ON[on];
  const plain = await getT();
  const t = bing ? aboutBing(plain) : plain;
  const ctx = await getCompanyContext("studio");
  const db = getPool();
  const cfg = await loadConfigWithKeys();
  const manage = ctx.access === "manage";
  const [all, campaigns, ai] = await Promise.all([listStudioAccounts(db, ctx.company.id), listCampaigns(db, ctx.company.id), manage ? listingAiProviders(db, ctx.userId) : []]);
  const accounts = all.filter((a) => a.platform === where.platform);
  const usable = accounts.filter((a) => a.status === "connected");
  const choices = usable.map((a) => ({ id: a.id, name: a.name, externalId: a.external_id, currency: typeof a.details.currency === "string" ? a.details.currency : null }));
  const mine = campaigns.filter((c) => c.search && c.platform === where.platform);
  const repeat = bing ? campaigns.filter((c) => c.search && c.link_url && c.platform === "google_ads" && c.status !== "failed") : [];
  const pack = packFor(ctx.company.business_type);
  const saved = !bing && usable[0]?.defaults?.ad ? adDefaultsFrom(usable[0].defaults.ad).targeting : null;
  const admin = manage && (await isPlatformAdmin(db, ctx.userId));
  const today = localDate(new Date(), ctx.company.timezone);
  const mode = sp.edit ? "edit" : sp.copy ? "copy" : null;
  const opened = manage && mode ? await openSearchAd(ctx.company, (sp.edit ?? sp.copy)!, mode) : null;
  const copies = opened?.ok ? choices.filter((a) => mode === "copy" || a.id === opened.account) : [];
  if (mode && opened) {
    const ready = opened.ok && copies.length > 0;
    return (
      <div className="space-y-5">
        <div className="space-y-1">
          <Link href={where.path} className="text-sm font-medium text-brand-700 hover:underline">← {t("All search ads")}</Link>
          <h1 className="text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{t(mode === "edit" ? "Change the ad" : "Copy of the ad")}</h1>
          <p className="text-sm text-gray-600">
            {mode === "copy"
              ? t("Everything is filled in from the first ad. Change what you need: the copy is made switched off, the first ad stays as it is.")
              : opened.ok && opened.stamp
                ? t("Words, texts, budget and the last day are as they stand in Google Ads right now. The ad keeps its history and stays switched on or off as it is.")
                : t("This ad was not built. Correct it and it will be built again, switched off.")}
          </p>
        </div>
        {!opened.ok && <Notice tone="red">{t(opened.problem.text, opened.problem.vars)}</Notice>}
        {opened.ok && copies.length === 0 && <Notice tone="red">{t("The Google Ads sign-in expired. Connect it again in Connectors.")}</Notice>}
        {ready && opened.stale && <Notice tone="amber">{t("Google did not answer, so the copy is filled in from what was saved here. Changes made in Google Ads itself may be missing.")}</Notice>}
        {ready && (
          <AboutBing on={bing}>
            <SearchAdBuilder
              key={`${mode}-${opened.id}`}
              accounts={mode === "copy" ? [...copies].sort((a, b) => Number(b.id === opened.account) - Number(a.id === opened.account)) : copies}
              company={ctx.company.name} website={ctx.company.website ?? ""} ai={ai} today={today}
              start={{ goal: opened.form.goal, trade: pack.id === "local" ? "home" : "all", area: opened.form.where.area, places: opened.form.where.places, radius: opened.form.where.radius }}
              filled={{ mode, campaign: opened.id, stamp: opened.stamp, form: opened.form }}
            />
          </AboutBing>
        )}
      </div>
    );
  }
  const builder = usable.length > 0 && (
    <SearchAdBuilder
      key={`${on}-${mine.length}`}
      accounts={choices}
      company={ctx.company.name}
      website={ctx.company.website ?? ""}
      ai={ai}
      today={today}
      start={{
        goal: pack.id === "local" ? "calls" : "traffic",
        trade: pack.id === "local" ? "home" : "all",
        area: saved?.area ?? (pack.id === "local" ? "la_radius" : "california"),
        places: saved?.places.map((p) => p.q).join("\n") ?? "",
        radius: String(saved?.radiusMiles ?? 15),
      }}
    />
  );

  return (
    <div className="space-y-5">
      <AutoRefresh active={mine.some((c) => c.status === "creating")} everyMs={8000} />
      <div className="space-y-1">
        <h1 className="text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{t("Search ads")}</h1>
        <p className="text-sm text-gray-600">{t("Your ad appears when a person types what you do into Google. No pictures or videos needed: only words, texts and a budget.")}</p>
        {!bing && <p className="text-sm text-gray-600" data-testid="to-video-ads"><Rich text={t("Have a video or a picture? That is another kind of ad: people who are not looking for you yet see it on YouTube. It starts from the file: [Media library](/app/studio) → Place → “Google Ads”.")} /></p>}
      </div>
      <Tabs on={on} label={t("Where to advertise")} />
      <PageHelp id="search_ads" t={t} />
      {sp.error && <Notice tone="red">{plain(sp.error)}</Notice>}
      {sp.connected && bing && <Notice tone="green">{plain("Microsoft Ads is connected. Its spend and clicks also go into the reports by themselves.")}</Notice>}
      {sp.created && <Notice tone="green">{t("The ad is being built on Google, switched off. When it shows “Ready, switched off”, check it and press Switch on.")}</Notice>}
      {sp.changed === "1" && <Notice tone="green">{t("Saved: the ad is changed in Google. If you changed texts, Google checks them again, usually within a day.")}</Notice>}
      {sp.changed === "0" && <Notice tone="blue">{t("Nothing was different, so the ad stays as it was.")}</Notice>}
      {sp.switched === "on" && <Notice tone="green">{t("The ad is on. Google checks new ads first (usually within a day); then it starts spending.")}</Notice>}
      {sp.switched === "off" && <Notice tone="blue">{t("The ad is switched off. It no longer spends.")}</Notice>}

      {sp.advice && ADVICE_DONE[sp.advice] && <Notice tone="green">{plain(ADVICE_DONE[sp.advice]!)}</Notice>}

      {mine.length > 0 && (
        <section className="space-y-3" data-testid="search-ads-list">
          <h2 className="text-lg font-bold tracking-tight">{t("Your search ads")}</h2>
          <Placements posts={[]} campaigns={mine} manage={manage} tz={ctx.company.timezone} back={where.path} company={ctx.company.id} />
        </section>
      )}

      {!manage ? (
        <p className="text-sm text-gray-500">{t("View-only access")}</p>
      ) : usable.length === 0 ? (
        <Card title={t("First connect Google Ads")}>
          <div className="space-y-3 text-sm text-gray-700" data-testid="search-ads-connect">
            {!studioProviders(cfg)[where.ready] ? (
              <p>{admin ? <Rich text={plain("{name} is not switched on for the platform yet: [switch it on once]({link}).", { name: where.ads, link: `/app/platform#${where.setup}` })} /> : t("Google Ads is not switched on yet. The platform team will do it.")}</p>
            ) : (
              <>
                <p>{accounts.length > 0 ? t("The Google Ads sign-in expired. Connect it again and come back here.") : bing ? plain("Sign in with the Microsoft account that opens ads.microsoft.com. Nothing is spent until you switch an ad on.") : t("Sign in with the Google account that has your Google Ads, then open this page again. Nothing is spent until you switch an ad on.")}</p>
                <a href={`/api/studio/oauth/${where.platform}/start?company=${ctx.company.id}`} className="inline-flex min-h-11 items-center rounded-xl bg-brand-600 px-4 py-2 font-semibold text-white hover:bg-brand-700 text-[15px]">
                  {t("Connect Google Ads")}
                </a>
              </>
            )}
            {bing && <p><Rich text={plain("No Microsoft Ads account yet? [Open one for free](https://ads.microsoft.com), then come back here.")} /></p>}
            {bing && repeat.length > 0 && <p className="font-medium text-gray-900">{plain("Then your Google ad can be repeated in Bing with one button, without filling in the form.")}</p>}
          </div>
        </Card>
      ) : repeat.length > 0 ? (
        <>
          <BingRepeat
            key={`repeat-${mine.length}`}
            accounts={choices}
            today={today}
            sources={repeat.map((c) => ({
              id: c.id, name: c.search!.groups.map((g) => g.name).join(", "), link: c.link_url!, budget: Number(c.daily_budget), phrases: c.search!.groups.reduce((n, g) => n + g.keywords.length, 0),
              dropped: forBing(isSearchGoal(c.goal) ? c.goal : "traffic", c.search!).dropped,
            }))}
          />
          <details data-testid="bing-new">
            <summary className="cursor-pointer text-[15px] font-semibold text-brand-700">{plain("Or make a new ad for Bing")}</summary>
            <div className="mt-4"><AboutBing on>{builder}</AboutBing></div>
          </details>
        </>
      ) : (
        <AboutBing on={bing}>{builder}</AboutBing>
      )}
    </div>
  );
}

const TABS = [...(Object.keys(ON) as (keyof typeof ON)[]).map((k) => ({ id: k as string, name: ON[k].name, path: ON[k].path })), { id: "yelp", name: "Yelp", path: "/app/search-ads?on=yelp" }];

function Tabs({ on, label }: { on: string; label: string }) {
  return (
    <nav aria-label={label} className="flex gap-2" data-testid="search-on">
      {TABS.map((k) => (
        <Link key={k.id} href={k.path} aria-current={k.id === on ? "page" : undefined} className={`inline-flex min-h-11 flex-1 items-center justify-center rounded-xl px-5 py-2 text-[15px] font-semibold ring-1 sm:flex-none ${k.id === on ? "bg-brand-600 text-white ring-brand-600" : "bg-white text-gray-800 ring-gray-300 hover:bg-gray-50"}`}>
          {k.name}
        </Link>
      ))}
    </nav>
  );
}

async function YelpPage({ sp }: { sp: { error?: string; saved?: string; done?: string } }) {
  const t = await getT();
  const ctx = await getCompanyContext("studio");
  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold">{t("Search ads")}</h1>
      </div>
      <Tabs on="yelp" label={t("Where to advertise")} />
      <YelpTab company={ctx.company} manage={ctx.access === "manage"} sp={sp} />
    </div>
  );
}
