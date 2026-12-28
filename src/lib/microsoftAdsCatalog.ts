// Microsoft Ads (Bing) data: one row per campaign and day, everything always on. Source: the campaign
// performance report of Microsoft Advertising.

import type { Ga4Group } from "./ga4Catalog";

export const MICROSOFT_ADS_GROUPS: Ga4Group[] = [
  {
    id: "core",
    core: true,
    title: "Day and campaign (spend, clicks, conversions)",
    summary: "What your ads on Bing cost and brought per day. Always on.",
    dimensions: [
      { name: "date", description: "Day, in the time zone of the ad account." },
      { name: "campaign_id", description: "Campaign ID." },
      { name: "campaign_name", description: "Campaign name." },
    ],
    metrics: [
      { name: "impressions", description: "How many times the ads were shown." },
      { name: "clicks", description: "Clicks on the ads." },
      { name: "spend", description: "Money spent, in the currency of the ad account." },
      { name: "conversions", description: "Actions on your site that Microsoft counts (needs its tag on the site)." },
      { name: "conversion_value", description: "Value of these actions, if your site reports it." },
    ],
  },
];
