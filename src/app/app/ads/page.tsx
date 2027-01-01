import { AppLink } from "@/components/AppLink";
import { TabIcon } from "@/components/AppNav";
import { STATUS_LABEL, STATUS_TONE } from "@/components/studio/StudioTabs";
import { Badge, PageHeader } from "@/components/ui";
import { fmtMoney } from "@/lib/format";
import { tk } from "@/lib/i18n";
import { PLATFORMS } from "@/lib/studio/platforms";
import { adHref } from "@/lib/today";
import { getCompanyContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { getT } from "@/server/i18n";
import { listCampaigns } from "@/server/studio/data";

// Every way to bring customers on one page, asked as "what do you want to do?", and the ads that exist.

const WAYS = [
  { icon: "audience", href: "/app/audience", title: tk("Reach customers"), text: tk("Choose who you need and in which city. Ads for every channel are prepared for you.") },
  { icon: "studio", href: "/app/studio", title: tk("Show a photo or video"), text: tk("Instagram, Facebook, YouTube, TikTok and other places.") },
  { icon: "search", href: "/app/search-ads", title: tk("Appear in search"), text: tk("An ad for people who are looking for you in Google, Bing and Yelp.") },
  { icon: "telegram", href: "/app/telegram", title: tk("Write in Telegram"), text: tk("An ad in your channel and in other groups.") },
] as const;
const SHOW = 10;
/** What runs or needs a look comes first. */
const ORDER: Record<string, number> = { failed: 0, active: 1, creating: 2, paused: 3, ended: 4 };

export default async function AdsPage() {
  const ctx = await getCompanyContext("studio");
  const [t, all] = await Promise.all([getT(), listCampaigns(getPool(), ctx.company.id)]);
  const ads = [...all].sort((a, b) => (ORDER[a.status] ?? 5) - (ORDER[b.status] ?? 5)).slice(0, SHOW);
  return (
    <div className="space-y-6">
      <PageHeader title={t("Ads")} subtitle={t("What do you want to do?")} />
      <ul className="grid gap-4 md:grid-cols-2" data-testid="ad-ways">
        {WAYS.map((w) => (
          <li key={w.href}>
            <AppLink href={w.href} className="flex h-full items-start gap-4 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm transition hover:border-brand-400 hover:shadow-md md:flex-col md:gap-3 md:p-6">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700"><TabIcon tab={w.icon} className="h-6 w-6" /></span>
              <span>
                <span className="block text-xl font-bold text-gray-900">{t(w.title)}</span>
                <span className="mt-1 block text-base text-gray-600">{t(w.text)}</span>
              </span>
            </AppLink>
          </li>
        ))}
      </ul>
      {ads.length > 0 && (
        <section data-testid="my-ads">
          <h2 className="text-xl font-bold text-gray-900">{t("Your ads")}</h2>
          <ul className="mt-3 divide-y divide-gray-100 rounded-2xl border border-gray-200 bg-white shadow-sm">
            {ads.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 p-4 sm:flex-nowrap sm:px-5">
                <div className="min-w-0 flex-1 basis-56 break-words">
                  <p className="text-[17px] font-bold text-gray-900">{c.name}</p>
                  <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[15px] text-gray-600">
                    <Badge tone={STATUS_TONE[c.status] ?? "gray"}>{t(STATUS_LABEL[c.status] ?? c.status)}</Badge>
                    {c.search ? `${t("Search ads")}, ${c.platform === "microsoft_ads" ? "Bing" : "Google"}` : (PLATFORMS[c.platform as keyof typeof PLATFORMS]?.label ?? c.platform)} · {t(c.budget_type === "total" ? "{money} in total" : "{money} a day", { money: fmtMoney(Number(c.daily_budget), c.currency).replace(/\.00$/, "") })}
                  </p>
                </div>
                <AppLink href={adHref(c)} className="inline-flex min-h-12 w-full shrink-0 items-center justify-center rounded-xl bg-white px-5 text-base font-semibold text-gray-900 ring-1 ring-gray-300 hover:bg-gray-50 sm:w-auto sm:min-w-32">{t("Open")}</AppLink>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
