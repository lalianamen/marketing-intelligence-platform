import type { SearchPlan } from "../../lib/studio/searchAds";
import { fineOf } from "../../lib/studio/searchFine";
import { AREAS } from "../../lib/studio/platforms";
import type { PaymentInfo } from "../../lib/studio/payment";
import { callNumber, type SearchStats } from "./googleSearch";
import { usCityPoint } from "../geo/places";
import { StudioError, type FetchLike } from "./http";
import { askReport, msCall, msIds, msProblems, msProblemText, reportNumber, waitReport, type MicrosoftAdsCfg, type MsProblem } from "./microsoftApi";
import { findMicrosoftPlaces } from "./microsoftPlaces";
import type { CampaignJob, CampaignSwitch, StepResult, StepState } from "./types";

// Search ads on Bing (Microsoft Advertising), made from the same plan as Google Search ads.
// Unlike Google there is no "all or nothing" request: the campaign, its places, words and texts are
// separate calls. Each one is a step whose result is saved, so a break in the middle never makes a
// second campaign. The campaign stays paused until the owner switches it on; if Microsoft refuses
// something the ad cannot live without, the unfinished campaign is removed.

type Account = { external_id: string; token: string };
type Json = Record<string, unknown>;

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DEVICES_OFF = { all: [], mobile: ["Computers"], desktop: ["Smartphones", "Tablets"] } as const;
/** The US time zones by Microsoft's names; the last day of the ad is a day in the account's zone. */
const ZONES: Record<string, string> = {
  EasternTimeUSCanada: "America/New_York", CentralTimeUSCanada: "America/Chicago", MountainTimeUSCanada: "America/Denver", Arizona: "America/Phoenix", PacificTimeUSCanadaTijuana: "America/Los_Angeles", Alaska: "America/Anchorage", Hawaii: "Pacific/Honolulu",
};

const refused = (list: MsProblem[]) => new StudioError(list.some((e) => Number(e.Code) === 0) ? "unavailable" : "invalid", `microsoft ads: ${[...new Set(list.map(msProblemText))].slice(0, 3).join("; ")}`);

async function getAccount(f: FetchLike, cfg: MicrosoftAdsCfg, a: Account): Promise<Json> {
  return ((await msCall(f, cfg, a, "customer", "Account/Query", { AccountId: msIds(a.external_id).account })).Account as Json | undefined) ?? {};
}

const removeCampaign = (f: FetchLike, cfg: MicrosoftAdsCfg, a: Account, id: string) => msCall(f, cfg, a, "campaign", "Campaigns", { AccountId: msIds(a.external_id).account, CampaignIds: [id] }, "DELETE");

/** Where, when and on what the ad is shown, as Microsoft's criteria. */
export async function microsoftTargets(f: FetchLike, cfg: MicrosoftAdsCfg, job: CampaignJob, plan: SearchPlan, campaign: string): Promise<Json[]> {
  const t = job.campaign.targeting;
  const fine = fineOf(plan);
  const circles: { name: string; lat: number; lng: number }[] = [];
  const names: string[] = [];
  const google: string[] = [];
  if (t.area === "la_radius") circles.push({ name: "Los Angeles", lat: AREAS.la_radius.meta.lat, lng: AREAS.la_radius.meta.lng });
  else if (t.area !== "custom") google.push(AREAS[t.area].google);
  else
    for (const p of t.places) {
      const city = usCityPoint(p.q);
      if (city) circles.push({ name: p.q, ...city });
      else names.push(p.q);
    }
  const { places, byGoogle } = await findMicrosoftPlaces(f, cfg, job.account, [...names, ...fine.exclude], google);
  const missing = [...names, ...fine.exclude].filter((q) => !places.has(q));
  if (missing.length) throw new StudioError("invalid", `microsoft ads: these places were not found: ${missing.join("; ")}`);
  const ids = new Set([...names.map((q) => places.get(q)!.id), ...google.flatMap((g) => (byGoogle.has(g) ? [byGoogle.get(g)!.id] : []))]);
  // Without a place Bing would show the ad to the whole world.
  if (ids.size + circles.length === 0) throw new StudioError("invalid", "microsoft ads: choose where to show the ad");
  const on = (Criterion: Json, bid: number | null = 0) => ({ Type: "BiddableCampaignCriterion", CampaignId: campaign, Criterion, ...(bid === null ? {} : { CriterionBid: { Type: "BidMultiplier", Multiplier: bid } }) });
  return [
    ...[...ids].map((LocationId) => on({ Type: "LocationCriterion", LocationId })),
    ...circles.map((c) => on({ Type: "RadiusCriterion", Name: c.name.slice(0, 50), LatitudeDegrees: c.lat, LongitudeDegrees: c.lng, Radius: String(t.radiusMiles), RadiusUnit: "Miles" })),
    // Normally only people who are in the place, not those who merely search about it.
    on({ Type: "LocationIntentCriterion", IntentOption: fine.fromAfar ? "PeopleInOrSearchingForOrViewingPages" : "PeopleIn" }, null),
    ...DEVICES_OFF[fine.devices].map((DeviceName) => on({ Type: "DeviceCriterion", DeviceName }, -100)),
    ...(t.schedule ? t.schedule.days.map((d) => on({ Type: "DayTimeCriterion", Day: DAYS[d], FromHour: t.schedule!.fromHour, FromMinute: "Zero", ToHour: t.schedule!.toHour, ToMinute: "Zero" })) : []),
    ...[...new Set(fine.exclude.map((q) => places.get(q)!.id))].filter((id) => !ids.has(id)).map((LocationId) => ({ Type: "NegativeCampaignCriterion", CampaignId: campaign, Criterion: { Type: "LocationCriterion", LocationId } })),
  ];
}

interface GroupState {
  id?: string;
  words?: boolean;
  ad?: boolean;
}

/** The next missing piece of the campaign. Returns the state with that piece in it. */
async function nextPiece(f: FetchLike, cfg: MicrosoftAdsCfg, job: CampaignJob, plan: SearchPlan, s: StepState): Promise<StepState | null> {
  const c = job.campaign;
  const a = job.account;
  const { account } = msIds(a.external_id);
  const call = (path: string, json: Json) => msCall(f, cfg, a, "campaign", path, json);
  const fine = fineOf(plan);

  if (!s.building) {
    const zone = String((await getAccount(f, cfg, a)).TimeZone ?? "PacificTimeUSCanadaTijuana");
    const name = `${c.name} · ${c.id.slice(0, 8)}`;
    const j = await call("Campaigns", {
      AccountId: account,
      Campaigns: [{
        Name: name, Status: "Paused", CampaignType: "Search", BudgetType: "DailyBudgetStandard", DailyBudget: c.dailyBudget, Languages: ["All"], TimeZone: zone,
        // Bing takes the most for one click only as a bid on the group; otherwise it bids by itself.
        BiddingScheme: { Type: plan.maxClick ? "EnhancedCpc" : "MaxClicks" },
        // Only searches: no pictures and texts next to articles and mail.
        AudienceAdsBidAdjustment: -100,
      }],
    });
    const id = (j.CampaignIds as (string | number | null)[] | undefined)?.[0];
    if (!id) {
      const why = msProblems(j);
      if (why.some((e) => /AlreadyExists/.test(e.ErrorCode ?? ""))) {
        // Our own unfinished campaign: it was made, but the answer did not reach us.
        const all = ((await call("Campaigns/QueryByAccountId", { AccountId: account, CampaignType: "Search" })).Campaigns as { Id?: string | number; Name?: string }[] | undefined) ?? [];
        const lost = all.find((x) => x?.Name === name && x.Id);
        if (lost) await removeCampaign(f, cfg, a, String(lost.Id));
        throw new StudioError(lost ? "unavailable" : "invalid", "microsoft ads: a campaign with this name already exists");
      }
      throw refused(why.length ? why : [{ Message: "no campaign in the answer" }]);
    }
    return { ...s, building: String(id), zone };
  }
  const campaign = String(s.building);
  const strict = (j: Json) => {
    const why = msProblems(j);
    if (why.length) throw refused(why);
    return j;
  };
  /** Words and lines Microsoft did not take: the ad lives without them, the person sees which. */
  const skipped = (j: Json, texts: string[]) => {
    const why = msProblems(j);
    if (texts.length > 0 && why.length >= texts.length) throw refused(why);
    const lost = why.map((e) => (e.Index !== undefined ? texts[e.Index] : undefined)).filter((x): x is string => Boolean(x));
    return [...((s.skipped as string[] | undefined) ?? []), ...lost];
  };

  if (!s.targets) {
    strict(await call("CampaignCriterions", { CampaignCriterions: await microsoftTargets(f, cfg, job, plan, campaign), CriterionType: "Targets" }));
    return { ...s, targets: true };
  }
  if (!s.negatives && plan.negatives.length) {
    strict(await call("EntityNegativeKeywords", { EntityNegativeKeywords: [{ EntityId: campaign, EntityType: "Campaign", NegativeKeywords: plan.negatives.map((Text) => ({ MatchType: "Phrase", Text })) }] }));
    return { ...s, negatives: true };
  }
  if (!s.lines && (c.phone || plan.callouts.length)) {
    const phone = c.phone ? callNumber(c.phone) : null;
    const lines = [...(phone ? [{ Type: "CallAdExtension", CountryCode: phone.countryCode, PhoneNumber: phone.phoneNumber, IsCallOnly: false }] : []), ...plan.callouts.map((Text) => ({ Type: "CalloutAdExtension", Text }))];
    const j = await call("AdExtensions", { AccountId: account, AdExtensions: lines });
    const got = (j.AdExtensionIdentities as ({ Id?: string | number } | null)[] | undefined) ?? [];
    // The call button is a promise of this ad: without it, stop.
    if (phone && !got[0]?.Id) throw refused(msProblems(j).length ? msProblems(j) : [{ Message: "the call button was not created" }]);
    return { ...s, lines: got.flatMap((x) => (x?.Id ? [String(x.Id)] : [])), skipped: [...((s.skipped as string[] | undefined) ?? []), ...plan.callouts.filter((_, i) => !got[i + (phone ? 1 : 0)]?.Id)] };
  }
  if (!s.linesSet && (s.lines as string[] | undefined)?.length) {
    strict(await call("AdExtensionsAssociations/Set", { AccountId: account, AdExtensionIdToEntityIdAssociations: (s.lines as string[]).map((AdExtensionId) => ({ AdExtensionId, EntityId: campaign })), AssociationType: "Campaign" }));
    return { ...s, linesSet: true };
  }
  const groups = { ...((s.groups as Record<string, GroupState> | undefined) ?? {}) };
  for (const [i, g] of plan.groups.entries()) {
    const now = groups[i] ?? {};
    const save = (patch: GroupState, more: StepState = {}) => ({ ...s, ...more, groups: { ...groups, [i]: { ...now, ...patch } } });
    if (!now.id) {
      let end: Json | undefined;
      if (c.endAt) {
        const [Year, Month, Day] = c.endAt.toLocaleDateString("en-CA", { timeZone: ZONES[String(s.zone)] ?? "America/Los_Angeles" }).split("-").map(Number);
        end = { Day, Month, Year };
      }
      const j = await call("AdGroups", {
        CampaignId: campaign,
        AdGroups: [{ Name: g.name, Status: "Active", Network: fine.partners ? "OwnedAndOperatedAndSyndicatedSearch" : "OwnedAndOperatedOnly", ...(plan.maxClick ? { CpcBid: { Amount: plan.maxClick } } : {}), ...(end ? { EndDate: end } : {}) }],
      });
      const id = (strict(j).AdGroupIds as (string | number | null)[] | undefined)?.[0];
      if (!id) throw new StudioError("unavailable", "microsoft ads did not return the group");
      return save({ id: String(id) });
    }
    if (!now.words) {
      const j = await call("Keywords", { AdGroupId: now.id, Keywords: g.keywords.map((Text) => ({ Text, MatchType: plan.match === "EXACT" ? "Exact" : "Phrase", Status: "Active" })) });
      return save({ words: true }, { skipped: skipped(j, g.keywords) });
    }
    if (!now.ad) {
      const text = (Text: string) => ({ Asset: { Type: "TextAsset", Text } });
      strict(await call("Ads", { AdGroupId: now.id, Ads: [{ Type: "ResponsiveSearch", Status: "Active", FinalUrls: [c.linkUrl], Headlines: g.headlines.map(text), Descriptions: g.descriptions.map(text) }] }));
      return save({ ad: true });
    }
  }
  return null;
}

export const microsoftCampaignUrl = (externalId: string) => {
  const { account, customer } = msIds(externalId);
  return `https://ui.ads.microsoft.com/campaign/Campaigns.m?cid=${customer}&aid=${account}#/customer/${customer}/account/${account}/campaign`;
};

export async function buildMicrosoftCampaign(cfg: MicrosoftAdsCfg, job: CampaignJob): Promise<StepResult> {
  const f = job.fetch ?? fetch;
  const c = job.campaign;
  const plan = c.search;
  if (!plan) throw new StudioError("invalid", "microsoft ads: only search ads can be made here");
  if (!c.linkUrl) throw new StudioError("invalid", "add the website address the ad opens");
  const url = microsoftCampaignUrl(job.account.external_id);
  if (job.state.campaign) return { done: true, externalId: String(job.state.campaign), url, state: job.state };
  try {
    const state = await nextPiece(f, cfg, job, plan, job.state);
    if (state) return { done: false, wait: 0, state };
  } catch (err) {
    // Refused for good: nothing half-made stays in the person's account, and "Try again" starts anew.
    if (err instanceof StudioError && err.kind === "invalid" && job.state.building) {
      await removeCampaign(f, cfg, job.account, String(job.state.building)).catch(() => undefined);
      throw new StudioError("invalid", err.message, {});
    }
    throw err;
  }
  const campaign = String(job.state.building);
  const lost = (job.state.skipped as string[] | undefined) ?? [];
  return { done: true, externalId: campaign, url, state: { campaign, ...(lost.length ? { skipped: lost } : {}) } };
}

export async function switchMicrosoftCampaign(cfg: MicrosoftAdsCfg, sw: CampaignSwitch): Promise<void> {
  if (typeof sw.state.campaign !== "string") throw new StudioError("invalid", "microsoft ads: the campaign is not built");
  const why = msProblems(await msCall(sw.fetch ?? fetch, cfg, sw.account, "campaign", "Campaigns", { AccountId: msIds(sw.account.external_id).account, Campaigns: [{ Id: sw.state.campaign, Status: sw.on ? "Active" : "Paused" }] }, "PUT"));
  if (why.length) throw refused(why);
}

/** What one search campaign has brought so far, and whether Microsoft let its texts through. */
export async function microsoftSearchStats(f: FetchLike, cfg: MicrosoftAdsCfg, a: Account, campaign: string, since: string, today = new Date().toISOString().slice(0, 10)): Promise<SearchStats> {
  if (!/^\d{1,20}$/.test(campaign)) throw new StudioError("invalid", "microsoft ads: unknown campaign");
  const numbers = async () => {
    const id = await askReport(f, cfg, a, { from: since < today ? since : today, to: today, daily: false, campaign, columns: ["CampaignId", "Impressions", "Clicks", "Spend", "ConversionsQualified"] });
    const rows = await waitReport(f, cfg, a, id, 25_000);
    if (!rows) throw new StudioError("unavailable", "microsoft ads is still preparing the numbers; open the page again in a minute");
    const sum = (k: string) => rows.reduce((n, r) => n + reportNumber(r[k]), 0);
    return { impressions: sum("Impressions"), clicks: sum("Clicks"), spend: sum("Spend"), conversions: sum("ConversionsQualified") };
  };
  const review = async (): Promise<SearchStats["review"]> => {
    const groups = ((await msCall(f, cfg, a, "campaign", "AdGroups/QueryByCampaignId", { CampaignId: campaign })).AdGroups as { Id?: string | number }[] | undefined) ?? [];
    const ads = (await Promise.all(groups.filter((g) => g?.Id).map((g) => msCall(f, cfg, a, "campaign", "Ads/QueryByAdGroupId", { AdGroupId: String(g.Id), AdTypes: ["ResponsiveSearch"] })))).flatMap((j) => (j.Ads as { EditorialStatus?: string }[] | undefined) ?? []);
    return ads.some((x) => x.EditorialStatus === "Disapproved") ? "rejected" : ads.some((x) => x.EditorialStatus === "Inactive") ? "in_review" : "ok";
  };
  const [n, r] = await Promise.all([numbers(), review()]);
  return { ...n, review: r };
}

/** Can the account pay for ads (see lib/studio/payment.ts)? */
export async function microsoftPayment(f: FetchLike, cfg: MicrosoftAdsCfg, a: Account): Promise<PaymentInfo> {
  const x = await getAccount(f, cfg, a);
  const life = String(x.AccountLifeCycleStatus ?? "");
  // 2: a billing problem, 4: billing and the person's own pause.
  if (life === "Pause") return { state: ["2", "4"].includes(String(x.PauseReason)) ? "payment_stopped" : "stopped" };
  if (life === "Pending") return { state: "review" };
  if (life === "Suspended" || life === "Inactive") return { state: "stopped" };
  if (["Hold", "WriteOff"].includes(String(x.AccountFinancialStatus))) return { state: "debt" };
  if (!x.PaymentMethodId || String(x.PaymentMethodId) === "0") return { state: "not_set" };
  return life === "Active" ? { state: "ok" } : { state: "stopped" };
}
