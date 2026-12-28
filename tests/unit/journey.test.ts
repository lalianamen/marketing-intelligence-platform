import { describe, expect, it } from "vitest";
import { CHANNELS, channelOf, defaultMetric, summarize, toJourneyRows } from "@/lib/journey";

describe("buyer journey channels", () => {
  it("groups GA4 source / medium into plain channels", () => {
    expect(channelOf("(direct)", "(none)")).toBe(CHANNELS.direct);
    expect(channelOf("google", "cpc")).toBe(CHANNELS.googleAds);
    expect(channelOf("google", "organic")).toBe(CHANNELS.googleSearch);
    expect(channelOf("facebook", "paid")).toBe(CHANNELS.facebookAds);
    expect(channelOf("ig", "paid_social")).toBe(CHANNELS.instagramAds);
    expect(channelOf("an", "paid_social")).toBe(CHANNELS.metaAds);
    expect(channelOf("m.facebook.com", "referral")).toBe(CHANNELS.facebook);
    expect(channelOf("l.instagram.com", "referral")).toBe(CHANNELS.instagram);
    expect(channelOf("chatgpt.com", "referral")).toBe(CHANNELS.ai);
    expect(channelOf("bing", "organic")).toBe(CHANNELS.bingSearch);
    expect(channelOf("gmb", "organic")).toBe(CHANNELS.maps);
    expect(channelOf("newsletter", "email")).toBe(CHANNELS.email);
    expect(channelOf("tiktok", "cpc")).toBe(CHANNELS.tiktokAds);
    expect(channelOf("yelp.com", "referral")).toBe(CHANNELS.yelp);
    expect(channelOf("yelp", "cpc")).toBe(CHANNELS.yelp);
    expect(channelOf("partner-site.com", "referral")).toBe(CHANNELS.referral);
    expect(channelOf("(not set)", "(not set)")).toBe(CHANNELS.unknown);
  });

  it("adds up pairs and tells how many bought through the same channel", () => {
    const rows = toJourneyRows([
      { keys: ["facebook", "paid", "google", "organic"], values: [10, 2, 2, 200] },
      { keys: ["fb", "cpc", "google", "organic"], values: [5, 1, 1, 100] },
      { keys: ["google", "organic", "google", "organic"], values: [20, 1, 1, 50] },
      { keys: ["(direct)", "(none)", "(direct)", "(none)"], values: [30, 0, 0, 0] },
    ]);
    expect(rows).toHaveLength(3);
    const s = summarize(rows, "purchases");
    expect(s.total).toBe(4);
    expect(s.same).toBe(1);
    expect(s.byFirst[0]).toEqual({ channel: CHANNELS.facebookAds, value: 3 });
    expect(s.byLast).toEqual([{ channel: CHANNELS.googleSearch, value: 4 }]);
    expect(summarize(rows, "revenue", { first: CHANNELS.googleSearch }).total).toBe(50);
    expect(defaultMetric(rows)).toBe("purchases");
    expect(defaultMetric(toJourneyRows([{ keys: ["a", "b", "c", "d"], values: [3, 1, 0, 0] }]))).toBe("actions");
  });
});

describe("buyer path in the universal block", () => {
  it("a universal block can show the buyer path without any numbers", async () => {
    const { sanitizeBlocks } = await import("@/lib/boards");
    const [b] = sanitizeBlocks([{ id: "a1", type: "metric", title: "Path", series: [], chart: "journey", grain: "week", compare: false, width: "full", own: [] }]);
    expect(b).toMatchObject({ type: "metric", chart: "journey", series: [] });
  });
});

describe("purchases by channel", () => {
  it("adds up each channel and puts ad spend on the right channel", async () => {
    const { channelTotals, spendChannel } = await import("@/lib/journey");
    const rows = toJourneyRows([
      { keys: ["facebook", "paid", "google", "organic"], values: [10, 2, 2, 200] },
      { keys: ["google", "organic", "google", "organic"], values: [20, 1, 1, 50] },
      { keys: ["chatgpt.com", "referral", "chatgpt.com", "referral"], values: [5, 1, 1, 30] },
    ]);
    const last = channelTotals(rows, "last");
    expect(last[0]).toMatchObject({ channel: CHANNELS.googleSearch, m: { purchases: 3, revenue: 250, visits: 30 } });
    expect(last[1]!.channel).toBe(CHANNELS.ai);
    expect(channelTotals(rows, "first")[0]!.channel).toBe(CHANNELS.facebookAds);
    expect(spendChannel("meta_ads", "meta_ads")).toBe(CHANNELS.metaAds);
    expect(spendChannel("google_ads", "google_ads")).toBe(CHANNELS.googleAds);
    expect(spendChannel("csv", "tiktok")).toBe(CHANNELS.tiktokAds);
  });
});
