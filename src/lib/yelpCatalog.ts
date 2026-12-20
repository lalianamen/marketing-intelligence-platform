// Yelp data a connector collects into ONE table. Source: Yelp Reporting API v3
// (daily reports), which returns every number below for the business in one report,
// so everything is always on (nothing to choose). Yelp counts a day midnight to
// midnight Pacific time; business numbers are ready about 1 PM Pacific the next day
// and do not change afterwards.
//
// Rows of the table: one "Yelp page" row per day (all page numbers plus the day's ad
// totals) and, when the business advertises, one row per ad campaign and day (ad numbers).

import type { Ga4Group } from "./ga4Catalog";

/** Page numbers (organic plus ad-driven), as Yelp names them. */
export const YELP_BUSINESS_METRICS: { name: string; description: string }[] = [
  { name: "num_total_page_views", description: "Views of your Yelp page (computer + phone)." },
  { name: "num_desktop_page_views", description: "Page views on computers." },
  { name: "num_mobile_page_views", description: "Page views on phones." },
  { name: "organic_biz_page_views", description: "Page views not caused by ads." },
  { name: "organic_biz_page_views_percentage", description: "Share of page views not caused by ads, %." },
  { name: "num_desktop_search_appearances", description: "Times the business appeared in Yelp search on computers." },
  { name: "num_mobile_search_appearances", description: "Times the business appeared in Yelp search on phones." },
  { name: "num_calls", description: "Calls started from the Yelp page." },
  { name: "tracking_calls", description: "Calls tracked by Yelp call tracking." },
  { name: "rapc_initiated", description: "\"Request a phone call\" started." },
  { name: "num_messages_to_business", description: "Messages to the business, including Request a Quote." },
  { name: "total_leads", description: "All leads Yelp counted (sum of its lead numbers)." },
  { name: "url_clicks", description: "Clicks to your website." },
  { name: "num_directions_and_map_views", description: "Directions and map views." },
  { name: "num_desktop_cta_clicks", description: "Call-to-action button clicks on computers." },
  { name: "num_mobile_cta_clicks", description: "Call-to-action button clicks on phones." },
  { name: "num_bookmarks", description: "Times the business was bookmarked." },
  { name: "collection_item_added", description: "Times added to a collection (other than bookmarks)." },
  { name: "num_check_ins", description: "Mobile check-ins." },
  { name: "check_in_offer_redemptions", description: "Check-in offers redeemed." },
  { name: "num_user_photos", description: "Photos customers added." },
  { name: "rating", description: "Average star rating (1–5)." },
  { name: "reviews", description: "Number of reviews (not filtered by Yelp)." },
  { name: "reply_rate", description: "Share of messages you replied to, %." },
  { name: "median_response_time_in_sec", description: "Median time to answer a message, seconds." },
  { name: "deals_sold", description: "Deals sold." },
  { name: "online_orders", description: "Online orders." },
  { name: "online_bookings", description: "Online bookings." },
  { name: "waitlist_visit_created", description: "People who joined the Yelp Waitlist." },
  { name: "total_tasks_initiated", description: "Tasks started (ordering, booking, waitlist)." },
  { name: "total_tasks_completed", description: "Tasks completed (ordering, booking, waitlist)." },
  { name: "total_revenue_from_tasks_completed", description: "Revenue from completed tasks." },
];

/** Ad numbers (Yelp Ads, per campaign). ad_cost is stored in money (Yelp sends cents). */
export const YELP_AD_METRICS: { name: string; description: string }[] = [
  { name: "ad_cost", description: "Ad spend, in the account's currency." },
  { name: "billed_impressions", description: "Ad impressions you were billed for." },
  { name: "billed_clicks", description: "Ad clicks you were billed for." },
  { name: "billable_ad_impressions", description: "Times your listing was shown in an ad." },
  { name: "billable_ad_clicks", description: "Clicks on your search ad that led to your page." },
  { name: "ad_click_through_rate", description: "Ad click-through rate." },
  { name: "average_cost_per_click", description: "Average cost per click." },
  { name: "ad_driven_biz_page_views", description: "Page views after seeing or clicking an ad." },
  { name: "ad_driven_biz_page_views_percentage", description: "Share of page views caused by ads, %." },
  { name: "ad_driven_total_leads", description: "Leads caused by ads." },
  { name: "ad_driven_calls", description: "Calls caused by ads." },
  { name: "ad_driven_calls_tracked", description: "Answered calls caused by ads (Yelp call reporting)." },
  { name: "ad_driven_rapc_initiated", description: "\"Request a phone call\" caused by ads." },
  { name: "ad_driven_messages_to_business", description: "Messages / Request a Quote caused by ads." },
  { name: "ad_driven_url_clicks", description: "Clicks to your website caused by ads." },
  { name: "ad_driven_cta_clicks", description: "Call-to-action clicks caused by ads." },
  { name: "ad_driven_directions_and_map_views", description: "Directions and map views caused by ads." },
  { name: "ad_driven_bookmarks", description: "Bookmarks caused by ads." },
  { name: "ad_driven_check_ins", description: "Check-ins caused by ads." },
  { name: "ad_driven_user_photos", description: "Customer photos caused by ads." },
  { name: "ad_driven_deals_sold", description: "Deals sold caused by ads." },
  { name: "ad_driven_online_reservations", description: "Reservations caused by ads." },
  { name: "ad_driven_waitlist_visit_created", description: "Waitlist joins caused by ads." },
  { name: "ad_driven_platform_purchase_made", description: "Partner purchases (food ordering, tickets) caused by ads." },
  { name: "total_ad_driven_tasks_initiated", description: "Tasks started because of ads." },
  { name: "total_ad_driven_tasks_completed", description: "Tasks completed because of ads." },
  { name: "total_revenue_from_ad_driven_tasks_completed", description: "Revenue from tasks completed because of ads." },
];

/** Every metric name the daily report is asked for (Yelp's list, 59 names). */
export const YELP_REPORT_METRICS: string[] = [...YELP_BUSINESS_METRICS, ...YELP_AD_METRICS].map((m) => m.name);

export const YELP_GROUPS: Ga4Group[] = [
  {
    id: "core",
    core: true,
    title: "Day, Yelp page and ads (everything Yelp reports)",
    summary:
      "Page views, search appearances, calls, messages and Request a Quote, leads, website clicks, directions, bookmarks, rating and review count, reply rate, and Yelp Ads spend, impressions, clicks and ad-driven leads per campaign. Always on.",
    dimensions: [
      { name: "date", description: "Day (Yelp counts midnight to midnight Pacific time)." },
      { name: "campaign_id", description: "\"yelp_page\" for the page row, otherwise the Yelp Ads campaign ID." },
      { name: "campaign_name", description: "\"Yelp page\" or the ad campaign's name." },
      { name: "program_type", description: "Yelp Ads program type, e.g. cpc (campaign rows only)." },
      { name: "currency", description: "Currency of the ad money columns." },
    ],
    metrics: [...YELP_BUSINESS_METRICS, ...YELP_AD_METRICS],
  },
];
