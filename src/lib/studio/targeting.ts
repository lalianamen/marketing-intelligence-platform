import { tk } from "../i18n";
import { isAreaId, type AreaId, type CampaignGoal } from "./platforms";

/**
 * Fine ad settings chosen once in "Place" and translated for each ad platform when the campaign
 * is built. Everything has a safe default, so the form works without opening "More".
 */

export type AdPlatform = "meta_ads" | "tiktok_ads" | "google_ads";
export type Gender = "all" | "male" | "female";
export type Devices = "all" | "mobile" | "desktop";
export type BudgetType = "daily" | "total";

/** A place typed by the person: a city, ZIP code, state or country. Looked up on each platform when building. */
export interface PlaceQuery {
  q: string;
}

export interface Targeting {
  /** A ready preset, or "custom" = the typed places. */
  area: AreaId | "custom";
  places: PlaceQuery[];
  /** Miles around a city or the preset centre (Meta). */
  radiusMiles: number;
  ageMin: number;
  /** 65 = 65 and older. */
  ageMax: number;
  gender: Gender;
  languages: LanguageCode[];
  devices: Devices;
  /** Empty = automatic placements (recommended). */
  placements: PlacementId[];
  /** Show only on these days and hours (account's time zone); null = all the time. */
  schedule: Schedule | null;
}

export interface Schedule {
  /** 0 = Sunday … 6 = Saturday. */
  days: number[];
  /** 0–23. */
  fromHour: number;
  /** 1–24, after fromHour. */
  toHour: number;
}

export const WEEKDAYS: [number, string][] = [
  [1, tk("Mon")],
  [2, tk("Tue")],
  [3, tk("Wed")],
  [4, tk("Thu")],
  [5, tk("Fri")],
  [6, tk("Sat")],
  [0, tk("Sun")],
];

export const AGE_MIN = 13;
export const AGE_MAX = 65;
export const MAX_PLACES = 50;

export const DEFAULT_TARGETING: Targeting = {
  area: "la_radius",
  places: [],
  radiusMiles: 15,
  ageMin: 18,
  ageMax: 65,
  gender: "all",
  languages: [],
  devices: "all",
  placements: [],
  schedule: null,
};

// ---------------------------------------------------------------------------
// Languages: our code → how each platform names it (looked up by name/code when building).
// ---------------------------------------------------------------------------

export const LANGUAGES = {
  en: { label: tk("English"), meta: "English (All)", google: "en", tiktok: "en" },
  es: { label: tk("Spanish"), meta: "Spanish (All)", google: "es", tiktok: "es" },
  ru: { label: tk("Russian"), meta: "Russian", google: "ru", tiktok: "ru" },
  hy: { label: tk("Armenian"), meta: "Armenian", google: "hy", tiktok: "hy" },
  zh: { label: tk("Chinese"), meta: "Chinese (All)", google: "zh_CN", tiktok: "zh" },
  ko: { label: tk("Korean"), meta: "Korean", google: "ko", tiktok: "ko" },
  tl: { label: tk("Tagalog / Filipino"), meta: "Filipino", google: "tl", tiktok: "tl" },
  vi: { label: tk("Vietnamese"), meta: "Vietnamese", google: "vi", tiktok: "vi" },
  fa: { label: tk("Persian"), meta: "Persian", google: "fa", tiktok: "fa" },
  ar: { label: tk("Arabic"), meta: "Arabic", google: "ar", tiktok: "ar" },
  ja: { label: tk("Japanese"), meta: "Japanese", google: "ja", tiktok: "ja" },
  hi: { label: tk("Hindi"), meta: "Hindi", google: "hi", tiktok: "hi" },
  fr: { label: tk("French"), meta: "French (All)", google: "fr", tiktok: "fr" },
  de: { label: tk("German"), meta: "German", google: "de", tiktok: "de" },
  pt: { label: tk("Portuguese"), meta: "Portuguese (All)", google: "pt", tiktok: "pt" },
  uk: { label: tk("Ukrainian"), meta: "Ukrainian", google: "uk", tiktok: "uk" },
} as const;
export type LanguageCode = keyof typeof LANGUAGES;
export const LANGUAGE_CODES = Object.keys(LANGUAGES) as LanguageCode[];
const isLanguage = (v: string): v is LanguageCode => v in LANGUAGES;

// ---------------------------------------------------------------------------
// Placements: where the ad appears. Each belongs to one platform.
// ---------------------------------------------------------------------------

export const PLACEMENTS = {
  fb_feed: { platform: "meta_ads", label: tk("Facebook feed") },
  fb_stories: { platform: "meta_ads", label: tk("Facebook Stories") },
  fb_reels: { platform: "meta_ads", label: tk("Facebook Reels") },
  fb_video: { platform: "meta_ads", label: tk("Facebook video feeds") },
  fb_marketplace: { platform: "meta_ads", label: tk("Facebook Marketplace") },
  fb_search: { platform: "meta_ads", label: tk("Facebook search") },
  ig_feed: { platform: "meta_ads", label: tk("Instagram feed") },
  ig_stories: { platform: "meta_ads", label: tk("Instagram Stories") },
  ig_reels: { platform: "meta_ads", label: tk("Instagram Reels") },
  threads: { platform: "meta_ads", label: tk("Threads") },
  audience_network: { platform: "meta_ads", label: tk("Partner apps (Audience Network)") },
  tiktok: { platform: "tiktok_ads", label: tk("TikTok") },
  pangle: { platform: "tiktok_ads", label: tk("Pangle (partner apps)") },
  global_app_bundle: { platform: "tiktok_ads", label: tk("Global App Bundle") },
  yt_instream: { platform: "google_ads", label: tk("YouTube before/inside videos") },
  yt_infeed: { platform: "google_ads", label: tk("YouTube feed and search") },
  yt_shorts: { platform: "google_ads", label: tk("YouTube Shorts") },
  discover: { platform: "google_ads", label: tk("Google Discover (feed of articles in the Google app on a phone)") },
  gmail: { platform: "google_ads", label: tk("Gmail") },
  display: { platform: "google_ads", label: tk("Websites and apps (Display)") },
  maps: { platform: "google_ads", label: tk("Google Maps") },
} as const satisfies Record<string, { platform: AdPlatform; label: string }>;
export type PlacementId = keyof typeof PLACEMENTS;
export const PLACEMENT_IDS = Object.keys(PLACEMENTS) as PlacementId[];
const isPlacement = (v: string): v is PlacementId => v in PLACEMENTS;
export const placementsFor = (p: AdPlatform, list: PlacementId[]) => list.filter((id) => PLACEMENTS[id]?.platform === p);
/** "Only Facebook" / "Only Instagram" as placements. */
export const META_ONLY: Record<"facebook" | "instagram", PlacementId[]> = {
  facebook: ["fb_feed", "fb_stories", "fb_reels", "fb_video", "fb_marketplace", "fb_search"],
  instagram: ["ig_feed", "ig_stories", "ig_reels"],
};
/** Which choice of the form a saved list stands for. */
export function placementMode(list: PlacementId[]): "auto" | "facebook" | "instagram" | "choose" {
  if (list.length === 0) return "auto";
  const same = (x: PlacementId[]) => x.length === list.length && x.every((id) => list.includes(id));
  return same(META_ONLY.facebook) ? "facebook" : same(META_ONLY.instagram) ? "instagram" : "choose";
}

// ---------------------------------------------------------------------------
// What each platform can do (checked before anything is saved).
// ---------------------------------------------------------------------------

export const GOAL_SUPPORT: Record<CampaignGoal, AdPlatform[]> = {
  traffic: ["meta_ads", "tiktok_ads", "google_ads"],
  calls: ["meta_ads"],
  awareness: ["meta_ads", "tiktok_ads"],
  video_views: ["meta_ads", "tiktok_ads"],
  engagement: ["meta_ads"],
  conversions: ["meta_ads", "google_ads"],
  messages: ["meta_ads"],
  leads: ["meta_ads"],
};

/** Sentences for things a platform cannot do with these settings, or [] when all is fine. */
export function targetingProblems(platform: AdPlatform, label: string, t: Targeting, budgetType: BudgetType, mediaKind: "image" | "video", goal: CampaignGoal): string[] {
  const out: string[] = [];
  if (!GOAL_SUPPORT[goal].includes(platform)) out.push(`${label}: this goal is not available here. Untick it or choose another goal.`);
  if (goal === "video_views" && mediaKind !== "video") out.push(`${label}: video views need a video.`);
  if (platform === "tiktok_ads" && t.devices === "desktop") out.push(`${label}: TikTok shows ads on phones only. Choose "All devices" or "Phones only".`);
  if (platform === "google_ads" && t.ageMin < 18) out.push(`${label}: Google shows these ads by age only from 18. Set the age from 18.`);
  if (platform === "meta_ads" && t.schedule && budgetType === "daily") out.push(`${label}: Meta shows ads at chosen hours only with a budget for the whole period. Choose "for the whole period" or "All the time".`);
  return out;
}

/** TikTok age buckets that overlap the chosen range (null = everyone 18+). */
export function tiktokAgeGroups(min: number, max: number): string[] | null {
  const buckets: [string, number, number][] = [
    ["AGE_13_17", 13, 17],
    ["AGE_18_24", 18, 24],
    ["AGE_25_34", 25, 34],
    ["AGE_35_44", 35, 44],
    ["AGE_45_54", 45, 54],
    ["AGE_55_100", 55, 100],
  ];
  if (min <= 18 && max >= AGE_MAX) return null;
  const hi = max >= AGE_MAX ? 100 : max;
  return buckets.filter(([, a, b]) => b >= min && a <= hi).map(([k]) => k);
}

/** Google knows people's age only in groups: the chosen range is widened to the nearest ones (null = everyone 18+). */
export function googleAges(min: number, max: number): { minAge: number; maxAge?: number } | null {
  if (min <= 18 && max >= AGE_MAX) return null;
  const minAge = [65, 55, 45, 35, 25, 18].find((a) => a <= min) ?? 18;
  const maxAge = max >= AGE_MAX ? undefined : [24, 34, 44, 54, 64].find((a) => a >= max);
  return maxAge ? { minAge, maxAge } : { minAge };
}

/** Meta placement fields. Adds the feeds Meta requires for some positions (e.g. Stories need a feed). */
export function metaPlacementFields(list: PlacementId[], devices: Devices): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (devices !== "all") out.device_platforms = [devices];
  const ids = new Set(placementsFor("meta_ads", list));
  if (ids.size === 0) return out;
  if (["fb_stories", "fb_marketplace", "fb_search", "audience_network"].some((x) => ids.has(x as PlacementId))) ids.add("fb_feed");
  if (ids.has("threads")) ids.add("ig_feed");
  const fb: string[] = [];
  const ig: string[] = [];
  const map: Partial<Record<PlacementId, [string[], string]>> = {
    fb_feed: [fb, "feed"],
    fb_stories: [fb, "story"],
    fb_reels: [fb, "facebook_reels"],
    fb_video: [fb, "video_feeds"],
    fb_marketplace: [fb, "marketplace"],
    fb_search: [fb, "search"],
    ig_feed: [ig, "stream"],
    ig_stories: [ig, "story"],
    ig_reels: [ig, "reels"],
  };
  for (const id of ids) {
    const m = map[id];
    if (m) m[0].push(m[1]);
  }
  const publishers: string[] = [];
  if (fb.length) publishers.push("facebook");
  if (ig.length) publishers.push("instagram");
  if (ids.has("threads")) publishers.push("threads");
  if (ids.has("audience_network")) publishers.push("audience_network");
  out.publisher_platforms = publishers;
  if (fb.length) out.facebook_positions = fb;
  if (ig.length) out.instagram_positions = ig;
  if (ids.has("threads")) out.threads_positions = ["threads_stream"];
  if (ids.has("audience_network")) out.audience_network_positions = ["classic", "rewarded_video"];
  return out;
}

/** TikTok placements (null = automatic). */
export function tiktokPlacements(list: PlacementId[]): string[] | null {
  const ids = placementsFor("tiktok_ads", list);
  if (ids.length === 0) return null;
  const map: Partial<Record<PlacementId, string>> = { tiktok: "PLACEMENT_TIKTOK", pangle: "PLACEMENT_PANGLE", global_app_bundle: "PLACEMENT_GLOBAL_APP_BUNDLE" };
  return ids.map((id) => map[id]!).filter(Boolean);
}

/** Google Demand Gen channel controls (null = all channels). */
export function googleChannels(list: PlacementId[]): Record<string, boolean> | null {
  const ids = new Set(placementsFor("google_ads", list));
  if (ids.size === 0) return null;
  return {
    youtubeInStream: ids.has("yt_instream"),
    youtubeInFeed: ids.has("yt_infeed"),
    youtubeShorts: ids.has("yt_shorts"),
    discover: ids.has("discover"),
    gmail: ids.has("gmail"),
    display: ids.has("display"),
    maps: ids.has("maps"),
  };
}

// ---------------------------------------------------------------------------
// Form → Targeting
// ---------------------------------------------------------------------------

export interface TargetingForm {
  area: string;
  places: string;
  radius: string;
  ageMin: string;
  ageMax: string;
  gender: string;
  languages: string[];
  devices: string;
  placementMode: string;
  placements: string[];
  scheduleMode?: string;
  days?: string[];
  fromHour?: string;
  toHour?: string;
}

/** Reads the form. Returns the settings or a sentence for the person. */
export function parseTargeting(f: TargetingForm): { ok: true; value: Targeting } | { ok: false; error: string } {
  const area = f.area === "custom" ? "custom" : isAreaId(f.area) ? f.area : null;
  if (!area) return { ok: false, error: "Choose where to show the ad." };
  const places = [
    ...new Set(
      f.places
        .split(/[\n;]+/)
        .map((s) => s.replace(/\s+/g, " ").trim())
        .filter(Boolean),
    ),
  ];
  if (area === "custom" && places.length === 0) return { ok: false, error: "Type at least one city, ZIP code, state or country." };
  if (places.length > MAX_PLACES) return { ok: false, error: `At most ${MAX_PLACES} places.` };
  if (places.some((p) => p.length > 80)) return { ok: false, error: "A place name is too long." };
  const radiusMiles = Math.min(50, Math.max(1, Math.round(Number(f.radius || 15) || 15)));
  const ageMin = Math.round(Number(f.ageMin || 18));
  const ageMax = Math.round(Number(f.ageMax || AGE_MAX));
  if (!(ageMin >= AGE_MIN && ageMin <= AGE_MAX && ageMax >= AGE_MIN && ageMax <= AGE_MAX && ageMin <= ageMax)) {
    return { ok: false, error: `Age: from ${AGE_MIN} to ${AGE_MAX}, and "from" not above "to".` };
  }
  const gender: Gender = f.gender === "male" || f.gender === "female" ? f.gender : "all";
  const devices: Devices = f.devices === "mobile" || f.devices === "desktop" ? f.devices : "all";
  const languages = [...new Set(f.languages.filter(isLanguage))];
  const placements =
    f.placementMode === "facebook" || f.placementMode === "instagram" ? [...META_ONLY[f.placementMode]] : f.placementMode === "choose" ? [...new Set(f.placements.filter(isPlacement))] : [];
  if (f.placementMode === "choose" && placements.length === 0) return { ok: false, error: "Tick at least one place to show the ad, or choose Automatic." };
  let schedule: Schedule | null = null;
  if (f.scheduleMode === "hours") {
    const days = [...new Set((f.days ?? []).map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort();
    const fromHour = Math.round(Number(f.fromHour ?? 8));
    const toHour = Math.round(Number(f.toHour ?? 20));
    if (days.length === 0) return { ok: false, error: "Tick the days to show the ad." };
    if (!(fromHour >= 0 && fromHour <= 23 && toHour >= 1 && toHour <= 24 && fromHour < toHour)) return { ok: false, error: "Show time: \"from\" must be before \"to\"." };
    schedule = { days, fromHour, toHour };
  }
  return {
    ok: true,
    value: { area, places: area === "custom" ? places.map((q) => ({ q })) : [], radiusMiles, ageMin, ageMax, gender, languages, devices, placements, schedule },
  };
}

/** Meta ad set schedule (needs a lifetime budget; times in the ad account's time zone). */
export function metaSchedule(s: Schedule): Record<string, unknown>[] {
  return [{ start_minute: s.fromHour * 60, end_minute: s.toHour * 60, days: s.days, timezone_type: "ADVERTISER" }];
}

/** TikTok dayparting: 7 days (Monday first) × 48 half-hours, "1" = show. */
export function tiktokDayparting(s: Schedule): string {
  let out = "";
  for (const day of [1, 2, 3, 4, 5, 6, 0]) {
    for (let slot = 0; slot < 48; slot++) out += s.days.includes(day) && slot >= s.fromHour * 2 && slot < s.toHour * 2 ? "1" : "0";
  }
  return out;
}

/** Google ad schedule rows. */
export function googleSchedule(s: Schedule): { dayOfWeek: string; startHour: number; startMinute: string; endHour: number; endMinute: string }[] {
  const names = ["SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"];
  return s.days.map((d) => ({ dayOfWeek: names[d]!, startHour: s.fromHour, startMinute: "ZERO", endHour: s.toHour, endMinute: "ZERO" }));
}

/** Targeting saved before these settings existed (only a preset area). */
export function targetingFromStored(area: { id?: string; radius_miles?: number } | null, stored: Partial<Targeting> | null): Targeting {
  const base: Targeting = { ...DEFAULT_TARGETING, ...(stored ?? {}) };
  if (!stored || !stored.area) {
    base.area = area?.id && isAreaId(area.id) ? area.id : DEFAULT_TARGETING.area;
    base.radiusMiles = Number(area?.radius_miles ?? 15);
  }
  return base;
}

