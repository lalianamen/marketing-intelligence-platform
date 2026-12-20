import { adsFetch, GOOGLE_ADS_SCOPE, type FetchLike, parseAdsAccountId, postJson, refreshAccessToken } from "./google";
import { type Connector, ConnectorError, type FetchContext, type FetchResult, type ProviderDailyRecord } from "./types";

// GOOGLE ADS LIVE connector — Google Ads API REST `googleAds:searchStream` (GAQL).
// Grain: campaign x day (segments.date) in the ACCOUNT's time zone and currency.
// Metrics: impressions, clicks, cost_micros → spend, conversions (ad-platform,
// per the account's conversion settings), conversions_value → attributed revenue.
// Access: OAuth scope adwords + a Google Cloud project with Google Ads API
// access. An OAuth login alone does not grant report access: the signed-in
// user must have access to the customer account; manager access needs
// login-customer-id: accounts reached through a manager are stored as
// "client~manager" (see parseAdsAccountId). Since 2026-09 Google ties API
// access to the Cloud project; the developer-token header is optional and
// ignored. Status: unit-tested against mocked HTTP; NOT verified live.
//
// Local Services Ads (Google Guaranteed): their spend comes with the campaign rows (channel
// type LOCAL_SERVICES). Their leads are a separate resource without metrics
// (local_services_lead): when the account has an LSA campaign, one more query counts leads per
// campaign and day (the day the lead came in, account time zone) into `leads`. Only the lead
// type, status and whether it was charged are read: never the customer's name, phone or notes.

export function buildGaql(from: string, to: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw new Error("invalid dates");
  return [
    "SELECT segments.date, customer.id, customer.descriptive_name, customer.currency_code, customer.time_zone,",
    "campaign.id, campaign.name, campaign.advertising_channel_type, metrics.impressions, metrics.clicks, metrics.cost_micros,",
    "metrics.conversions, metrics.conversions_value",
    "FROM campaign",
    `WHERE segments.date BETWEEN '${from}' AND '${to}'`,
  ].join(" ");
}

/**
 * Google Ads by the city the person was in (user_location_view, physical location), for the zones
 * map. Rows without a known city are not returned with this segment; that is fine for a map.
 */
export function buildGeoGaql(from: string, to: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw new Error("invalid dates");
  return [
    "SELECT segments.date, segments.geo_target_city, campaign.name, metrics.clicks, metrics.cost_micros, metrics.conversions",
    "FROM user_location_view",
    `WHERE segments.date BETWEEN '${from}' AND '${to}' AND metrics.impressions > 0`,
  ].join(" ");
}

/** Names of geo target constants ("geoTargetConstants/1014221" → "Glendale,California,United States"). */
export function buildGeoNamesGaql(ids: string[]): string {
  const ok = ids.filter((x) => /^geoTargetConstants\/\d{1,12}$/.test(x)).slice(0, 1000);
  if (!ok.length) throw new Error("no geo ids");
  return `SELECT geo_target_constant.resource_name, geo_target_constant.canonical_name FROM geo_target_constant WHERE geo_target_constant.resource_name IN (${ok.map((x) => `'${x}'`).join(", ")})`;
}

interface GeoRow {
  segments?: { date?: string; geoTargetCity?: string };
  campaign?: { name?: string };
  metrics?: { clicks?: string | number; costMicros?: string | number; conversions?: number };
}

/** "Glendale,California,United States" → place parts (city, state, country). */
export function splitCanonical(name: string): { country: string; region: string; city: string } {
  const parts = name.split(",").map((x) => x.trim()).filter(Boolean);
  if (parts.length >= 3) return { city: parts[0]!, region: parts[parts.length - 2]!, country: parts[parts.length - 1]! };
  if (parts.length === 2) return { city: parts[0]!, region: "", country: parts[1]! };
  return { city: "", region: "", country: parts[0] ?? "" };
}

/** Day × city × campaign sums for the zones map; ids are resolved to names by the caller. */
export function sumGeo(rows: GeoRow[], from: string, to: string): Map<string, { date: string; geo: string; campaign: string; clicks: number; spend: number; conversions: number }> {
  const out = new Map<string, { date: string; geo: string; campaign: string; clicks: number; spend: number; conversions: number }>();
  for (const r of rows) {
    const date = r.segments?.date ?? "";
    const geo = r.segments?.geoTargetCity ?? "";
    if (!geo || !date || date < from || date > to) continue;
    const campaign = r.campaign?.name ?? "";
    const k = `${date}|${geo}|${campaign}`;
    const d = out.get(k) ?? { date, geo, campaign, clicks: 0, spend: 0, conversions: 0 };
    d.clicks += Number(r.metrics?.clicks ?? 0) || 0;
    d.spend += (Number(r.metrics?.costMicros ?? 0) || 0) / 1_000_000;
    d.conversions += Number(r.metrics?.conversions ?? 0) || 0;
    out.set(k, d);
  }
  return out;
}

/**
 * Local Services leads. The resource has no metrics and no segments.date, so it is not filtered
 * by date here (GAQL date filters on its date-time field are not documented); leads outside the
 * window are dropped in code. A local business has a few hundred leads a year at most.
 */
export function buildLsaGaql(): string {
  return [
    "SELECT local_services_lead.id, local_services_lead.creation_date_time, local_services_lead.lead_type,",
    "local_services_lead.lead_status, local_services_lead.lead_charged, campaign.id, campaign.name",
    "FROM local_services_lead",
  ].join(" ");
}

interface LsaRow {
  localServicesLead?: { id?: string; creationDateTime?: string; leadType?: string; leadStatus?: string; leadCharged?: boolean };
  campaign?: { id?: string; name?: string };
}

/** Lead counts of one LSA campaign on one day, by kind. */
export interface LsaDay {
  campaignId: string;
  campaignName: string | null;
  date: string;
  leads: number;
  phone_calls: number;
  messages: number;
  bookings: number;
  other: number;
  charged: number;
}

/** Counts leads per campaign and day inside [from, to]. Leads Google wiped (spam, test) are not counted. */
export function countLsaLeads(rows: LsaRow[], from: string, to: string): LsaDay[] {
  const out = new Map<string, LsaDay>();
  for (const r of rows) {
    const l = r.localServicesLead;
    const date = l?.creationDateTime?.slice(0, 10) ?? "";
    if (!l || !r.campaign?.id || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date < from || date > to) continue;
    if (l.leadStatus === "WIPED_OUT") continue;
    const key = `${r.campaign.id}|${date}`;
    const d = out.get(key) ?? { campaignId: String(r.campaign.id), campaignName: r.campaign.name ?? null, date, leads: 0, phone_calls: 0, messages: 0, bookings: 0, other: 0, charged: 0 };
    d.leads++;
    if (l.leadType === "PHONE_CALL") d.phone_calls++;
    else if (l.leadType === "MESSAGE") d.messages++;
    else if (l.leadType === "BOOKING") d.bookings++;
    else d.other++;
    if (l.leadCharged) d.charged++;
    out.set(key, d);
  }
  return [...out.values()].sort((a, b) => (a.date + a.campaignId).localeCompare(b.date + b.campaignId));
}

interface AdsRow {
  segments?: { date?: string };
  customer?: { id?: string; descriptiveName?: string; currencyCode?: string; timeZone?: string };
  campaign?: { id?: string; name?: string; advertisingChannelType?: string };
  metrics?: { impressions?: string; clicks?: string; costMicros?: string; conversions?: number; conversionsValue?: number };
}

export class GoogleAdsConnector implements Connector {
  readonly providerId = "google_ads" as const;
  readonly origin = "google_ads" as const;
  readonly mode = "live" as const;
  readonly requiredScopes = [GOOGLE_ADS_SCOPE] as const;
  // Conversions can be attributed back to the click date for the length of the
  // conversion window, so recent days are re-fetched and marked preliminary.
  readonly finalizationDays = 14;
  readonly lookbackDays = 14;

  constructor(
    private readonly cfg: {
      clientId: string;
      clientSecret: string;
      apiVersion: string;
      developerToken?: string;
      loginCustomerId?: string;
      fetch?: FetchLike;
    },
  ) {}

  async fetchDaily(ctx: FetchContext): Promise<FetchResult> {
    if (!ctx.credentials) throw new ConnectorError("auth_expired", "google_ads: connection has no stored authorization");
    const parsed = parseAdsAccountId(ctx.externalAccountId);
    if (!parsed) throw new ConnectorError("invalid_request", "google_ads: customer id must be 10 digits");
    const customerId = parsed.customerId;
    if (!/^v\d{1,3}$/.test(this.cfg.apiVersion)) throw new ConnectorError("not_configured", "google_ads: invalid API version");
    const f = adsFetch(this.cfg.fetch ?? fetch);
    const accessToken = await refreshAccessToken(this.cfg, ctx.credentials.refreshToken);
    const headers: Record<string, string> = { authorization: `Bearer ${accessToken}` };
    if (this.cfg.developerToken) headers["developer-token"] = this.cfg.developerToken;
    const login = parsed.loginCustomerId ?? this.cfg.loginCustomerId?.replace(/-/g, "");
    if (login) headers["login-customer-id"] = login;

    const { json, calls } = await postJson(
      f,
      `https://googleads.googleapis.com/${this.cfg.apiVersion}/customers/${customerId}/googleAds:searchStream`,
      headers,
      { query: buildGaql(ctx.window.from, ctx.window.to) },
      "google_ads",
    );
    const batches = (Array.isArray(json) ? json : [json]) as { results?: AdsRow[] }[];
    const records: ProviderDailyRecord[] = [];
    let account: AdsRow["customer"] | undefined;
    const lsaCampaigns = new Set<string>();
    for (const batch of batches) {
      for (const r of batch.results ?? []) {
        if (!r.segments?.date || !r.campaign?.id) continue;
        account ??= r.customer;
        const isLsa = r.campaign.advertisingChannelType === "LOCAL_SERVICES";
        if (isLsa) lsaCampaigns.add(String(r.campaign.id));
        const costMicros = r.metrics?.costMicros !== undefined ? Number(r.metrics.costMicros) : null;
        records.push({
          date: r.segments.date,
          account_id: customerId,
          account_name: r.customer?.descriptiveName ?? null,
          campaign_id: String(r.campaign.id),
          campaign_name: r.campaign.name ?? null,
          currency: r.customer?.currencyCode ?? null,
          timezone: r.customer?.timeZone ?? ctx.companyTimezone,
          metrics: {
            impressions: r.metrics?.impressions !== undefined ? Number(r.metrics.impressions) : 0,
            clicks: r.metrics?.clicks !== undefined ? Number(r.metrics.clicks) : 0,
            spend: costMicros === null ? 0 : costMicros / 1_000_000,
            sessions: null,
            conversions: r.metrics?.conversions ?? 0,
            conversion_type: "ad_platform_conversion",
            leads: isLsa ? 0 : null,
            attributed_revenue: r.metrics?.conversionsValue ?? 0,
            billed_revenue: null,
          },
          raw: r as Record<string, unknown>,
        });
      }
    }
    // Local Services leads, only when the account has an LSA campaign (other accounts get no data
    // from this resource). A failure here never loses the ad numbers above: it becomes a note.
    const notes: string[] = [];
    let lsaCalls = 0;
    if (lsaCampaigns.size) {
      try {
        const lsa = await postJson(f, `https://googleads.googleapis.com/${this.cfg.apiVersion}/customers/${customerId}/googleAds:searchStream`, headers, { query: buildLsaGaql() }, "google_ads");
        lsaCalls = lsa.calls;
        const rows = ((Array.isArray(lsa.json) ? lsa.json : [lsa.json]) as { results?: LsaRow[] }[]).flatMap((b) => b.results ?? []);
        mergeLsaLeads(records, countLsaLeads(rows, ctx.window.from, ctx.window.to), {
          accountId: customerId,
          accountName: account?.descriptiveName ?? null,
          currency: account?.currencyCode ?? null,
          timezone: account?.timeZone ?? ctx.companyTimezone,
        });
      } catch (err) {
        if (err instanceof ConnectorError && err.code === "auth_expired") throw err;
        notes.push(`Local Services leads did not load: ${(err as Error).message}`);
      }
    }
    // Zones map: the same money by the city people were in (own small set, not counted twice).
    let geoCalls = 0;
    if (records.length) {
      try {
        const url = `https://googleads.googleapis.com/${this.cfg.apiVersion}/customers/${customerId}/googleAds:searchStream`;
        const geo = await postJson(f, url, headers, { query: buildGeoGaql(ctx.window.from, ctx.window.to) }, "google_ads");
        geoCalls += geo.calls;
        const sums = sumGeo(((Array.isArray(geo.json) ? geo.json : [geo.json]) as { results?: GeoRow[] }[]).flatMap((b) => b.results ?? []), ctx.window.from, ctx.window.to);
        const ids = [...new Set([...sums.values()].map((d) => d.geo))];
        const names = new Map<string, string>();
        for (let i = 0; i < ids.length; i += 1000) {
          const n = await postJson(f, url, headers, { query: buildGeoNamesGaql(ids.slice(i, i + 1000)) }, "google_ads");
          geoCalls += n.calls;
          for (const b of (Array.isArray(n.json) ? n.json : [n.json]) as { results?: { geoTargetConstant?: { resourceName?: string; canonicalName?: string } }[] }[]) {
            for (const r of b.results ?? []) if (r.geoTargetConstant?.resourceName) names.set(r.geoTargetConstant.resourceName, r.geoTargetConstant.canonicalName ?? "");
          }
        }
        for (const d of sums.values()) {
          const place = splitCanonical(names.get(d.geo) ?? "");
          if (!place.city) continue;
          records.push({
            date: d.date,
            account_id: customerId,
            account_name: account?.descriptiveName ?? null,
            campaign_id: "geo",
            campaign_name: d.campaign || null,
            currency: account?.currencyCode ?? null,
            timezone: account?.timeZone ?? ctx.companyTimezone,
            metrics: { impressions: null, clicks: null, spend: null, sessions: null, conversions: null, conversion_type: null, leads: null, attributed_revenue: null, billed_revenue: null },
            raw: { date: d.date, ...place, campaign_name: d.campaign, clicks: d.clicks, spend: Math.round(d.spend * 100) / 100, conversions: d.conversions },
            role: "table",
            rawSource: "google_ads_geo",
            rawKey: `geo\u001f${d.geo}\u001f${d.campaign}`,
          });
        }
      } catch (err) {
        if (err instanceof ConnectorError && err.code === "auth_expired") throw err;
        notes.push(`Ads by city (zones map) did not load: ${(err as Error).message}`);
      }
    }
    // searchStream returns the complete result set for the query or fails.
    return { records, apiCalls: calls + 1 + lsaCalls + geoCalls, complete: true, notes };
  }
}

/**
 * Puts LSA lead counts on the campaign-day rows. A day with leads but no ad numbers (the campaign
 * row is missing when nothing was shown that day) gets its own row with zero spend.
 */
export function mergeLsaLeads(
  records: ProviderDailyRecord[],
  days: LsaDay[],
  acc: { accountId: string; accountName: string | null; currency: string | null; timezone: string },
): void {
  const byKey = new Map(records.map((r) => [`${r.campaign_id}|${r.date}`, r]));
  for (const d of days) {
    const lsa = { leads: d.leads, phone_calls: d.phone_calls, messages: d.messages, bookings: d.bookings, other: d.other, charged: d.charged };
    const found = byKey.get(`${d.campaignId}|${d.date}`);
    if (found) {
      found.metrics.leads = d.leads;
      found.raw = { ...found.raw, local_services_leads: lsa };
      continue;
    }
    records.push({
      date: d.date,
      account_id: acc.accountId,
      account_name: acc.accountName,
      campaign_id: d.campaignId,
      campaign_name: d.campaignName,
      currency: acc.currency,
      timezone: acc.timezone,
      metrics: { impressions: 0, clicks: 0, spend: 0, sessions: null, conversions: 0, conversion_type: "ad_platform_conversion", leads: d.leads, attributed_revenue: 0, billed_revenue: null },
      raw: { campaign: { id: d.campaignId, name: d.campaignName, advertisingChannelType: "LOCAL_SERVICES" }, segments: { date: d.date }, local_services_leads: lsa },
    });
  }
}
