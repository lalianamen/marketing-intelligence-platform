import "server-only";
import { unstable_cache } from "next/cache";
import { requireCompanyAccess, requireTab } from "./auth/authz";
import { type ClientFactory, decodeSecret, loadPaymentTouches } from "./connectors/appDatabase";
import { META_SPLIT_SOURCE } from "./connectors/meta";
import { decryptSecret } from "./crypto";
import type { Queryable } from "./db";
import { getResourceForCompany, toDatasetRef } from "./registry/registry";
import type { Warehouse, WarehouseProvider } from "./warehouse/types";
import { type KnownAd, type PaymentsData, type PaymentTouch, salesByChannel, splitMetaSpend } from "../lib/channelMoney";
import { CHANNELS, spendChannel, toJourneyRows, type JourneyData } from "../lib/journey";
import { placementKey, siteHost } from "../lib/studio/fileResults";

// Buyer journey and "which ads sell". Visits: the person's first source × the source of the visit,
// from GA4's own small set (raw source "ga4_journey", switched on from the widget), added up in the
// warehouse per source pair and grouped into plain channels here. Spend: the connected ad platforms.
// Sales: the company's own payments when its database is connected, asked live and remembered for
// ten minutes; otherwise GA4's purchases.

const MAX_ROWS = 5000;
const KEEP_S = 600;

export type PaymentsCache = (key: string[], load: () => Promise<PaymentTouch[]>) => Promise<PaymentTouch[]>;
const nextCache: PaymentsCache = (key, load) => unstable_cache(load, ["payment-touches", ...key], { revalidate: KEEP_S })();

/** Lines shown for a connected ad platform even before it spends. */
const PLATFORM_CHANNELS: Record<string, string[]> = { google_ads: [CHANNELS.googleAds], microsoft_ads: [CHANNELS.msAds], meta_ads: [CHANNELS.facebookAds, CHANNELS.instagramAds] };

interface Conn {
  id: string;
  provider_id: string;
  mode: string;
  status: string;
  settings: { ga4_journey?: boolean } | null;
}

export async function loadJourney(
  db: Queryable,
  getWarehouse: (p: WarehouseProvider) => Promise<Warehouse>,
  userId: string,
  companyId: string,
  range: { from: string; to: string },
  opts: { encryptionKey?: string | null; cache?: PaymentsCache; factory?: ClientFactory } = {},
): Promise<JourneyData> {
  await requireCompanyAccess(db, userId, companyId, "read");
  await requireTab(db, userId, companyId, ["dashboard", "analytics"]);
  const empty = (status: JourneyData["status"]): JourneyData => ({ status, range, rows: [], currency: null, spend: {}, spendCurrency: null, spendMixed: false, adChannels: [], payments: null, ga4: null, truncated: false });
  const resource = await getResourceForCompany(db, companyId);
  if (!resource) return empty("no_dataset");
  if (resource.status !== "ready") return empty("preparing");

  const conns = (
    await db.query<Conn>(
      `select id, provider_id, mode, status, settings from public.company_connections
        where company_id = $1 and status <> 'disconnected' and provider_id in ('ga4', 'google_ads', 'microsoft_ads', 'meta_ads', 'app_database') order by created_at`,
      [companyId],
    )
  ).rows;
  const of = (provider: string) => conns.filter((c) => c.provider_id === provider);
  const runsOf = async (list: Conn[]) =>
    list.length ? (await db.query<{ id: string }>(`select id from public.sync_runs where connection_id = any($1::uuid[])`, [list.map((c) => c.id)])).rows.map((r) => r.id) : [];
  const ga4 = of("ga4");
  const [ga4Runs, metaRuns] = await Promise.all([runsOf(ga4), runsOf(of("meta_ads"))]);

  const wh = await getWarehouse(resource.provider);
  const ref = toDatasetRef(resource);
  const app = of("app_database").find((c) => c.mode === "live" && ["connected", "error"].includes(c.status));
  const [raw, daily, touches] = await Promise.all([
    ga4Runs.length
      ? wh.rawGroupSums(ref, {
          syncRunIds: ga4Runs,
          source: "ga4_journey",
          range,
          dims: ["firstUserSource", "firstUserMedium", "sessionSource", "sessionMedium"],
          sums: ["sessions", "keyEvents", "transactions", "totalRevenue"],
          limit: MAX_ROWS,
        })
      : [],
    wh.queryDaily(ref, range),
    app && opts.encryptionKey ? askPayments(db, companyId, app.id, range, opts.encryptionKey, opts) : null,
  ]);

  const spend: Record<string, number> = {};
  const add = (ch: string, v: number) => (spend[ch] = (spend[ch] ?? 0) + v);
  const currencies = new Set<string>();
  let metaSpend = 0;
  for (const r of daily.rows) {
    if (!r.spend) continue;
    if (r.currency) currencies.add(r.currency);
    if (r.origin === "meta_ads") metaSpend += r.spend;
    else add(spendChannel(r.origin, r.source), r.spend);
  }
  if (metaSpend > 0) {
    const split = metaRuns.length ? await wh.rawGroupSums(ref, { syncRunIds: metaRuns, source: META_SPLIT_SOURCE, range, dims: ["platform"], sums: ["spend"], limit: 20 }) : [];
    for (const [ch, v] of Object.entries(splitMetaSpend(metaSpend, split.map((r) => ({ platform: r.keys[0] ?? "", spend: r.values[0] ?? 0 }))))) add(ch, v);
  }

  let payments: PaymentsData | null = null;
  if (touches === "failed") payments = { status: "failed", currency: null, channels: [], ads: [], otherCurrency: false };
  else if (touches) {
    const { known, adKeys } = await knownAds(db, companyId, Object.keys(spend).length ? (await wh.queryCampaigns(ref, range, 200)).rows : []);
    payments = { status: "ready", ...salesByChannel(touches, known, adKeys) };
  }

  const currency = daily.rows.find((r) => r.origin === "ga4" && r.currency)?.currency ?? daily.rows.find((r) => r.currency)?.currency ?? null;
  return {
    status: "ready",
    range,
    rows: toJourneyRows(raw),
    currency,
    spend,
    spendCurrency: currencies.size === 1 ? [...currencies][0]! : null,
    spendMixed: currencies.size > 1,
    adChannels: [...new Set(conns.flatMap((c) => PLATFORM_CHANNELS[c.provider_id] ?? []))],
    payments,
    ga4: ga4[0] ? { connectionId: ga4[0].id, setOn: ga4.some((c) => c.settings?.ga4_journey === true), hasData: raw.length > 0 } : null,
    truncated: raw.length >= MAX_ROWS,
  };
}

/** The company's own payments by first touch. A silent database never breaks the dashboard. */
async function askPayments(db: Queryable, companyId: string, connectionId: string, range: { from: string; to: string }, key: string, opts: { cache?: PaymentsCache; factory?: ClientFactory }): Promise<PaymentTouch[] | "failed"> {
  try {
    const r = (
      await db.query<{ ciphertext: string; timezone: string; website: string | null }>(
        `select s.ciphertext, co.timezone, co.website from public.connection_secrets s join public.companies co on co.id = s.company_id where s.connection_id = $1 and s.company_id = $2`,
        [connectionId, companyId],
      )
    ).rows[0];
    if (!r) return "failed";
    return await (opts.cache ?? nextCache)([companyId, connectionId, range.from, range.to], () =>
      loadPaymentTouches(decodeSecret(decryptSecret(r.ciphertext, key, connectionId)), { ...range, timezone: r.timezone, ownHost: siteHost(r.website) }, opts.factory),
    );
  } catch (err) {
    console.error(JSON.stringify({ level: "warn", msg: "journey.payments_failed", error: String((err as Error)?.message ?? "").slice(0, 200) }));
    return "failed";
  }
}

const STUDIO_CHANNEL: Record<string, string> = { meta_ads: CHANNELS.metaAds, google_ads: CHANNELS.googleAds, microsoft_ads: CHANNELS.msAds, tiktok_ads: CHANNELS.tiktokAds };

/** Ads made in the platform (found by the tag in their link) and campaigns the ad platforms reported, with their spend. */
async function knownAds(db: Queryable, companyId: string, campaigns: { origin: string; source: string; campaign_id: string; campaign_name: string | null; spend: number | null }[]): Promise<{ known: KnownAd[]; adKeys: Set<string> }> {
  const made = (
    await db.query<{ id: string; name: string; platform: string; ref: string | null }>(
      `select c.id, c.name, a.platform, coalesce(c.state->>'campaign_id', c.state->>'campaign') as ref
         from public.studio_campaigns c join public.studio_accounts a on a.id = c.account_id where c.company_id = $1 order by c.created_at desc limit 1000`,
      [companyId],
    )
  ).rows;
  const left = new Map(campaigns.filter((c) => (c.spend ?? 0) > 0).map((c) => [`${c.origin}|${c.campaign_id}`, c]));
  // Google's own name of a campaign is "customers/1/campaigns/2"; its reports say just "2".
  const known: KnownAd[] = made.map(({ ref, ...rest }) => ({ ...rest, ref: ref?.split("/").pop() ?? null })).map((m) => {
    const id = `${m.platform}|${m.ref}`;
    const spend = left.get(id)?.spend ?? 0;
    left.delete(id);
    return { key: placementKey(m.id), name: m.name, ref: m.ref, channel: STUDIO_CHANNEL[m.platform] ?? CHANNELS.otherAds, spend };
  });
  for (const c of left.values()) known.push({ key: null, name: c.campaign_name || c.campaign_id, ref: c.campaign_id, channel: spendChannel(c.origin, c.source), spend: c.spend ?? 0 });
  return { known, adKeys: new Set(made.map((m) => placementKey(m.id))) };
}
