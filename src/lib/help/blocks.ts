import { tk, type TFunction } from "../i18n";
import type { MetricDef } from "../metricCatalog";

/** Dashboard "Add a widget" gallery, by WIDGET_GALLERY key: when it is useful and what must be connected. */
export const WIDGET_HELP: Record<string, string> = {
  custom: tk("For when no ready block fits: compare any numbers, for example calls and ad spend. Needs at least one connector or your own numbers."),
  purchases_by_channel: tk("Shows which channel really brings buyers, so you know where to add budget. Needs Google Analytics with purchases switched on."),
  hero: tk("The main block: were the ads worth it? Needs an ad account and a source of income: Stripe, a store or sales entered by hand."),
  roas: tk("How many dollars came back for each dollar of ads. Above 1 means more came back than was spent, before your other costs."),
  roi: tk("What you earned on top of ad spend, in percent. 100% means every dollar brought itself back and one more."),
  spend: tk("How much all ads cost together. Needs Google Ads, Meta, Yelp or a CSV file."),
  revenue: tk("How much money customers paid. Needs Stripe, a store or sales entered by hand."),
  sales: tk("How many purchases or finished jobs there were. Needs a store, your app or sales entered by hand."),
  leads: tk("How many people contacted you. Needs CallRail, Google Business Profile, Yelp, your app or numbers entered by hand."),
  cpl: tk("What one call or request costs you. The lower, the better the ads work."),
  cps: tk("What one customer costs you in ads. Compare it with what you earn on one sale."),
  spend_vs_revenue: tk("Two columns for each week: spent and received. You see whether income grows together with ads."),
  spend_day: tk("Spending day by day. Helps notice when an ad suddenly spends more than usual."),
  sales_week: tk("Sales week by week, to see growth and slow seasons."),
  visits: tk("How many times people opened your site. Needs Google Analytics (free)."),
  search: tk("How many people came from regular search, without ads. Needs Google Search Console or Bing (free)."),
  sources: tk("All channels in one table, to compare what each costs and brings."),
  map: tk("A map of where your visitors and customers are. Needs Google Analytics or Meta Ads."),
  reach: tk("Shows in which cities you are easy to find in Google and where you are not. Needs a DataForSEO account (from $50)."),
  zones: tk("For businesses that travel to customers: which areas bring work and where to advertise. Works best with Google Ads, CallRail and positions in Google."),
  note: tk("Your own text on the dashboard, for example what was done this month. The client sees it too."),
};

const BLOCK_HELP: Record<string, string> = {
  hero: tk("Left: what you spent on ads. Right: what customers paid in the same period. If the right number is larger, more came back than was spent."),
  goal: tk("How close you are to the goal you set for this period."),
  note: tk("Text written by the person who runs this dashboard."),
  sources: tk("Each row is a channel: what was spent there, how many people contacted you and how much money came."),
  map: tk("The larger the circle, the more visitors, leads or buyers are there. Choose what to show above the map."),
  reach: tk("Green: you are at the top of Google there. Red: people there hardly see you."),
  zones: tk("Each city shows ads, leads, calls and your place in Google together, with advice on what to do there."),
  overview: tk("The main totals of the period."),
  journey: tk("Where people first saw you and where they came from when they bought. The first contact and the purchase are often in different channels."),
  channels: tk("What each channel cost and what it sold: spent, bought, paid, profit. Facebook, Instagram and Google Ads are separate lines."),
};

/** A metric's explanation in the interface language ("Money spent on ads (gads.spend + …)" loses its technical part). */
export function metricHelp(m: Pick<MetricDef, "description">, t: TFunction): string {
  const plain = m.description.replace(/ \([a-z0-9_.+ ]+\)$/, "");
  const text = t(plain);
  return /[.!?)]$/.test(text) ? text : `${text}.`;
}

/** What a dashboard or analytics block shows: a ready text, or what each of its numbers means. */
export function blockHelp(b: { type: string; chart: string; series: { expr: string; label?: string }[] }, catalog: Map<string, MetricDef>, t: TFunction): string {
  const ready = BLOCK_HELP[b.type] ?? BLOCK_HELP[b.chart];
  if (ready) return t(ready);
  return b.series
    .map((s) => {
      const m = catalog.get(s.expr);
      return m ? `${s.label || t(m.label)}: ${metricHelp(m, t)}` : s.label ? `${s.label}: ${s.expr}` : "";
    })
    .filter(Boolean)
    .join("\n");
}
