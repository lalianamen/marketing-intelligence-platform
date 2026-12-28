import { describe, expect, it } from "vitest";
import { moneyTable, type PaymentTouch, salesByChannel, splitMetaSpend, touchChannel } from "@/lib/channelMoney";
import { CHANNELS, type JourneyData, toJourneyRows } from "@/lib/journey";

const none = { src: null, medium: null, campaign: null, content: null, clid: null, ref: null };
const touch = (o: Partial<PaymentTouch>): PaymentTouch => ({ ...none, currency: "USD", buyers: 1, payments: 1, revenue: 10, ...o });

describe("where a buyer came from", () => {
  it.each([
    [{ src: "fb-1a2b3c4d", medium: "paid_social" }, CHANNELS.facebookAds],
    [{ src: "ig-1a2b3c4d", medium: "paid_social" }, CHANNELS.instagramAds],
    [{ content: "ig-1a2b3c4d" }, CHANNELS.instagramAds], // the ad is known, even without utm_medium
    [{ src: "fb-99999999", medium: "social" }, CHANNELS.facebook], // a free post
    [{ src: "gg-99999999" }, CHANNELS.googleAds],
    [{ clid: "gclid", ref: "google.com" }, CHANNELS.googleAds],
    [{ clid: "fbclid", ref: "l.instagram.com" }, CHANNELS.instagram],
    [{ clid: "fbclid" }, CHANNELS.meta], // Meta adds fbclid to free links too: not an ad
    [{ ref: "google.com" }, CHANNELS.googleSearch],
    [{ src: "chatgptcom" }, CHANNELS.ai],
    [{ src: "em-value_nudge_d4" }, CHANNELS.email],
    [{ ref: "com.google.android.gm" }, CHANNELS.email],
    [{ src: "bgensmp", ref: "duckduckgo.com" }, CHANNELS.otherSearch], // the site's own label says nothing
    [{ src: "bgensmp" }, CHANNELS.unknown],
    [{}, CHANNELS.direct],
  ])("%o → %s", (t, channel) => {
    expect(touchChannel({ ...none, ...t }, new Set(["1a2b3c4d"]))).toBe(channel);
  });
});

describe("sales per channel and per ad", () => {
  const known = [
    { key: "1a2b3c4d", name: "Exam video", ref: "c1", channel: CHANNELS.metaAds, spend: 20 },
    { key: null, name: "Brand", ref: "77", channel: CHANNELS.googleAds, spend: 5 },
  ];
  it("finds the ad by its tag or campaign name and leaves other currencies out", () => {
    const s = salesByChannel(
      [
        touch({ src: "fb-1a2b3c4d", revenue: 10 }),
        touch({ src: "ig-1a2b3c4d", buyers: 1, payments: 3, revenue: 50 }),
        touch({ clid: "gclid", campaign: "brand", revenue: 8 }),
        touch({ ref: "google.com", campaign: "brand", revenue: 9 }),
        touch({ currency: "EUR", revenue: 999 }),
      ],
      known,
      new Set(["1a2b3c4d"]),
    );
    expect(s).toMatchObject({ currency: "USD", otherCurrency: true });
    expect(s.ads).toEqual([
      { name: "Exam video", channel: CHANNELS.metaAds, spend: 20, buyers: 2, revenue: 60 },
      { name: "Brand", channel: CHANNELS.googleAds, spend: 5, buyers: 1, revenue: 8 },
    ]);
    expect(s.channels.reduce((a, c) => a + c.revenue, 0)).toBe(77);
  });
  it("splits Meta's spend and never loses the part nobody explained", () => {
    expect(splitMetaSpend(30, [{ platform: "facebook", spend: 12 }, { platform: "instagram", spend: 8 }, { platform: "messenger", spend: 1 }])).toEqual({
      [CHANNELS.facebookAds]: 12, [CHANNELS.instagramAds]: 8, [CHANNELS.metaAds]: 10,
    });
    expect(splitMetaSpend(30, [])).toEqual({ [CHANNELS.metaAds]: 30 });
  });
});

describe("spent → bought → profit", () => {
  const base: JourneyData = {
    status: "ready", range: { from: "2026-12-01", to: "2026-12-28" }, currency: "USD",
    rows: toJourneyRows([{ keys: ["fb", "paid_social", "google", "organic"], values: [10, 1, 1, 15] }]),
    spend: { [CHANNELS.facebookAds]: 20, [CHANNELS.instagramAds]: 30 }, spendCurrency: "USD", spendMixed: false,
    adChannels: [CHANNELS.googleAds, CHANNELS.facebookAds, CHANNELS.instagramAds],
    payments: { status: "ready", currency: "USD", ads: [], otherCurrency: false, channels: [{ channel: CHANNELS.facebookAds, buyers: 2, payments: 5, revenue: 80 }, { channel: CHANNELS.ai, buyers: 3, payments: 3, revenue: 30 }] },
    ga4: { connectionId: "x", setOn: true, hasData: true }, truncated: false,
  };
  it("shows profit and loss per ad channel, and a connected platform without sales too", () => {
    const m = moneyTable(base, "payments");
    expect(m.ads.map((r) => [r.channel, r.spend, r.buyers, r.profit])).toEqual([
      [CHANNELS.facebookAds, 20, 2, 60], [CHANNELS.googleAds, 0, 0, 0], [CHANNELS.instagramAds, 30, 0, -30],
    ]);
    expect(m.adTotal).toMatchObject({ spend: 50, revenue: 80, profit: 30, buyers: 2 });
    expect(m.total).toMatchObject({ revenue: 110, profit: 60 });
    expect(m.best?.channel).toBe(CHANNELS.facebookAds);
  });
  it("GA4's view uses GA4's purchases; different currencies give no profit", () => {
    expect(moneyTable(base, "first").ads.find((r) => r.channel === CHANNELS.facebookAds)).toMatchObject({ buyers: 1, revenue: 15, profit: -5 });
    expect(moneyTable(base, "last").free[0]).toMatchObject({ channel: CHANNELS.googleSearch, buyers: 1 });
    expect(moneyTable({ ...base, spendCurrency: "EUR" }, "payments").adTotal.profit).toBeNull();
  });
});
