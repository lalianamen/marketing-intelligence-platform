import type { ReactNode } from "react";
import { getAppContext } from "@/server/appContext";
import { studioProviders } from "@/server/config";
import { getPool } from "@/server/db";
import { getT } from "@/server/i18n";
import { listingAiProviders } from "@/server/listingAi";
import { isPlatformAdmin, loadConfigWithKeys } from "@/server/platformKeys";
import { finishStart, loadStart } from "@/server/start/start";
import { listStudioAccounts } from "@/server/studio/accounts";
import { listCampaigns } from "@/server/studio/data";
import { goalOf, startStep, tradeOf, type StartStep } from "@/lib/start/facts";
import { isLocalKind, kindOf } from "@/lib/start/kinds";
import { BACK_TO_START } from "@/lib/studio/guides";
import { tk } from "@/lib/i18n";
import { AutoRefresh } from "@/components/AutoRefresh";
import { Rich } from "@/components/Rich";
import { PageHelp } from "@/components/ServiceInfo";
import { EditStart } from "@/components/start/EditStart";
import { MakeAd } from "@/components/start/MakeAd";
import { StartForm } from "@/components/start/StartForm";
import { Placements } from "@/components/studio/Placements";
import { Card, LinkButton, Notice } from "@/components/ui";
import { leaveStartAction } from "./actions";

export const dynamic = "force-dynamic";
// A connected AI reads the site and writes the ad from this page: up to a minute or so.
export const maxDuration = 120;

// From a site address to the first ad: 1. the business, 2. the ad, 3. the owner's Google Ads,
// 4. the owner switches it on. Every step is worked out from what is really there, so the owner can
// leave at any point (Google's sign-in does exactly that) and comes back to the same place.

const STEPS = [tk("Your business"), tk("The ad"), tk("Google Ads"), tk("Switch on")];
const AT: Record<StartStep, number> = { ad: 1, connect: 2, create: 2, check: 3, on: 4 };

export default async function StartPage({ searchParams }: { searchParams: Promise<{ new?: string; error?: string; connected?: string; switched?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getAppContext();
  const db = getPool();
  const company = ctx.access === "manage" && ctx.tabs.includes("studio") && !sp.new ? ctx.company : null;
  const [saved, ai] = await Promise.all([company ? loadStart(db, company.id) : null, listingAiProviders(db, ctx.userId)]);
  const hasAi = ai.length > 0;

  if (!company || !saved) {
    const canCreate = ["owner", "admin", "member"].includes(ctx.workspace.role);
    return (
      <Shell t={t} at={0} title={t("Let's launch your first ad")} text={t("Type the address of your website. The platform works out what you do and where, and prepares the ad. You check it and decide.")}>
        {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
        {canCreate ? <StartForm hasAi={hasAi} /> : <Notice tone="amber">{t("Your role cannot add companies.")}</Notice>}
        <p className="text-[15px] text-gray-600"><Rich text={t("Only need reports, without ads? [Add a company by hand](/app/companies/new).")} /></p>
        <PageHelp id="start" t={t} />
      </Shell>
    );
  }

  const f = saved.facts;
  const [all, campaigns, cfg] = await Promise.all([listStudioAccounts(db, company.id), listCampaigns(db, company.id), loadConfigWithKeys()]);
  const accounts = all.filter((a) => a.platform === "google_ads");
  const usable = accounts.filter((a) => a.status === "connected");
  const made = campaigns.find((c) => c.id === saved.campaign_id) ?? null;
  const step = startStep({ draft: saved.draft !== null, account: usable.length > 0, campaign: made?.status ?? null });
  if (step === "on") await finishStart(db, company.id);
  const ready = studioProviders(cfg).googleAds;
  const admin = !ready && (await isPlatformAdmin(db, ctx.userId));
  const goal = goalOf(f);
  const first = saved.draft?.groups[0];

  const summary = (
    <>
      <p className="text-lg font-bold text-gray-900">{company.name}</p>
      <p className="mt-0.5 text-[15px] text-gray-700">{t(kindOf(f.kind).label)}: {f.services.map((s) => t(s)).join(", ")}</p>
      <p className="text-[15px] text-gray-700">{f.places.slice(0, 4).join(" · ")}{f.places.length > 4 && ` ${t("and {n} more", { n: f.places.length - 4 })}`}{isLocalKind(f.kind) && ` · ${t("and {n} miles around", { n: f.radius })}`}</p>
      {f.phone && <p className="text-[15px] text-gray-700">☎ {f.phone}</p>}
    </>
  );
  const ad = first && (
    <Card title={t(made ? "Your ad" : "Your ad is ready. This is how people will see it")}>
      <div className="space-y-4" data-testid="start-ad">
        <div className="rounded-xl border border-gray-200 bg-white p-4 text-sm">
          <p className="text-xs text-gray-600"><b className="text-gray-900">{t("Sponsored")}</b> · {(f.website || cfg.appUrl).replace(/^https?:\/\/(www\.)?/i, "").split(/[/?#]/)[0]}</p>
          <p className="mt-1 text-lg leading-snug text-brand-700">{first.headlines.slice(0, 3).join(" | ")}</p>
          <p className="mt-1 text-gray-700">{first.descriptions.slice(0, 2).join(" ")}</p>
        </div>
        <p className="text-[15px] text-gray-700"><b>{t("People type, for example:")}</b> {saved.draft!.groups.flatMap((g) => g.keywords.slice(0, 2)).slice(0, 6).join(" · ")}</p>
        <p className="text-[15px] text-gray-700">{goal === "calls" ? t("People call you right from the ad: {phone}.", { phone: f.phone }) : f.website ? t("A press on the ad opens your website.") : t("A press on the ad opens your own request page: the person leaves a phone number, and you get an e-mail.")}</p>
        <details className="rounded-xl border border-gray-200 px-4 text-[15px]">
          <summary className="flex min-h-11 cursor-pointer items-center font-medium text-gray-700">{t("See all words and texts")}</summary>
          <div className="space-y-4 pb-4">
            {saved.draft!.groups.map((g) => (
              <div key={g.name} className="space-y-1 text-gray-700">
                <p className="font-semibold text-gray-900">{g.name}</p>
                <p><b>{t("What people type")}:</b> {g.keywords.join(" · ")}</p>
                <p><b>{t("Headlines")}:</b> {g.headlines.join(" · ")}</p>
                <p><b>{t("Descriptions")}:</b> {g.descriptions.join(" ")}</p>
              </div>
            ))}
            <p className="text-gray-700"><b>{t("Stop words: do not show the ad")}:</b> {saved.draft!.negatives.join(" · ")}</p>
            {!made && <p className="text-gray-600">{t("You can change any word after the ad is created, before you switch it on.")}</p>}
          </div>
        </details>
        {!hasAi && !made && <p className="text-sm text-gray-600"><Rich text={t("The texts are simple. With an AI connected they come out livelier: [connect it](/app/assistant), Gemini lets you begin for free, then press “Correct” above and prepare the ad again.")} /></p>}
      </div>
    </Card>
  );

  return (
    <Shell t={t} at={AT[step]} title={t(step === "on" ? "Your ad is on" : "Let's launch your first ad")}>
      <AutoRefresh active={made?.status === "creating"} everyMs={5000} />
      {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
      {sp.connected && step === "create" && <Notice tone="green">{t("Google Ads is connected.")}</Notice>}

      {step === "on" ? (
        <>
          <Notice tone="green">{t("Google checks new ads first, usually within a day. Then people start to see it. You do not need to do anything now.")}</Notice>
          <Placements posts={[]} campaigns={made ? [made] : []} manage tz={company.timezone} back="/app/start" company={company.id} />
          <Card title={t("What helps next")}>
            <ul className="divide-y divide-gray-100">
              {[
                { href: "/app/leads", title: tk("See every request and call"), why: tk("Put the link to your request page into Instagram and Google Maps, it is free.") },
                { href: "/app/weekly", title: tk("Get the results of the week on your phone"), why: tk("Every Monday: how much was spent, what it brought and one thing to do.") },
                { href: "/app/audience", title: tk("Show the ad in Facebook and Instagram"), why: tk("The texts are prepared the same way; you need one photo or video.") },
                { href: "/app/connections", title: tk("Connect your numbers"), why: tk("Visits, calls and money in one place.") },
              ].map((x) => (
                <li key={x.href}><a href={x.href} className="flex min-h-14 items-center justify-between gap-3 py-3 hover:bg-gray-50"><span><b className="block text-base text-gray-900">{t(x.title)}</b><span className="text-[15px] text-gray-600">{t(x.why)}</span></span><span aria-hidden className="text-xl text-gray-400">›</span></a></li>
              ))}
            </ul>
          </Card>
          <LinkButton href="/app">{t("Open my business")}</LinkButton>
        </>
      ) : made ? (
        <>
          {summary && <div className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">{summary}</div>}
          <Card title={t(made.status === "creating" ? "Google is building the ad, a minute or two" : made.status === "failed" ? "The ad was not built" : "Last step: check and switch on")}>
            <div className="space-y-4">
              {(f.unknown?.length ?? 0) > 0 && <p className="text-[15px] text-amber-800">{t("Google does not know these places, so they were left out: {list}.", { list: f.unknown!.join("; ") })}</p>}
              {made.status === "paused" && <p className="text-[15px] text-gray-700">{t("Check that every promise in the texts is true. Press “Switch on” when you are ready: from then on Google takes money for clicks, up to the amount you chose.")}</p>}
              <Placements posts={[]} campaigns={[made]} manage tz={company.timezone} back="/app/start" company={company.id} />
            </div>
          </Card>
          {ad}
          <Later t={t} />
        </>
      ) : (
        <EditStart facts={f} hasAi={hasAi} summary={summary} open={step === "ad"}>
          {ad}
          {step === "connect" && (
            <Card title={t("Now connect your Google Ads")}>
              <div className="space-y-4 text-[15px] text-gray-700" data-testid="start-connect">
                {!ready ? (
                  <p>{admin ? <Rich text={t("{name} is not switched on for the platform yet: [switch it on once]({link}).", { name: "Google Ads", link: "/app/platform#google-ads" })} /> : t("Google Ads is not switched on yet. The platform team will do it.")}</p>
                ) : (
                  <>
                    <p>{accounts.length > 0 ? t("The Google Ads sign-in expired. Connect it again and come back here.") : t("The ad runs from your own account, and you pay Google directly. Sign in, press Allow, and you come back here. Nothing is spent until you switch the ad on.")}</p>
                    <a href={`/api/studio/oauth/google_ads/start?company=${company.id}&back=${BACK_TO_START}`} className="inline-flex min-h-12 items-center rounded-xl bg-brand-600 px-5 py-2 text-base font-semibold text-white hover:bg-brand-700" data-testid="start-google">{t("Connect Google Ads")}</a>
                    <p className="text-sm text-gray-600">{t("If Google says the app is not verified, press Advanced → Continue.")}</p>
                    <details className="rounded-xl border border-gray-200 px-4">
                      <summary className="flex min-h-11 cursor-pointer items-center font-medium text-gray-800">{t("I have no Google Ads yet")}</summary>
                      <ol className="list-decimal space-y-1.5 pb-4 pl-5">
                        <li><Rich text={t("Open [ads.google.com](https://ads.google.com) and sign in with your Google account.")} /></li>
                        <li>{t("Write the name of your business and the address of the site.")}</li>
                        <li>{t("Google will offer to make a campaign. You do not need it: look for the choice to create an account without a campaign. The platform makes the ad itself.")}</li>
                        <li>{t("Choose the country, currency and time zone with care: they are hard to change later. Add a card.")}</li>
                        <li>{t("Come back to this page and press “Connect Google Ads”.")}</li>
                      </ol>
                    </details>
                  </>
                )}
              </div>
            </Card>
          )}
          {step === "create" && (
            <Card title={t("Choose the budget")}>
              <MakeAd accounts={usable.map((a) => ({ id: a.id, name: a.name, externalId: a.external_id, currency: typeof a.details.currency === "string" ? a.details.currency : null }))} trade={saved.draft?.trade ?? tradeOf(f)} goal={goal} />
            </Card>
          )}
          <Later t={t} />
        </EditStart>
      )}
    </Shell>
  );
}

/** The launch can wait: everything prepared stays. */
function Later({ t }: { t: (s: string) => string }) {
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
      <LinkButton href="/app" variant="secondary">{t("Later, open my business")}</LinkButton>
      <span className="text-sm text-gray-600">{t("Everything prepared here stays.")}</span>
      <form action={leaveStartAction}><button className="min-h-11 text-sm font-medium text-gray-600 underline">{t("I do not need ads, do not remind me")}</button></form>
    </div>
  );
}

function Shell({ t, at, title, text, children }: { t: (s: string, v?: Record<string, string | number>) => string; at: number; title: string; text?: string; children: ReactNode }) {
  return (
    <div className="mx-auto max-w-2xl space-y-5" data-testid="start-page">
      <div className="space-y-2">
        <h1 className="text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{title}</h1>
        {text && <p className="text-base text-gray-700">{text}</p>}
      </div>
      <ol className="grid grid-cols-4 gap-2" aria-label={t("Steps")} data-testid="start-steps">
        {STEPS.map((s, i) => (
          <li key={s} aria-current={i === at ? "step" : undefined} className={`border-t-4 pt-2 text-sm leading-tight ${i < at ? "border-green-600 text-gray-700" : i === at ? "border-brand-600 font-semibold text-gray-900" : "border-gray-200 text-gray-500"}`}>
            {i < at && <span aria-hidden>✓ </span>}{t(s)}
          </li>
        ))}
      </ol>
      {children}
    </div>
  );
}
