import type { OwnPrice } from "../../lib/studio/clickPrice";
import type { SearchGroup, SearchPlan } from "../../lib/studio/searchAds";
import { excludedPeople, fineOf } from "../../lib/studio/searchFine";
import { AREAS } from "../../lib/studio/platforms";
import { googleSchedule } from "../../lib/studio/targeting";
import { adsHeaders, adsIds, adsSearch, checkAdsAccount, googlePlaceIds, googlePlaces, googleStudioError, googleTargetIds, micros, type GoogleAdsCfg, type GoogleCircle, type GoogleDates, type GoogleTargetIds } from "./google";
import { requestJson, StudioError, type FetchLike } from "./http";
import type { CampaignJob, StepResult } from "./types";

// Google Search ads: one atomic mutate (budget, campaign PAUSED, place, hours, stop words, call button,
// short advantages, and per group its keywords and one responsive search ad). All or nothing.
// The Display network and AI Max stay off (partner sites too, unless ticked), so money goes only to the
// words the person checked. No language criterion: Google refuses it on search campaigns
// from January 2027; the language of the words does the job.

/** Google puts the phrase of the ad into the link, so the site can tell which phrase brought a person. */
export const WORD_SUFFIX = "utm_term={keyword}";
/** The person's own utm_term in the address stays as it is. */
export const countsWords = (link: string | null) => Boolean(link) && !/[?&]utm_term=/i.test(link!);

export const SCREENS_OFF = { all: [], mobile: ["DESKTOP"], desktop: ["MOBILE", "TABLET"] } as const;

/** The two-letter country and the number as Google wants them. */
export function callNumber(phone: string): { countryCode: string; phoneNumber: string } {
  // Only US numbers are typed without a country code here; others are left to Google to check.
  if (/^\+1\d{10}$/.test(phone)) return { countryCode: "US", phoneNumber: phone.slice(2) };
  throw new StudioError("invalid", "google ads: the call button works with US phone numbers for now, e.g. +1 213 555 0100");
}

/** Interests narrow the ad to those people; without them everybody in the place sees it. */
export const onlyThese = (interests: unknown[]) => ({ targetRestrictions: [{ targetingDimension: "AUDIENCE", bidOnly: interests.length === 0 }] });

export const searchAdTexts = (g: Pick<SearchGroup, "headlines" | "descriptions">) => ({ headlines: g.headlines.map((text) => ({ text })), descriptions: g.descriptions.map((text) => ({ text })) });

/** One new group: who sees it, its words and its ad. */
export function groupOperations(cid: string, campaign: string, adGroup: string, g: SearchGroup, plan: SearchPlan, link: string): unknown[] {
  const fine = fineOf(plan);
  return [
    { adGroupOperation: { create: { resourceName: adGroup, name: g.name, campaign, status: "ENABLED", type: "SEARCH_STANDARD", ...(fine.interests.length ? { targetingSetting: onlyThese(fine.interests) } : {}) } } },
    ...excludedPeople(fine).map((who) => ({ adGroupCriterionOperation: { create: { adGroup, negative: true, ...who } } })),
    ...fine.interests.map((i) => ({ adGroupCriterionOperation: { create: { adGroup, status: "ENABLED", userInterest: { userInterestCategory: `customers/${cid}/userInterests/${i.id}` } } } })),
    ...g.keywords.map((text) => ({ adGroupCriterionOperation: { create: { adGroup, status: "ENABLED", keyword: { text, matchType: plan.match } } } })),
    { adGroupAdOperation: { create: { adGroup, status: "ENABLED", ad: { finalUrls: [link], responsiveSearchAd: searchAdTexts(g) } } } },
  ];
}

export const circlePoint = (p: GoogleCircle) => ({ geoPoint: { latitudeInMicroDegrees: Math.round(p.lat * 1_000_000), longitudeInMicroDegrees: Math.round(p.lng * 1_000_000) }, radius: p.miles, radiusUnits: "MILES" });

export function searchOperations(job: CampaignJob, plan: SearchPlan, ids: GoogleTargetIds & { exclude?: string[] }, dates: GoogleDates): unknown[] {
  const { cid } = adsIds(job.account.external_id);
  const c = job.campaign;
  // Temporary numbers must differ across the whole request, whatever the kind of thing.
  let last = 2;
  const rn = (type: string, n: number) => `customers/${cid}/${type}/-${n}`;
  const budget = rn("campaignBudgets", 1);
  const campaign = rn("campaigns", 2);
  const fine = fineOf(plan);
  const short = c.id.slice(0, 8);
  const circles = ids.circles ?? [];
  const places = ids.places.length ? ids.places : circles.length === 0 && c.targeting.area !== "custom" ? [`geoTargetConstants/${AREAS[c.targeting.area].google}`] : [];
  // Without a place Google would show the ad to the whole world.
  if (places.length + circles.length === 0) throw new StudioError("invalid", "google ads: choose where to show the ad");
  const onCampaign = (criterion: Record<string, unknown>) => ({ campaignCriterionOperation: { create: { campaign, ...criterion } } });
  const asset = (fieldType: string, value: Record<string, unknown>) => {
    const resourceName = rn("assets", ++last);
    return [{ assetOperation: { create: { resourceName, ...value } } }, { campaignAssetOperation: { create: { campaign, asset: resourceName, fieldType } } }];
  };
  const bidding =
    c.goal === "conversions" ? { maximizeConversions: fine.resultPrice ? { targetCpaMicros: micros(fine.resultPrice) } : {} } : { targetSpend: plan.maxClick ? { cpcBidCeilingMicros: micros(plan.maxClick) } : {} };
  return [
    { campaignBudgetOperation: { create: { resourceName: budget, name: `${c.name} · budget · ${short}`, amountMicros: micros(c.dailyBudget), deliveryMethod: "STANDARD", explicitlyShared: false } } },
    {
      campaignOperation: {
        create: {
          resourceName: campaign,
          name: `${c.name} · ${short}`,
          status: "PAUSED",
          advertisingChannelType: "SEARCH",
          campaignBudget: budget,
          ...bidding,
          networkSettings: { targetGoogleSearch: true, targetSearchNetwork: fine.partners, targetContentNetwork: false },
          aiMaxSetting: { enableAiMax: false },
          // Normally only people who are in the place, not those who merely search about it.
          geoTargetTypeSetting: { positiveGeoTargetType: fine.fromAfar ? "PRESENCE_OR_INTEREST" : "PRESENCE", negativeGeoTargetType: "PRESENCE" },
          ...(dates.start ? { startDateTime: `${dates.start} 00:00:00` } : {}),
          ...(dates.end ? { endDateTime: `${dates.end} 23:59:59` } : {}),
          ...(countsWords(c.linkUrl) ? { finalUrlSuffix: WORD_SUFFIX } : {}),
          containsEuPoliticalAdvertising: "DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING",
        },
      },
    },
    ...places.map((g) => onCampaign({ location: { geoTargetConstant: g } })),
    ...circles.map((p) =>
      onCampaign({ proximity: circlePoint(p) }),
    ),
    ...(ids.exclude ?? []).filter((g) => !places.includes(g)).map((g) => onCampaign({ negative: true, location: { geoTargetConstant: g } })),
    // A bid of 0 switches a kind of device off.
    ...SCREENS_OFF[fine.devices].map((type) => onCampaign({ device: { type }, bidModifier: 0 })),
    ...(c.targeting.schedule ? googleSchedule(c.targeting.schedule) : []).map((adSchedule) => onCampaign({ adSchedule })),
    ...plan.negatives.map((text) => onCampaign({ negative: true, keyword: { text, matchType: "PHRASE" } })),
    ...(c.phone ? asset("CALL", { callAsset: callNumber(c.phone) }) : []),
    ...plan.callouts.flatMap((calloutText) => asset("CALLOUT", { calloutAsset: { calloutText } })),
    ...plan.groups.flatMap((g) => groupOperations(cid, campaign, rn("adGroups", ++last), g, plan, c.linkUrl!)),
  ];
}

export async function buildSearchCampaign(cfg: GoogleAdsCfg, job: CampaignJob): Promise<StepResult> {
  const f = job.fetch ?? fetch;
  const c = job.campaign;
  const plan = c.search;
  if (!plan) throw new StudioError("invalid", "google ads: no words for this ad");
  if (!c.linkUrl) throw new StudioError("invalid", "add the website address the ad opens");
  if (job.state.campaign) return { done: true, externalId: String(job.state.campaign), url: null, state: job.state };
  const { cid, login } = adsIds(job.account.external_id);
  const dates = await checkAdsAccount(f, cfg, job, cid, login);
  const ids = await googleTargetIds(f, cfg, job.account.token, cid, { ...c.targeting, languages: [] }, login);
  const exclude = await googlePlaceIds(f, cfg, job.account.token, cid, fineOf(plan).exclude, login);
  const r = await requestJson(
    f,
    `https://googleads.googleapis.com/${cfg.apiVersion}/customers/${cid}/googleAds:mutate`,
    { method: "POST", headers: adsHeaders(cfg, job.account.token, cid, login), json: { mutateOperations: searchOperations(job, plan, { ...ids, exclude }, dates) } },
    googleStudioError,
  );
  const results = (r.mutateOperationResponses as Record<string, { resourceName?: string }>[] | undefined) ?? [];
  const campaign = results.map((x) => x.campaignResult?.resourceName).find(Boolean);
  if (!campaign) throw new StudioError("unavailable", "google ads did not return the campaign");
  return { done: true, externalId: campaign, url: `https://ads.google.com/aw/campaigns?campaignId=${campaign.split("/").pop()}&ocid=${cid}`, state: { campaign, ...(countsWords(c.linkUrl) ? { words_from: new Date().toISOString().slice(0, 10) } : {}) } };
}

export interface SearchStats {
  impressions: number;
  clicks: number;
  spend: number;
  conversions: number;
  /** What Google's check of the ad texts says. */
  review: "ok" | "in_review" | "rejected";
}

/** What the account's own search ads paid for a click in the last 90 days; null = no clicks. */
export async function ownClickPrice(f: FetchLike, cfg: GoogleAdsCfg, account: { external_id: string; token: string }, now = new Date()): Promise<OwnPrice | null> {
  const { cid, login } = adsIds(account.external_id);
  const day = (ago: number) => new Date(now.getTime() - ago * 86400_000).toISOString().slice(0, 10);
  const rows = await adsSearch(
    f, cfg, account.token, cid, login,
    `SELECT campaign.id, metrics.clicks, metrics.cost_micros FROM campaign WHERE campaign.advertising_channel_type = 'SEARCH' AND segments.date BETWEEN '${day(90)}' AND '${day(0)}' AND metrics.clicks > 0`,
  );
  const sum = (k: string) => rows.reduce((n, r) => n + (Number(r.metrics?.[k]) || 0), 0);
  const clicks = sum("clicks");
  return clicks > 0 ? { clicks, price: sum("costMicros") / 1_000_000 / clicks } : null;
}

/** What one search campaign has brought so far, and whether Google let its texts through. */
export async function searchStats(f: FetchLike, cfg: GoogleAdsCfg, account: { external_id: string; token: string }, ref: string): Promise<SearchStats> {
  const { cid, login } = adsIds(account.external_id);
  const id = ref.split("/").pop() ?? "";
  if (!/^\d+$/.test(id)) throw new StudioError("invalid", "google ads: unknown campaign");
  const ask = (q: string) => adsSearch(f, cfg, account.token, cid, login, q);
  const [sums, ads] = await Promise.all([
    ask(`SELECT metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions FROM campaign WHERE campaign.id = ${id}`),
    ask(`SELECT ad_group_ad.policy_summary.approval_status, ad_group_ad.policy_summary.review_status FROM ad_group_ad WHERE campaign.id = ${id} AND ad_group_ad.status != 'REMOVED'`),
  ]);
  const m = sums[0]?.metrics;
  const n = (k: string) => Number(m?.[k]) || 0;
  const policy = ads.map((a) => a.adGroupAd?.policySummary as { approvalStatus?: string; reviewStatus?: string } | undefined);
  const review = policy.some((p) => p?.approvalStatus === "DISAPPROVED") ? "rejected" : policy.some((p) => p?.reviewStatus === "REVIEW_IN_PROGRESS") ? "in_review" : "ok";
  return { impressions: n("impressions"), clicks: n("clicks"), spend: n("costMicros") / 1_000_000, conversions: n("conversions"), review };
}

/** What Google will make of the typed places, before anything is built. */
export interface PlacesCheck {
  /** Cities that become a circle of the chosen radius. */
  cities: string[];
  /** Whole places by Google's own name: a state, a ZIP code, a city we have no centre for. */
  whole: { q: string; name: string }[];
  /** Not known to Google. */
  missing: string[];
}

export async function checkPlaces(f: FetchLike, cfg: GoogleAdsCfg, account: { external_id: string; token: string }, typed: string[], circles = true): Promise<PlacesCheck> {
  const { cid, login } = adsIds(account.external_id);
  const { usCityPoint } = await import("../geo/places");
  const cities = circles ? typed.filter((q) => usCityPoint(q)) : [];
  const rest = typed.filter((q) => !cities.includes(q));
  const known = rest.length ? await googlePlaces(f, cfg, account.token, cid, rest, login) : new Map<string, { name: string }>();
  return { cities, whole: rest.flatMap((q) => (known.has(q) ? [{ q, name: known.get(q)!.name }] : [])), missing: rest.filter((q) => !known.has(q)) };
}
