// Google Business Profile data a connector collects into ONE table: one row per location and
// day. Source: Business Profile Performance API (daily numbers, Google counts a person once a
// day for views) and the reviews list (only the star rating and date of each review: never the
// reviewer's name or text). Everything is always on (nothing to choose).

import type { Ga4Group } from "./ga4Catalog";

export const GBP_DAILY_METRICS = [
  "BUSINESS_IMPRESSIONS_DESKTOP_MAPS",
  "BUSINESS_IMPRESSIONS_DESKTOP_SEARCH",
  "BUSINESS_IMPRESSIONS_MOBILE_MAPS",
  "BUSINESS_IMPRESSIONS_MOBILE_SEARCH",
  "CALL_CLICKS",
  "WEBSITE_CLICKS",
  "BUSINESS_DIRECTION_REQUESTS",
  "MESSAGING_CLICKS",
  "BUSINESS_BOOKINGS",
] as const;
export type GbpDailyMetric = (typeof GBP_DAILY_METRICS)[number];

/** Column name in the table for each Google metric. */
export const GBP_COLUMN: Record<GbpDailyMetric, string> = {
  BUSINESS_IMPRESSIONS_DESKTOP_MAPS: "views_maps_computer",
  BUSINESS_IMPRESSIONS_DESKTOP_SEARCH: "views_search_computer",
  BUSINESS_IMPRESSIONS_MOBILE_MAPS: "views_maps_phone",
  BUSINESS_IMPRESSIONS_MOBILE_SEARCH: "views_search_phone",
  CALL_CLICKS: "calls",
  WEBSITE_CLICKS: "website_clicks",
  BUSINESS_DIRECTION_REQUESTS: "direction_requests",
  MESSAGING_CLICKS: "message_clicks",
  BUSINESS_BOOKINGS: "bookings",
};

export const GBP_GROUPS: Ga4Group[] = [
  {
    id: "core",
    core: true,
    title: "Day, Google Maps and Search, calls, reviews (everything Google reports)",
    summary: "Views of your profile on Google Maps and Search, calls, website clicks, direction requests, messages, bookings and new reviews, per location and day. Always on.",
    dimensions: [
      { name: "date", description: "Day (the location's time zone)." },
      { name: "campaign_id", description: "Location ID in Google." },
      { name: "campaign_name", description: "Location name." },
    ],
    metrics: [
      { name: "views", description: "Views of the profile on Google Maps and Search, all devices (a person counts once a day)." },
      { name: "views_maps_phone", description: "Views on Google Maps on phones." },
      { name: "views_maps_computer", description: "Views on Google Maps on computers." },
      { name: "views_search_phone", description: "Views in Google Search on phones." },
      { name: "views_search_computer", description: "Views in Google Search on computers." },
      { name: "calls", description: "Taps on the Call button." },
      { name: "website_clicks", description: "Clicks to your website." },
      { name: "direction_requests", description: "Direction requests to your place." },
      { name: "message_clicks", description: "Taps on the message button (for example WhatsApp)." },
      { name: "bookings", description: "Bookings made from the profile (Reserve with Google)." },
      { name: "new_reviews", description: "Reviews written that day." },
      { name: "new_review_stars", description: "Average stars of that day's new reviews (1–5)." },
      { name: "rating", description: "Average rating of all reviews when the data was loaded (last day of the load only)." },
      { name: "total_reviews", description: "Number of reviews when the data was loaded (last day of the load only)." },
    ],
  },
];
