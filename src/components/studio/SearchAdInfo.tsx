import { Suspense } from "react";
import { getPool } from "@/server/db";
import { getT } from "@/server/i18n";
import { aboutBing } from "@/lib/i18n";
import type { CampaignItem } from "@/server/studio/data";
import { StudioError } from "@/server/studio/http";
import { searchCampaignStats } from "@/server/studio/searchAds";
import { AGE_GROUPS, fineOf, INCOME_GROUPS, narrowsPeople } from "@/lib/studio/searchFine";
import { fmtInt, fmtMoney } from "@/lib/format";

const words = async (c: CampaignItem) => (c.platform === "microsoft_ads" ? aboutBing(await getT()) : getT());

/** A search ad in the list: its numbers from Google or Bing and, on a tap, its words and texts. */
export async function SearchAdInfo({ company, c }: { company: string; c: CampaignItem }) {
  const t = await words(c);
  const plan = c.search!;
  const fine = fineOf(plan);
  const who = [
    ...(fine.ages.length < Object.keys(AGE_GROUPS).length ? [fine.ages.map((a) => AGE_GROUPS[a]).join(", ")] : []),
    ...(fine.gender !== "all" ? [t(fine.gender === "female" ? "Women" : "Men")] : []),
    ...(fine.incomes.length < Object.keys(INCOME_GROUPS).length ? [`${t("Household income")}: ${fine.incomes.map((a) => t(INCOME_GROUPS[a])).join(", ")}`] : []),
    ...(narrowsPeople(fine) && fine.unknown ? [t("and people Google does not know")] : []),
    ...(fine.devices !== "all" ? [t(fine.devices === "mobile" ? "Phones and tablets only" : "Computers only")] : []),
    ...fine.interests.map((i) => i.name),
    ...(fine.fromAfar ? [t("Also those who search for it from elsewhere")] : []),
    ...(fine.partners ? [t("Also show in the search of Google's partner sites")] : []),
  ];
  const list = (title: string, items: string[]) =>
    items.length > 0 && (
      <div>
        <p className="font-medium text-gray-900">{title}</p>
        <p className="text-gray-700">{items.join(" · ")}</p>
      </div>
    );
  return (
    <>
      {c.search_ref && ["active", "paused", "ended"].includes(c.status) && (
        <Suspense fallback={<p className="text-xs text-gray-500">{t("Asking Google for the numbers…")}</p>}>
          <Stats company={company} c={c} />
        </Suspense>
      )}
      {c.skipped && c.skipped.length > 0 && <p className="text-amber-800" data-testid="search-skipped">{t("Microsoft did not take these phrases, the ad works without them: {list}", { list: c.skipped.join("; ") })}</p>}
      <details className="rounded-lg border border-gray-200 px-3 py-2" data-testid="search-words">
        <summary className="cursor-pointer font-medium text-gray-700">{t("Words and texts")}</summary>
        <div className="mt-2 space-y-4">
          {plan.groups.map((g) => (
            <div key={g.name} className="space-y-2">
              <p className="font-semibold text-gray-900">{g.name}</p>
              {list(t("What people type"), g.keywords)}
              {list(t("Headlines"), g.headlines)}
              {list(t("Descriptions"), g.descriptions)}
            </div>
          ))}
          {list(t("Who sees the ad"), who)}
          {list(t("Do not show in these places"), fine.exclude)}
          {list(t("Stop words: do not show the ad"), plan.negatives)}
          {list(t("Short advantages"), plan.callouts)}
          {plan.maxClick !== null && <p className="text-gray-700">{t("The most to pay for one click")}: {fmtMoney(plan.maxClick, c.currency)}</p>}
        </div>
      </details>
    </>
  );
}

async function Stats({ company, c }: { company: string; c: CampaignItem }) {
  const t = await words(c);
  let s;
  try {
    s = await searchCampaignStats(getPool(), company, c);
  } catch (err) {
    if (!(err instanceof StudioError)) throw err;
    return <p className="text-xs text-gray-500">{t("Google did not give the numbers right now: {why}", { why: err.message })}</p>;
  }
  const cells: [string, string][] = [
    [t("Spent"), fmtMoney(s.spend, c.currency)],
    [t("Shown"), fmtInt(s.impressions)],
    [t("Clicks"), fmtInt(s.clicks)],
    [t("Price of a click"), s.clicks > 0 ? fmtMoney(s.spend / s.clicks, c.currency) : "—"],
    ...(s.conversions > 0 ? ([[t("Conversions"), fmtInt(s.conversions)]] as [string, string][]) : []),
  ];
  return (
    <div className="space-y-2" data-testid="search-stats">
      {s.review === "in_review" && <p className="text-xs text-amber-800">{t("Google is still checking the texts. Usually it takes up to a day.")}</p>}
      {s.review === "rejected" && <p className="text-xs text-red-700">{t("Google did not accept some of the texts. Open the ad on Google to see why.")}</p>}
      {s.impressions > 0 ? (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg bg-gray-50 p-3 sm:grid-cols-5">
          {cells.map(([k, v]) => (
            <div key={k}>
              <dt className="text-xs text-gray-500">{k}</dt>
              <dd className="font-semibold text-gray-900">{v}</dd>
            </div>
          ))}
        </dl>
      ) : (
        c.status === "active" && s.review === "ok" && <p className="text-xs text-gray-500">{t("No impressions yet. The numbers appear here once the ad starts showing.")}</p>
      )}
    </div>
  );
}
