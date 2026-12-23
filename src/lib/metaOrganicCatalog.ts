// Facebook Page and Instagram (organic) data: one row per account and day, everything always on.
// Sources: Page Insights and Instagram account insights (Meta Graph API). Totals only: no names,
// no comments, no messages.

import type { Ga4Group } from "./ga4Catalog";

/** Column in our table ← Page Insights metric (period=day). Metrics Meta removed in June 2026 are not here. */
export const PAGE_METRICS: Record<string, string> = {
  views: "page_media_view",
  viewers: "page_total_media_view_unique",
  page_visits: "page_views_total",
  interactions: "page_post_engagements",
  video_views: "page_video_views",
  contact_clicks: "page_total_actions",
  new_followers: "page_daily_follows_unique",
  lost_followers: "page_daily_unfollows_unique",
  followers: "page_follows",
};

/** Column in our table ← Instagram account insight (period=day, metric_type=total_value). */
export const IG_METRICS: Record<string, string> = {
  views: "views",
  viewers: "reach",
  engaged_people: "accounts_engaged",
  interactions: "total_interactions",
  likes: "likes",
  comments: "comments",
  saves: "saves",
  shares: "shares",
  contact_clicks: "profile_links_taps",
};

export const FACEBOOK_PAGE_GROUPS: Ga4Group[] = [
  {
    id: "core",
    core: true,
    title: "Day and Facebook Page (views, people, followers)",
    summary: "What your Page's posts and the Page itself brought per day, without ads reports. Always on.",
    dimensions: [
      { name: "date", description: "Day, Pacific Time (as Meta counts it)." },
      { name: "campaign_id", description: "Page ID." },
      { name: "campaign_name", description: "Page name." },
    ],
    metrics: [
      { name: "views", description: "How many times the Page's posts, videos and stories were shown." },
      { name: "viewers", description: "People who saw them that day (do not add days up: the same person can come back)." },
      { name: "page_visits", description: "Visits to the Page itself." },
      { name: "interactions", description: "Reactions, comments, shares and clicks on posts." },
      { name: "video_views", description: "Video views of 3 seconds or longer." },
      { name: "contact_clicks", description: "Clicks on the Page's button and contact details." },
      { name: "new_followers", description: "New followers." },
      { name: "lost_followers", description: "People who stopped following." },
      { name: "followers", description: "Followers in total on that day." },
    ],
  },
];

export const INSTAGRAM_GROUPS: Ga4Group[] = [
  {
    id: "core",
    core: true,
    title: "Day and Instagram account (views, people, followers)",
    summary: "What your Instagram posts, reels, stories and profile brought per day. Always on.",
    dimensions: [
      { name: "date", description: "Day, Pacific Time (as Meta counts it)." },
      { name: "campaign_id", description: "Instagram account ID." },
      { name: "campaign_name", description: "Instagram account name." },
    ],
    metrics: [
      { name: "views", description: "How many times your posts, reels and stories were shown." },
      { name: "viewers", description: "People who saw them that day (do not add days up: the same person can come back)." },
      { name: "engaged_people", description: "People who liked, commented, saved, shared or replied." },
      { name: "interactions", description: "Likes, comments, saves, shares and replies together." },
      { name: "likes", description: "Likes." },
      { name: "comments", description: "Comments." },
      { name: "saves", description: "Saves." },
      { name: "shares", description: "Shares." },
      { name: "contact_clicks", description: "Taps on call, email, directions and other profile buttons." },
      { name: "new_followers", description: "New followers (Meta reports it from 100 followers up)." },
      { name: "lost_followers", description: "People who stopped following." },
      { name: "followers", description: "Followers in total when the data was loaded (last day of the load only)." },
    ],
  },
];
