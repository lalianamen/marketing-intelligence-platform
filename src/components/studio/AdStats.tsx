import { getPool } from "@/server/db";
import { getT } from "@/server/i18n";
import type { CampaignItem } from "@/server/studio/data";
import { StudioError } from "@/server/studio/http";
import { campaignStats } from "@/server/studio/metaForm";
import { adOptionsFromStored, META_EVENTS } from "@/lib/studio/adOptions";
import { fmtInt, fmtMoney } from "@/lib/format";
import { tk } from "@/lib/i18n";
import type { CampaignGoal } from "@/lib/studio/platforms";

const RESULT: Partial<Record<CampaignGoal, string>> = {
  calls: tk("Calls"),
  messages: tk("Conversations"),
  leads: tk("Requests"),
  engagement: tk("Reactions, comments and clicks"),
  video_views: tk("Video views (15 seconds or to the end)"),
};

/** What one Facebook/Instagram ad has brought so far, straight from Meta. */
export async function AdStats({ company, c }: { company: string; c: CampaignItem }) {
  const t = await getT();
  if (!c.campaign_ref) return null;
  let s;
  try {
    s = await campaignStats(getPool(), company, { ...c, campaign_ref: c.campaign_ref });
  } catch (err) {
    if (!(err instanceof StudioError)) throw err;
    return <p className="text-xs text-gray-500">{t("Meta did not give the numbers right now: {why}", { why: err.message })}</p>;
  }
  const goal = c.goal as CampaignGoal;
  const resultName = goal === "conversions" ? META_EVENTS[adOptionsFromStored(c.options).event] : RESULT[goal];
  const each = (n: number) => (n > 0 ? fmtMoney(s.spend / n, c.currency) : "—");
  const cells: [string, string][] = [
    [t("Spent"), fmtMoney(s.spend, c.currency)],
    [t("People saw it"), fmtInt(s.reach)],
    [t("Link clicks"), fmtInt(s.clicks)],
    [t("Price of a click"), each(s.clicks)],
    ...(s.results !== null && resultName ? ([[t(resultName), fmtInt(s.results)], [t("Price of a result"), each(s.results)]] as [string, string][]) : []),
  ];
  return (
    <div className="space-y-2" data-testid="ad-stats">
      {s.review === "in_review" && <p className="text-xs text-amber-800">{t("Meta is still checking this ad. Usually it takes up to a day.")}</p>}
      {s.review === "rejected" && <p className="text-xs text-red-700">{t("Meta rejected this ad.")} {s.reason}</p>}
      {s.impressions > 0 ? (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg bg-gray-50 p-3 sm:grid-cols-3 lg:grid-cols-6">
          {cells.map(([k, v]) => (
            <div key={k}>
              <dt className="text-xs text-gray-500">{k}</dt>
              <dd className="font-semibold text-gray-900">{v}</dd>
            </div>
          ))}
        </dl>
      ) : (
        c.status === "active" && !s.review && <p className="text-xs text-gray-500">{t("No impressions yet. The numbers appear here once the ad starts showing.")}</p>
      )}
    </div>
  );
}
