import { createHash } from "node:crypto";
import { cleanKeyword, type SearchGoal, type SearchGroup, type SearchPlan } from "../../lib/studio/searchAds";
import { excludedPeople, fineOf, type SearchFine } from "../../lib/studio/searchFine";
import { AREAS } from "../../lib/studio/platforms";
import { googleSchedule, type Targeting } from "../../lib/studio/targeting";
import { adsHeaders, adsIds, adsSearch, googleStudioError, micros, type GoogleAdsCfg, type GoogleTargetIds } from "./google";
import { callNumber, circlePoint, groupOperations, onlyThese, SCREENS_OFF, searchAdTexts } from "./googleSearch";
import { requestJson, StudioError, type FetchLike } from "./http";

// Changing a built Google Search ad in place, so its history and Google's learning stay.
// The ad is read from Google first: words, texts, budget and dates in the form are what stands there now,
// also when somebody changed them in Google Ads itself. The change is one atomic request with only what differs.
// What the form cannot show (broad and paused phrases, exact stop words, other kinds of ads) is left alone.

interface LiveText {
  text: string;
  pinnedField?: string;
}
interface LiveAdText {
  ref: string;
  finalUrls: string[];
  headlines: LiveText[];
  descriptions: LiveText[];
}
interface LiveGroup {
  ref: string;
  name: string;
  /** Running phrases, phrase or exact match. */
  keywords: { ref: string; text: string; match: string }[];
  paused: { ref: string; text: string; match: string }[];
  /** The running search ads; the form shows the first. */
  ads: LiveAdText[];
  /** "ageRange:AGE_RANGE_18_24" → the criterion that hides the ad from them. */
  hidden: Map<string, string>;
  interests: Map<string, string>;
}
export interface LiveSearchAd {
  campaign: string;
  budget: { ref: string; amount: number; shared: boolean };
  /** YYYY-MM-DD in the account's time zone; null: no last day. */
  end: string | null;
  strategy: string;
  maxClick: number | null;
  resultPrice: number | null;
  partners: boolean;
  fromAfar: boolean;
  phone: { ref: string; number: string } | null;
  callouts: Map<string, string>;
  /** Phrase-match stop words: text → criterion. */
  negatives: Map<string, string>;
  /** What is set on the campaign, by key: see keyOf. */
  places: Map<string, string>;
  excluded: Map<string, string>;
  hours: Map<string, string>;
  devices: Map<string, { ref: string; off: boolean }>;
  groups: LiveGroup[];
}

const S = (v: unknown) => (typeof v === "string" ? v : "");
const O = (v: unknown) => (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
const money = (v: unknown) => (Number(v) > 0 ? Math.round(Number(v) / 10_000) / 100 : null);
const circleKey = (lat: unknown, lng: unknown, radius: unknown) => `circle:${Number(lat)}:${Number(lng)}:${Number(radius)}`;
const hourKey = (h: Record<string, unknown>) => [h.dayOfWeek, Number(h.startHour ?? 0), S(h.startMinute) || "ZERO", Number(h.endHour ?? 0), S(h.endMinute) || "ZERO"].join(":");
const personKey = (x: Record<string, unknown>) => ["ageRange", "gender", "incomeRange"].flatMap((k) => (x[k] ? [`${k}:${S(O(x[k]).type)}`] : []))[0] ?? "";
const texts = (v: unknown): LiveText[] => (Array.isArray(v) ? v : []).map((x) => ({ text: S(O(x).text), ...(S(O(x).pinnedField) && S(O(x).pinnedField) !== "UNSPECIFIED" ? { pinnedField: S(O(x).pinnedField) } : {}) }));

/** The ad as it stands in Google now; null when it was removed there. */
export async function readLiveAd(f: FetchLike, cfg: GoogleAdsCfg, account: { external_id: string; token: string }, ref: string): Promise<LiveSearchAd | null> {
  const { cid, login } = adsIds(account.external_id);
  const id = ref.split("/").pop() ?? "";
  if (!/^\d+$/.test(id)) throw new StudioError("invalid", "google ads: unknown campaign");
  const ask = (what: string, from: string, more = "") => adsSearch(f, cfg, account.token, cid, login, `SELECT ${what} FROM ${from} WHERE campaign.id = ${id}${more}`);
  const [campaigns, criteria, assets, groups, words, ads] = await Promise.all([
    ask("campaign.resource_name, campaign.status, campaign.end_date_time, campaign.network_settings.target_search_network, campaign.geo_target_type_setting.positive_geo_target_type, campaign.bidding_strategy_type, campaign.target_spend.cpc_bid_ceiling_micros, campaign.maximize_conversions.target_cpa_micros, campaign_budget.resource_name, campaign_budget.amount_micros, campaign_budget.explicitly_shared", "campaign"),
    ask("campaign_criterion.resource_name, campaign_criterion.type, campaign_criterion.negative, campaign_criterion.bid_modifier, campaign_criterion.keyword.text, campaign_criterion.keyword.match_type, campaign_criterion.location.geo_target_constant, campaign_criterion.proximity.geo_point.latitude_in_micro_degrees, campaign_criterion.proximity.geo_point.longitude_in_micro_degrees, campaign_criterion.proximity.radius, campaign_criterion.device.type, campaign_criterion.ad_schedule.day_of_week, campaign_criterion.ad_schedule.start_hour, campaign_criterion.ad_schedule.start_minute, campaign_criterion.ad_schedule.end_hour, campaign_criterion.ad_schedule.end_minute", "campaign_criterion", " AND campaign_criterion.status != 'REMOVED'"),
    ask("campaign_asset.resource_name, campaign_asset.field_type, asset.call_asset.country_code, asset.call_asset.phone_number, asset.callout_asset.callout_text", "campaign_asset", " AND campaign_asset.field_type IN ('CALL', 'CALLOUT') AND campaign_asset.status = 'ENABLED'"),
    ask("ad_group.resource_name, ad_group.name", "ad_group", " AND ad_group.status = 'ENABLED'"),
    ask("ad_group.resource_name, ad_group_criterion.resource_name, ad_group_criterion.status, ad_group_criterion.negative, ad_group_criterion.type, ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type, ad_group_criterion.age_range.type, ad_group_criterion.gender.type, ad_group_criterion.income_range.type, ad_group_criterion.user_interest.user_interest_category", "ad_group_criterion", " AND ad_group_criterion.status != 'REMOVED' AND ad_group.status = 'ENABLED'"),
    ask("ad_group.resource_name, ad_group_ad.ad.resource_name, ad_group_ad.ad.final_urls, ad_group_ad.ad.responsive_search_ad.headlines, ad_group_ad.ad.responsive_search_ad.descriptions", "ad_group_ad", " AND ad_group_ad.status = 'ENABLED' AND ad_group_ad.ad.type = 'RESPONSIVE_SEARCH_AD' AND ad_group.status = 'ENABLED'"),
  ]);
  const c = campaigns[0]?.campaign;
  if (!c || c.status === "REMOVED") return null;
  const b = O(campaigns[0]!.campaignBudget);
  const endDay = S(c.endDateTime).slice(0, 10);
  const live: LiveSearchAd = {
    campaign: S(c.resourceName),
    budget: { ref: S(b.resourceName), amount: money(b.amountMicros) ?? 0, shared: b.explicitlyShared === true },
    // Google's "no last day" is a day in 2037.
    end: endDay && endDay < "2037" ? endDay : null,
    strategy: S(c.biddingStrategyType),
    maxClick: money(O(c.targetSpend).cpcBidCeilingMicros),
    resultPrice: money(O(c.maximizeConversions).targetCpaMicros),
    partners: O(c.networkSettings).targetSearchNetwork === true,
    fromAfar: O(c.geoTargetTypeSetting).positiveGeoTargetType === "PRESENCE_OR_INTEREST",
    phone: null,
    callouts: new Map(),
    negatives: new Map(),
    places: new Map(),
    excluded: new Map(),
    hours: new Map(),
    devices: new Map(),
    groups: groups.map((r) => ({ ref: S(r.adGroup?.resourceName), name: S(r.adGroup?.name), keywords: [], paused: [], ads: [], hidden: new Map(), interests: new Map() })),
  };
  for (const r of criteria) {
    const x = O(r.campaignCriterion);
    const at = S(x.resourceName);
    const k = O(x.keyword);
    const geo = S(O(x.location).geoTargetConstant);
    const p = O(x.proximity);
    if (x.type === "KEYWORD" && x.negative === true && k.matchType === "PHRASE") live.negatives.set(cleanKeyword(S(k.text)), at);
    else if (x.type === "LOCATION") (x.negative === true ? live.excluded : live.places).set(geo, at);
    else if (x.type === "PROXIMITY") live.places.set(circleKey(O(p.geoPoint).latitudeInMicroDegrees, O(p.geoPoint).longitudeInMicroDegrees, p.radius), at);
    else if (x.type === "AD_SCHEDULE") live.hours.set(hourKey(O(x.adSchedule)), at);
    else if (x.type === "DEVICE") live.devices.set(S(O(x.device).type), { ref: at, off: x.bidModifier !== undefined && Number(x.bidModifier) === 0 });
  }
  for (const r of assets) {
    const at = S(r.campaignAsset?.resourceName);
    const call = O(r.asset?.callAsset);
    const line = S(O(r.asset?.calloutAsset).calloutText);
    if (r.campaignAsset?.fieldType === "CALL") live.phone ??= { ref: at, number: `${call.countryCode === "US" ? "+1" : ""}${S(call.phoneNumber).replace(/[^\d+]/g, "")}` };
    else if (line) live.callouts.set(line, at);
  }
  const byRef = new Map(live.groups.map((g) => [g.ref, g]));
  for (const r of words) {
    const g = byRef.get(S(r.adGroup?.resourceName));
    const x = O(r.adGroupCriterion);
    const at = S(x.resourceName);
    if (!g) continue;
    const interest = S(O(x.userInterest).userInterestCategory);
    if (x.type === "KEYWORD" && x.negative !== true && O(x.keyword).matchType !== "BROAD") {
      (x.status === "PAUSED" ? g.paused : g.keywords).push({ ref: at, text: cleanKeyword(S(O(x.keyword).text)), match: S(O(x.keyword).matchType) });
    } else if (x.negative === true && personKey(x)) g.hidden.set(personKey(x), at);
    else if (interest) g.interests.set(interest, at);
  }
  for (const r of ads) {
    const a = O(O(r.adGroupAd).ad);
    const rsa = O(a.responsiveSearchAd);
    byRef.get(S(r.adGroup?.resourceName))?.ads.push({ ref: S(a.resourceName), finalUrls: Array.isArray(a.finalUrls) ? a.finalUrls.map(String) : [], headlines: texts(rsa.headlines), descriptions: texts(rsa.descriptions) });
  }
  return live;
}

/** What the form shows of the live ad. A change in Google between opening and saving changes this stamp. */
export function liveStamp(l: LiveSearchAd): string {
  const seen = [l.budget.amount, l.end, l.maxClick, l.resultPrice, l.partners, l.fromAfar, l.phone?.number, [...l.callouts.keys()].sort(), [...l.negatives.keys()].sort(), l.groups.map((g) => [g.ref, g.name, g.keywords.map((k) => `${k.text}|${k.match}`).sort(), g.ads[0]?.headlines, g.ads[0]?.descriptions])];
  return createHash("sha256").update(JSON.stringify(seen)).digest("hex").slice(0, 24);
}

/** The stored plan with the words, texts and prices that stand in Google now. */
export function livePlan(l: LiveSearchAd, stored: SearchPlan): { plan: SearchPlan; refs: string[] } {
  const all = l.groups.flatMap((g) => g.keywords);
  const same = all.length > 0 && all.every((k) => k.match === all[0]!.match);
  const fine: SearchFine = { ...fineOf(stored), partners: l.partners, fromAfar: l.fromAfar, resultPrice: l.resultPrice };
  return {
    refs: l.groups.map((g) => g.ref),
    plan: {
      groups: l.groups.map((g) => ({ name: g.name, keywords: [...new Set(g.keywords.map((k) => k.text))], headlines: g.ads[0]?.headlines.map((x) => x.text) ?? [], descriptions: g.ads[0]?.descriptions.map((x) => x.text) ?? [] })),
      match: same ? (all[0]!.match === "EXACT" ? "EXACT" : "PHRASE") : stored.match,
      negatives: [...l.negatives.keys()],
      callouts: [...l.callouts.keys()],
      maxClick: l.maxClick,
      fine,
    },
  };
}

export interface AdSettings {
  goal: SearchGoal;
  plan: SearchPlan;
  phone: string | null;
  link: string;
  targeting: Targeting;
}
export interface AdChange {
  /** As the form showed it: the live ad with the places, hours and people stored here. */
  was: AdSettings;
  next: AdSettings & { budget: number };
  /** For every group of next.plan its group in Google, or null for a new one. */
  refs: (string | null)[];
  /** The last day in the account's time zone. */
  end: string | null;
  /** The address with the ad's tag. */
  finalUrl: string;
  ids: GoogleTargetIds & { exclude: string[] };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** The places of a targeting, comparable. */
export const whereOf = (t: Targeting) => [t.area, t.places.map((p) => p.q), t.area === "custom" || t.area === "la_radius" ? t.radiusMiles : 0];
const peopleOf = (f: SearchFine) => excludedPeople(f).map(personKey).sort();
/** Every text that stays keeps the place it was pinned to. */
const pinned = (next: { text: string }[], was: LiveText[]) => next.map((x) => was.find((w) => w.text === x.text) ?? x);

/** Only what differs; [] when nothing does. */
export function changeOperations(externalId: string, live: LiveSearchAd, x: AdChange): unknown[] {
  const { cid } = adsIds(externalId);
  const { was, next } = x;
  const campaign = live.campaign;
  const fine = fineOf(next.plan);
  const fineWas = fineOf(was.plan);
  let last = 0;
  const rn = (type: string) => `customers/${cid}/${type}/-${++last}`;
  const ops: unknown[] = [];
  const drop = (kind: string, refs: Iterable<string>) => ops.push(...[...refs].map((ref) => ({ [kind]: { remove: ref } })));
  const onCampaign = (criterion: Record<string, unknown>) => ops.push({ campaignCriterionOperation: { create: { campaign, ...criterion } } });
  const onGroup = (adGroup: string, criterion: Record<string, unknown>) => ops.push({ adGroupCriterionOperation: { create: { adGroup, ...criterion } } });
  /** Makes a live set equal to the wanted one: first out, then in. */
  const match = <T>(kind: string, have: Map<string, string>, want: Map<string, T>, add: (v: T) => void) => {
    drop(kind, [...have].filter(([k]) => !want.has(k)).map(([, ref]) => ref));
    for (const [k, v] of want) if (!have.has(k)) add(v);
  };

  if (next.budget !== live.budget.amount) {
    if (live.budget.shared) throw new StudioError("invalid", "google ads: this budget is shared with other ads. Change it in Google Ads");
    ops.push({ campaignBudgetOperation: { update: { resourceName: live.budget.ref, amountMicros: micros(next.budget) }, updateMask: "amountMicros" } });
  }

  const update: Record<string, unknown> = {};
  const mask: string[] = [];
  if (x.end !== live.end) {
    // Named in the mask without a value: cleared, the ad runs without a last day.
    if (x.end) update.endDateTime = `${x.end} 23:59:59`;
    mask.push("endDateTime");
  }
  if (fine.partners !== live.partners) {
    update.networkSettings = { targetSearchNetwork: fine.partners };
    mask.push("networkSettings.targetSearchNetwork");
  }
  if (fine.fromAfar !== live.fromAfar) {
    update.geoTargetTypeSetting = { positiveGeoTargetType: fine.fromAfar ? "PRESENCE_OR_INTEREST" : "PRESENCE" };
    mask.push("geoTargetTypeSetting.positiveGeoTargetType");
  }
  const sales = next.goal === "conversions";
  if (sales !== (was.goal === "conversions") || (sales ? fine.resultPrice !== live.resultPrice : next.plan.maxClick !== live.maxClick)) {
    if (sales) {
      update.maximizeConversions = fine.resultPrice ? { targetCpaMicros: micros(fine.resultPrice) } : {};
      mask.push("maximizeConversions.targetCpaMicros");
    } else {
      update.targetSpend = next.plan.maxClick ? { cpcBidCeilingMicros: micros(next.plan.maxClick) } : {};
      mask.push("targetSpend.cpcBidCeilingMicros");
    }
  }
  if (mask.length) ops.push({ campaignOperation: { update: { resourceName: campaign, ...update }, updateMask: mask.join(",") } });

  // Places, hours, devices and people: touched only when the person changed them here; then Google gets exactly the form's list.
  if (!same(whereOf(was.targeting), whereOf(next.targeting))) {
    const circles = x.ids.circles ?? [];
    const places = x.ids.places.length ? x.ids.places : circles.length === 0 && next.targeting.area !== "custom" ? [`geoTargetConstants/${AREAS[next.targeting.area].google}`] : [];
    // Without a place Google would show the ad to the whole world.
    if (places.length + circles.length === 0) throw new StudioError("invalid", "google ads: choose where to show the ad");
    const want = new Map<string, Record<string, unknown>>(places.map((g) => [g, { location: { geoTargetConstant: g } }]));
    for (const p of circles) {
      const point = circlePoint(p);
      want.set(circleKey(point.geoPoint.latitudeInMicroDegrees, point.geoPoint.longitudeInMicroDegrees, point.radius), { proximity: point });
    }
    match("campaignCriterionOperation", live.places, want, onCampaign);
  }
  if (!same(fineWas.exclude, fine.exclude)) {
    match("campaignCriterionOperation", live.excluded, new Map(x.ids.exclude.filter((g) => !x.ids.places.includes(g)).map((g) => [g, g])), (g) => onCampaign({ negative: true, location: { geoTargetConstant: g } }));
  }
  const hours = (t: Targeting) => new Map((t.schedule ? googleSchedule(t.schedule) : []).map((h) => [hourKey(h), h]));
  if (!same([...hours(was.targeting).keys()].sort(), [...hours(next.targeting).keys()].sort())) {
    match("campaignCriterionOperation", live.hours, hours(next.targeting), (adSchedule) => onCampaign({ adSchedule }));
  }
  if (fineWas.devices !== fine.devices) {
    const off: readonly string[] = SCREENS_OFF[fine.devices];
    for (const type of ["DESKTOP", "MOBILE", "TABLET"]) {
      const now = live.devices.get(type);
      if (off.includes(type) === (now?.off ?? false)) continue;
      const bidModifier = off.includes(type) ? 0 : 1;
      if (now) ops.push({ campaignCriterionOperation: { update: { resourceName: now.ref, bidModifier }, updateMask: "bidModifier" } });
      else onCampaign({ device: { type }, bidModifier });
    }
  }

  match("campaignCriterionOperation", live.negatives, new Map(next.plan.negatives.map((n) => [n, n])), (text) => onCampaign({ negative: true, keyword: { text, matchType: "PHRASE" } }));
  const asset = (fieldType: string, value: Record<string, unknown>) => {
    const resourceName = rn("assets");
    ops.push({ assetOperation: { create: { resourceName, ...value } } }, { campaignAssetOperation: { create: { campaign, asset: resourceName, fieldType } } });
  };
  match("campaignAssetOperation", live.callouts, new Map(next.plan.callouts.map((c) => [c, c])), (calloutText) => asset("CALLOUT", { calloutAsset: { calloutText } }));
  if ((next.phone ?? "") !== (live.phone?.number ?? "")) {
    if (live.phone) drop("campaignAssetOperation", [live.phone.ref]);
    if (next.phone) asset("CALL", { callAsset: callNumber(next.phone) });
  }

  drop("adGroupOperation", live.groups.filter((g) => !x.refs.includes(g.ref)).map((g) => g.ref));
  const people = excludedPeople(fine);
  const interests = new Map(fine.interests.map((i) => [`customers/${cid}/userInterests/${i.id}`, i]));
  const newPeople = !same(peopleOf(fineWas), peopleOf(fine));
  const newInterests = !same(fineWas.interests.map((i) => i.id).sort(), fine.interests.map((i) => i.id).sort());
  const fresh: unknown[] = [];
  next.plan.groups.forEach((g: SearchGroup, i) => {
    const now = live.groups.find((l) => l.ref === x.refs[i]);
    if (!now) {
      fresh.push(...groupOperations(cid, campaign, rn("adGroups"), g, next.plan, x.finalUrl));
      return;
    }
    const group: Record<string, unknown> = {};
    if (g.name !== now.name) group.name = g.name;
    if (newInterests) group.targetingSetting = onlyThese(fine.interests);
    if (Object.keys(group).length) ops.push({ adGroupOperation: { update: { resourceName: now.ref, ...group }, updateMask: Object.keys(group).map((k) => (k === "name" ? k : "targetingSetting.targetRestrictions")).join(",") } });

    // Another way of matching needs new phrases: Google does not let it be changed on an old one.
    const rematch = next.plan.match !== was.plan.match;
    const stay = now.keywords.filter((k) => g.keywords.includes(k.text) && (!rematch || k.match === next.plan.match));
    drop("adGroupCriterionOperation", now.keywords.filter((k) => !stay.includes(k)).map((k) => k.ref));
    for (const text of g.keywords) {
      if (stay.some((k) => k.text === text)) continue;
      const asleep = now.paused.find((k) => k.text === text && k.match === next.plan.match);
      if (asleep) ops.push({ adGroupCriterionOperation: { update: { resourceName: asleep.ref, status: "ENABLED" }, updateMask: "status" } });
      else onGroup(now.ref, { status: "ENABLED", keyword: { text, matchType: next.plan.match } });
    }
    if (newPeople) match("adGroupCriterionOperation", now.hidden, new Map(people.map((p) => [personKey(p), p])), (who) => onGroup(now.ref, { negative: true, ...who }));
    if (newInterests) match("adGroupCriterionOperation", now.interests, new Map([...interests.keys()].map((k) => [k, k])), (userInterestCategory) => onGroup(now.ref, { status: "ENABLED", userInterest: { userInterestCategory } }));

    const shown = now.ads[0];
    if (!shown) ops.push({ adGroupAdOperation: { create: { adGroup: now.ref, status: "ENABLED", ad: { finalUrls: [x.finalUrl], responsiveSearchAd: searchAdTexts(g) } } } });
    for (const ad of now.ads) {
      const change: Record<string, unknown> = {};
      const fields: string[] = [];
      if (ad === shown && !same([ad.headlines.map((h) => h.text), ad.descriptions.map((d) => d.text)], [g.headlines, g.descriptions])) {
        const t = searchAdTexts(g);
        change.responsiveSearchAd = { headlines: pinned(t.headlines, ad.headlines), descriptions: pinned(t.descriptions, ad.descriptions) };
        fields.push("responsiveSearchAd.headlines", "responsiveSearchAd.descriptions");
      }
      if (next.link !== was.link) {
        change.finalUrls = [x.finalUrl];
        fields.push("finalUrls");
      }
      if (fields.length) ops.push({ adOperation: { update: { resourceName: ad.ref, ...change }, updateMask: fields.join(",") } });
    }
  });
  return [...ops, ...fresh];
}

export async function sendChange(f: FetchLike, cfg: GoogleAdsCfg, account: { external_id: string; token: string }, mutateOperations: unknown[]): Promise<void> {
  const { cid, login } = adsIds(account.external_id);
  await requestJson(f, `https://googleads.googleapis.com/${cfg.apiVersion}/customers/${cid}/googleAds:mutate`, { method: "POST", headers: adsHeaders(cfg, account.token, cid, login), json: { mutateOperations } }, googleStudioError);
}

