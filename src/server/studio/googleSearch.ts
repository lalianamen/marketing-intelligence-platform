import type { SearchPlan } from "../../lib/studio/searchAds";
import { AREAS } from "../../lib/studio/platforms";
import { googleSchedule } from "../../lib/studio/targeting";
import { adsHeaders, adsIds, adsSearch, checkAdsAccount, googleStudioError, googleTargetIds, micros, type GoogleAdsCfg, type GoogleDates, type GoogleTargetIds } from "./google";
import { requestJson, StudioError, type FetchLike } from "./http";
import type { CampaignJob, StepResult } from "./types";

// Google Search ads: one atomic mutate (budget, campaign PAUSED, place, hours, stop words, call button,
// short advantages, and per group its keywords and one responsive search ad). All or nothing.
// Only Google's own search: the partner sites, the Display network and AI Max stay off, so money goes
// only to the words the person checked. No language criterion: Google refuses it on search campaigns
// from January 2027; the language of the words does the job.

/** The two-letter country and the number as Google wants them. */
export function callNumber(phone: string): { countryCode: string; phoneNumber: string } {
  // Only US numbers are typed without a country code here; others are left to Google to check.
  if (/^\+1\d{10}$/.test(phone)) return { countryCode: "US", phoneNumber: phone.slice(2) };
  throw new StudioError("invalid", "google ads: the call button works with US phone numbers for now, e.g. +1 213 555 0100");
}

export function searchOperations(job: CampaignJob, plan: SearchPlan, ids: GoogleTargetIds, dates: GoogleDates): unknown[] {
  const { cid } = adsIds(job.account.external_id);
  const c = job.campaign;
  // Temporary numbers must differ across the whole request, whatever the kind of thing.
  let last = 2;
  const rn = (type: string, n: number) => `customers/${cid}/${type}/-${n}`;
  const budget = rn("campaignBudgets", 1);
  const campaign = rn("campaigns", 2);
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
    c.goal === "conversions" ? { maximizeConversions: {} } : { targetSpend: plan.maxClick ? { cpcBidCeilingMicros: micros(plan.maxClick) } : {} };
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
          networkSettings: { targetGoogleSearch: true, targetSearchNetwork: false, targetContentNetwork: false },
          aiMaxSetting: { enableAiMax: false },
          // Only people who are in the place, not those who merely search about it.
          geoTargetTypeSetting: { positiveGeoTargetType: "PRESENCE" },
          ...(dates.start ? { startDateTime: `${dates.start} 00:00:00` } : {}),
          ...(dates.end ? { endDateTime: `${dates.end} 23:59:59` } : {}),
          containsEuPoliticalAdvertising: "DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING",
        },
      },
    },
    ...places.map((g) => onCampaign({ location: { geoTargetConstant: g } })),
    ...circles.map((p) =>
      onCampaign({ proximity: { geoPoint: { latitudeInMicroDegrees: Math.round(p.lat * 1_000_000), longitudeInMicroDegrees: Math.round(p.lng * 1_000_000) }, radius: p.miles, radiusUnits: "MILES" } }),
    ),
    ...(c.targeting.schedule ? googleSchedule(c.targeting.schedule) : []).map((adSchedule) => onCampaign({ adSchedule })),
    ...plan.negatives.map((text) => onCampaign({ negative: true, keyword: { text, matchType: "PHRASE" } })),
    ...(c.phone ? asset("CALL", { callAsset: callNumber(c.phone) }) : []),
    ...plan.callouts.flatMap((calloutText) => asset("CALLOUT", { calloutAsset: { calloutText } })),
    ...plan.groups.flatMap((g) => {
      const adGroup = rn("adGroups", ++last);
      return [
        { adGroupOperation: { create: { resourceName: adGroup, name: g.name, campaign, status: "ENABLED", type: "SEARCH_STANDARD" } } },
        ...g.keywords.map((text) => ({ adGroupCriterionOperation: { create: { adGroup, status: "ENABLED", keyword: { text, matchType: plan.match } } } })),
        {
          adGroupAdOperation: {
            create: {
              adGroup,
              status: "ENABLED",
              ad: { finalUrls: [c.linkUrl], responsiveSearchAd: { headlines: g.headlines.map((text) => ({ text })), descriptions: g.descriptions.map((text) => ({ text })) } },
            },
          },
        },
      ];
    }),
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
  const r = await requestJson(
    f,
    `https://googleads.googleapis.com/${cfg.apiVersion}/customers/${cid}/googleAds:mutate`,
    { method: "POST", headers: adsHeaders(cfg, job.account.token, cid, login), json: { mutateOperations: searchOperations(job, plan, ids, dates) } },
    googleStudioError,
  );
  const results = (r.mutateOperationResponses as Record<string, { resourceName?: string }>[] | undefined) ?? [];
  const campaign = results.map((x) => x.campaignResult?.resourceName).find(Boolean);
  if (!campaign) throw new StudioError("unavailable", "google ads did not return the campaign");
  return { done: true, externalId: campaign, url: `https://ads.google.com/aw/campaigns?campaignId=${campaign.split("/").pop()}&ocid=${cid}`, state: { campaign } };
}

export interface SearchStats {
  impressions: number;
  clicks: number;
  spend: number;
  conversions: number;
  /** What Google's check of the ad texts says. */
  review: "ok" | "in_review" | "rejected";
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
