// X (Twitter) data: one row per account and day, everything always on. Source: X API v2 post analytics.

import type { Ga4Group } from "./ga4Catalog";

/** Column in our table ← field of X's post analytics (several are added up). */
export const X_METRICS: Record<string, string[]> = {
  views: ["impressions"],
  interactions: ["engagements"],
  link_clicks: ["url_clicks"],
  profile_visits: ["user_profile_clicks"],
  likes: ["likes"],
  replies: ["replies"],
  reposts: ["retweets", "quote_tweets"],
  bookmarks: ["bookmarks"],
  new_followers: ["follows"],
};

export const X_GROUPS: Ga4Group[] = [
  {
    id: "core",
    core: true,
    title: "Day and X account (views, clicks, followers)",
    summary: "What your posts on X brought per day. Always on.",
    dimensions: [
      { name: "date", description: "Day, UTC (as X counts it)." },
      { name: "campaign_id", description: "X account ID." },
      { name: "campaign_name", description: "X account name." },
    ],
    metrics: [
      { name: "views", description: "How many times your posts were shown." },
      { name: "interactions", description: "Likes, replies, reposts, clicks and other actions with your posts." },
      { name: "link_clicks", description: "Clicks on links in your posts." },
      { name: "profile_visits", description: "People who opened your profile from a post." },
      { name: "likes", description: "Likes." },
      { name: "replies", description: "Replies." },
      { name: "reposts", description: "Reposts and quotes." },
      { name: "bookmarks", description: "Bookmarks." },
      { name: "new_followers", description: "People who followed you from a post." },
      { name: "followers", description: "Followers in total when the data was loaded (last day of the load only)." },
    ],
  },
];
