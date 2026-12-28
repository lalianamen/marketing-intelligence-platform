import { CHANNELS, channelOf, channelTotals, type JourneyData } from "./journey";
import { parseTag } from "./studio/fileResults";

// "Which ads sell": per channel, what was spent, how many people bought, what they paid and what is
// left after the ads (shared by the server loader and the block in the browser; no server code here).
//
// Two sources of sales. The company's own payments (App database): every payment belongs to the
// place its buyer first came from. Without them, GA4's purchases.

/** Payments of the period that came with the same first touch, as the company's own database keeps it. */
export interface PaymentTouch {
  src: string | null;
  medium: string | null;
  campaign: string | null;
  content: string | null;
  /** Kind of ad click id: gclid, msclkid, fbclid… */
  clid: string | null;
  ref: string | null;
  currency: string | null;
  /** First payments: new buyers. */
  buyers: number;
  /** All payments, renewals included. */
  payments: number;
  revenue: number;
}

/** An ad made in the platform, or a campaign the ad platform reported. */
export interface KnownAd {
  /** Key of the tag in its link (see lib/studio/fileResults.ts); null: made outside the platform. */
  key: string | null;
  name: string;
  /** The ad platform's own campaign id. */
  ref: string | null;
  channel: string;
  spend: number;
}

export interface ChannelSales {
  channel: string;
  buyers: number;
  payments: number;
  revenue: number;
}
export interface AdSales {
  name: string;
  channel: string;
  spend: number;
  buyers: number;
  revenue: number;
}

export interface PaymentsData {
  status: "ready" | "failed";
  currency: string | null;
  channels: ChannelSales[];
  ads: AdSales[];
  /** Payments in another currency exist and are left out. */
  otherCurrency: boolean;
}

export const AD_CHANNELS: string[] = [CHANNELS.googleAds, CHANNELS.facebookAds, CHANNELS.instagramAds, CHANNELS.metaAds, CHANNELS.tiktokAds, CHANNELS.msAds, CHANNELS.otherAds];

const PAID_TAG: Record<string, string> = { facebook: CHANNELS.facebookAds, instagram: CHANNELS.instagramAds, meta: CHANNELS.metaAds, tiktok: CHANNELS.tiktokAds, youtube: CHANNELS.googleAds, google: CHANNELS.googleAds, telegram: CHANNELS.otherAds, x: CHANNELS.otherAds, microsoft: CHANNELS.msAds };
const FREE_TAG: Record<string, string> = { facebook: CHANNELS.facebook, instagram: CHANNELS.instagram, meta: CHANNELS.meta, tiktok: CHANNELS.tiktok, youtube: CHANNELS.youtube, google_business: CHANNELS.maps, telegram: CHANNELS.otherSocial, x: CHANNELS.x };
const PAID = /cpc|ppc|paid|cpm|display/i;

const tagOf = (t: Pick<PaymentTouch, "src" | "content">) => parseTag((t.src ?? "").toLowerCase()) ?? parseTag((t.content ?? "").toLowerCase());

/** The channel of a buyer's first touch. adKeys: tags of the ads (not free posts) made in the platform. */
export function touchChannel(t: Pick<PaymentTouch, "src" | "medium" | "content" | "clid" | "ref">, adKeys: ReadonlySet<string> = new Set()): string {
  const src = (t.src ?? "").trim().toLowerCase();
  const medium = (t.medium ?? "").trim().toLowerCase();
  const ref = (t.ref ?? "").trim().toLowerCase();
  const clid = (t.clid ?? "").toLowerCase();
  const tag = tagOf(t);
  if (tag) {
    const paid = tag.channel === "google" || tag.channel === "microsoft" || adKeys.has(tag.key) || PAID.test(medium);
    return (paid ? PAID_TAG[tag.channel] : FREE_TAG[tag.channel]) ?? CHANNELS.other;
  }
  if (/^(gclid|gbraid|wbraid)$/.test(clid)) return CHANNELS.googleAds;
  if (clid === "msclkid") return CHANNELS.msAds;
  if (clid === "ttclid") return CHANNELS.tiktokAds;
  if (src && medium) return channelOf(src, medium);
  if (/^(em|email|newsletter)([-_]|$)/.test(src)) return CHANNELS.email;
  // A label of the site's own ("chatgptcom") names a channel; any other label tells nothing.
  const known = src ? channelOf(src, "") : CHANNELS.other;
  if (known !== CHANNELS.other && known !== CHANNELS.referral) return known;
  if (ref && ref !== "direct") return /\.android\.gm$/.test(ref) ? CHANNELS.email : channelOf(ref, medium || "referral");
  if (clid === "fbclid") return CHANNELS.meta;
  return src ? CHANNELS.unknown : CHANNELS.direct;
}

/** Payments → channels and ads. Money in a second currency is never added to the first. */
export function salesByChannel(touches: PaymentTouch[], known: KnownAd[], adKeys: ReadonlySet<string>): Omit<PaymentsData, "status"> {
  const perCurrency = new Map<string | null, number>();
  for (const t of touches) perCurrency.set(t.currency, (perCurrency.get(t.currency) ?? 0) + t.payments);
  const currency = [...perCurrency].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

  const channels = new Map<string, ChannelSales>();
  const ads = new Map<string, AdSales>(known.map((a, i) => [String(i), { name: a.name, channel: a.channel, spend: a.spend, buyers: 0, revenue: 0 }]));
  const same = (a: string | null, b: string) => a !== null && a.trim().toLowerCase() === b;
  for (const t of touches) {
    if (t.currency !== currency) continue;
    const channel = touchChannel(t, adKeys);
    const c = channels.get(channel) ?? { channel, buyers: 0, payments: 0, revenue: 0 };
    c.buyers += t.buyers;
    c.payments += t.payments;
    c.revenue += t.revenue;
    channels.set(channel, c);
    if (!AD_CHANNELS.includes(channel)) continue;
    const key = tagOf(t)?.key ?? null;
    const campaign = (t.campaign ?? "").trim().toLowerCase();
    let i = key ? known.findIndex((a) => a.key === key) : -1;
    if (i < 0 && campaign) i = known.findIndex((a) => same(a.ref, campaign) || same(a.name, campaign));
    if (i < 0 && !campaign) continue;
    const id = i >= 0 ? String(i) : `${channel}|${campaign}`;
    const a = ads.get(id) ?? { name: t.campaign!.trim(), channel, spend: 0, buyers: 0, revenue: 0 };
    a.buyers += t.buyers;
    a.revenue += t.revenue;
    ads.set(id, a);
  }
  return {
    currency,
    channels: [...channels.values()],
    ads: [...ads.values()].filter((a) => a.spend > 0 || a.revenue > 0).sort((a, b) => b.revenue - b.spend - (a.revenue - a.spend)).slice(0, 50),
    otherCurrency: perCurrency.size > 1,
  };
}

/** Meta's spend: Facebook and Instagram apart when Meta told us, the rest under the common name. */
export function splitMetaSpend(total: number, byPlatform: { platform: string; spend: number }[]): Record<string, number> {
  const out: Record<string, number> = {};
  const add = (ch: string, v: number) => v > 0 && (out[ch] = (out[ch] ?? 0) + v);
  let told = 0;
  for (const p of byPlatform) {
    const ch = p.platform === "facebook" ? CHANNELS.facebookAds : p.platform === "instagram" ? CHANNELS.instagramAds : CHANNELS.metaAds;
    add(ch, p.spend);
    told += Math.max(0, p.spend);
  }
  if (total - told > 0.01) add(CHANNELS.metaAds, total - told);
  return out;
}

/** Where sales are counted from: the company's payments, GA4's purchase visit, GA4's first visit. */
export type SalesView = "payments" | "last" | "first";

export interface MoneyRow {
  channel: string;
  isAd: boolean;
  spend: number;
  visits: number;
  actions: number;
  buyers: number;
  revenue: number;
  /** Money minus ads; null when the two are in different currencies. */
  profit: number | null;
}

export interface MoneyTable {
  ads: MoneyRow[];
  free: MoneyRow[];
  /** All ad channels together. */
  adTotal: MoneyRow;
  total: MoneyRow;
  currency: string | null;
  /** The ad channel with the best result, when at least one has sold. */
  best: MoneyRow | null;
}

export function moneyTable(d: JourneyData, view: SalesView): MoneyTable {
  const pay = view === "payments" ? d.payments : null;
  const currency = (pay ? pay.currency : d.currency) ?? d.spendCurrency ?? null;
  const comparable = !d.spendMixed && (d.spendCurrency === null || d.spendCurrency === currency);
  const rows = new Map<string, MoneyRow>();
  const profit = (spend: number, revenue: number) => (spend > 0 && !comparable ? null : revenue - spend);
  const row = (channel: string) => {
    const spend = d.spend[channel] ?? 0;
    const r = rows.get(channel) ?? { channel, isAd: AD_CHANNELS.includes(channel) || spend > 0, spend, visits: 0, actions: 0, buyers: 0, revenue: 0, profit: null };
    rows.set(channel, r);
    return r;
  };
  // Connected ad platforms always have their line, so an ad that has not sold yet is seen too.
  for (const ch of [...d.adChannels, ...Object.keys(d.spend)]) row(ch);
  for (const c of channelTotals(d.rows, view === "first" ? "first" : "last")) {
    const r = row(c.channel);
    r.visits = c.m.visits;
    r.actions = c.m.actions;
    if (!pay) {
      r.buyers = c.m.purchases;
      r.revenue = c.m.revenue;
    }
  }
  for (const c of pay?.channels ?? []) {
    const r = row(c.channel);
    r.buyers = c.buyers;
    r.revenue = c.revenue;
  }
  const all = [...rows.values()].map((r) => ({ ...r, profit: profit(r.spend, r.revenue) }));
  const sum = (list: MoneyRow[], isAd: boolean): MoneyRow => {
    const s = (k: "spend" | "visits" | "actions" | "buyers" | "revenue") => list.reduce((a, r) => a + r[k], 0);
    return { channel: "", isAd, spend: s("spend"), visits: s("visits"), actions: s("actions"), buyers: s("buyers"), revenue: s("revenue"), profit: profit(s("spend"), s("revenue")) };
  };
  const order = (a: MoneyRow, b: MoneyRow) => (b.profit ?? 0) - (a.profit ?? 0) || b.revenue - a.revenue || b.buyers - a.buyers || b.visits - a.visits;
  const ads = all.filter((r) => r.isAd).sort(order);
  const free = all.filter((r) => !r.isAd && (r.visits > 0 || r.buyers > 0 || r.revenue > 0 || r.actions > 0)).sort(order);
  const sold = ads.filter((r) => r.spend > 0 && r.revenue > 0 && r.profit !== null);
  return { ads, free, adTotal: sum(ads, true), total: sum(all, false), currency, best: sold[0] ?? null };
}
