// Ad Studio: what each platform takes. Shared by the pages and the server (no secrets here).

export type StudioPlatform = "facebook_page" | "instagram" | "tiktok" | "youtube" | "google_business" | "x_twitter" | "meta_ads" | "tiktok_ads" | "google_ads" | "microsoft_ads";
export type MediaKind = "image" | "video";
export type CampaignGoal = "traffic" | "awareness" | "calls" | "video_views" | "engagement" | "conversions" | "messages" | "leads";

export const PUBLISH_PLATFORMS = ["facebook_page", "instagram", "tiktok", "youtube", "google_business", "x_twitter"] as const;
/** Ads made from a file of the library. Search ads (Google, Bing) are words only and have their own page. */
export const AD_PLATFORMS = ["meta_ads", "tiktok_ads", "google_ads"] as const;

export interface PlatformInfo {
  label: string;
  /** Which sign-in brings this account in. */
  provider: "meta" | "tiktok" | "google" | "tiktok_ads" | "x_twitter" | "microsoft_ads";
  /** What can be posted, as one post. */
  accepts: { images: { min: number; max: number } | null; video: boolean; mixed: boolean };
  maxCaption: number;
  note?: string;
}

export const PLATFORMS: Record<StudioPlatform, PlatformInfo> = {
  facebook_page: {
    label: "Facebook Page",
    provider: "meta",
    accepts: { images: { min: 1, max: 10 }, video: true, mixed: false },
    maxCaption: 5000,
  },
  instagram: {
    label: "Instagram",
    provider: "meta",
    accepts: { images: { min: 1, max: 10 }, video: true, mixed: true },
    maxCaption: 2200,
    note: "Professional (Business or Creator) account linked to a Facebook Page. Up to 100 posts a day. One video is posted as a Reel; several files as a carousel.",
  },
  tiktok: {
    label: "TikTok",
    provider: "tiktok",
    accepts: { images: { min: 1, max: 35 }, video: true, mixed: false },
    maxCaption: 2200,
    note: "Until TikTok approves the app, posts are visible only to you (private).",
  },
  youtube: {
    label: "YouTube",
    provider: "google",
    accepts: { images: null, video: true, mixed: false },
    maxCaption: 5000,
    note: "Videos only. Needs a title.",
  },
  google_business: {
    label: "Google Business Profile",
    provider: "google",
    accepts: { images: { min: 1, max: 1 }, video: true, mixed: false },
    maxCaption: 1500,
    note: "New photos and videos appear after Google's check, usually within 1–2 days.",
  },
  x_twitter: {
    label: "X (Twitter)",
    provider: "x_twitter",
    accepts: { images: { min: 1, max: 4 }, video: true, mixed: false },
    // Counted the way X counts (src/lib/studio/xText.ts), not by plain length.
    maxCaption: 280,
    note: "Up to 280 characters; any link counts as 23. A video up to 20 minutes.",
  },
  meta_ads: {
    label: "Meta ads (Facebook + Instagram)",
    provider: "meta",
    accepts: { images: { min: 1, max: 1 }, video: true, mixed: false },
    maxCaption: 2000,
  },
  tiktok_ads: {
    label: "TikTok ads",
    provider: "tiktok_ads",
    accepts: { images: null, video: true, mixed: false },
    maxCaption: 100,
    note: "Video ads. Your TikTok account must be linked to the ad account (TikTok Ads Manager → Assets → Identities).",
  },
  microsoft_ads: {
    label: "Microsoft Ads (Bing)",
    provider: "microsoft_ads",
    accepts: { images: null, video: false, mixed: false },
    maxCaption: 0,
    note: "Search ads only: words and texts, no pictures or videos.",
  },
  google_ads: {
    label: "Google Ads (YouTube, Gmail, Discover)",
    provider: "google",
    accepts: { images: { min: 1, max: 1 }, video: true, mixed: false },
    maxCaption: 90,
    note: "Shows your picture or video as an ad on YouTube, in Gmail and in Discover (the feed of articles and videos in the Google app on a phone). A video goes to your YouTube channel first: tick YouTube too. Needs a square logo.",
  },
};

export const GOALS: Record<CampaignGoal, { label: string; hint: string }> = {
  traffic: { label: "Visits to my website", hint: "People tap the ad and open your page." },
  conversions: { label: "Sign-ups and purchases on my website", hint: "Meta looks for people who will do this. Needs the Meta pixel on the site." },
  calls: { label: "Phone calls", hint: "People tap the ad and call you (Meta only)." },
  messages: { label: "Messages", hint: "People tap the ad and write to you in Messenger or Instagram." },
  leads: { label: "Requests right in Facebook and Instagram", hint: "People tap the ad and leave their phone in a short form. No website needed." },
  awareness: { label: "Be seen by many people", hint: "Shows the ad to as many people in the area as possible." },
  video_views: { label: "Video views", hint: "Cheapest views of your video (Meta, TikTok). Clicks are not the aim." },
  engagement: { label: "Likes and comments", hint: "People react to the post (Meta)." },
};

/** Calls, chats and request forms happen without a website; the other goals open one. */
export const goalOpensSite = (goal: CampaignGoal) => goal !== "calls" && goal !== "messages" && goal !== "leads";

/**
 * Where the ad is shown. Presets, so nobody types coordinates or platform IDs.
 * Google: geo target constants. TikTok: location IDs (GeoNames IDs). Meta: a radius, or the
 * place looked up with Meta's own location search when the campaign is built (no guessed keys).
 */
export const AREAS = {
  la_radius: { label: "Around Los Angeles (radius)", google: "1013962", tiktok: "5368361", meta: { type: "radius", lat: 34.0522, lng: -118.2437 } },
  los_angeles: { label: "Los Angeles (city)", google: "1013962", tiktok: "5368361", meta: { type: "city", q: "Los Angeles", region: "California" } },
  california: { label: "California", google: "21137", tiktok: "5332921", meta: { type: "region", q: "California" } },
  united_states: { label: "United States", google: "2840", tiktok: "6252001", meta: { type: "country", code: "US" } },
} as const;
export type AreaId = keyof typeof AREAS;
export const AREA_IDS = Object.keys(AREAS) as AreaId[];
export const isAreaId = (v: string): v is AreaId => v in AREAS;

/** What the file itself must be (only Google Business Profile has limits a library file often breaks). */
export function fileProblem(platform: StudioPlatform, f: { kind: MediaKind; size_bytes: number; width: number | null; height: number | null; duration_sec: number | null }): string | null {
  if (platform !== "google_business") return null;
  const side = f.width && f.height ? Math.min(f.width, f.height) : null;
  if (f.kind === "image") return side !== null && side < 250 ? "Google Business Profile: the photo is too small, at least 250×250 is needed." : null;
  if (f.duration_sec !== null && Math.floor(Number(f.duration_sec)) > 30) return "Google Business Profile takes videos up to 30 seconds. Upload a shorter version.";
  if (Number(f.size_bytes) > 75 * 1024 * 1024) return "Google Business Profile takes videos up to 75 MB. Upload a smaller version.";
  if (side !== null && side < 720) return "Google Business Profile needs a video of at least 720p.";
  return null;
}

/** Checks that the chosen files fit the platform. Returns a sentence for the person, or null. */
export function mediaProblem(platform: StudioPlatform, kinds: MediaKind[]): string | null {
  const info = PLATFORMS[platform];
  const videos = kinds.filter((k) => k === "video").length;
  const images = kinds.length - videos;
  if (kinds.length === 0) return "Choose at least one file.";
  if (videos > 0 && !info.accepts.video) return `${info.label} does not take videos here.`;
  if (images > 0 && !info.accepts.images) return `${info.label} takes videos only.`;
  if (videos > 1 && !info.accepts.mixed) return `${info.label}: one video per post.`;
  if (videos > 0 && images > 0 && !info.accepts.mixed) return `${info.label}: post pictures and a video separately.`;
  if (info.accepts.images && images > info.accepts.images.max) return `${info.label}: at most ${info.accepts.images.max} pictures.`;
  if (platform === "instagram" && kinds.length > 10) return "Instagram: at most 10 files in a carousel.";
  return null;
}

export function isStudioPlatform(v: string): v is StudioPlatform {
  return v in PLATFORMS;
}
