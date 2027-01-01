import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { makeT } from "@/lib/i18n";
import { CHANNELS } from "@/lib/journey";
import type { Advice } from "@/lib/studio/adPath";
import { type AdLine, actionText, chooseAction, lastWeek, nextSend, pushMessage, type WeekFacts } from "@/lib/weekly";
import { parseDevice } from "@/server/weekly/push";

const none = { now: null, before: null };
const ad = (o: Partial<AdLine> = {}): AdLine => ({ channel: CHANNELS.googleAds, spend: 54, visits: 39, actions: 0, buyers: 0, revenue: 0, profit: -54, ...o });
const facts = (o: Partial<WeekFacts> = {}): WeekFacts => ({
  from: "2026-12-21", to: "2026-12-27", businessType: "digital_products", spend: { now: 54, before: 0 }, spendCurrency: "USD", revenue: { now: 240, before: 200 }, currency: "USD",
  sales: { now: 5, before: 4 }, leads: none, visits: { now: 300, before: 280 }, ads: [ad()], bestFree: null, broken: [], paymentsFailed: false, sample: false, ...o,
});
const title = (f: WeekFacts) => chooseAction(f).title;

describe("the week", () => {
  it("is the last full Monday to Sunday", () => {
    expect(lastWeek("2026-12-31")).toEqual({ from: "2026-12-21", to: "2026-12-27" });
    expect(lastWeek("2027-01-04")).toEqual({ from: "2026-12-28", to: "2027-01-03" }); // Monday
    expect(lastWeek("2027-01-03")).toEqual({ from: "2026-12-21", to: "2026-12-27" }); // Sunday: not over yet
  });
  it("goes out on Monday at 9 in the company's time zone, in summer and in winter", () => {
    const la = "America/Los_Angeles";
    expect(nextSend(new Date("2027-01-01T00:30:00Z"), la).toISOString()).toBe("2027-01-04T17:00:00.000Z");
    expect(nextSend(new Date("2027-01-04T16:59:00Z"), la).toISOString()).toBe("2027-01-04T17:00:00.000Z");
    expect(nextSend(new Date("2027-01-04T17:00:00Z"), la).toISOString()).toBe("2027-01-11T17:00:00.000Z");
    expect(nextSend(new Date("2027-03-10T12:00:00Z"), la).toISOString()).toBe("2027-03-15T16:00:00.000Z");
  });
});

describe("one thing to do", () => {
  it("a source that stopped comes before everything else", () => {
    const a = chooseAction(facts({ broken: [{ id: "c1", name: "Google Ads" }] }));
    expect([a.title, a.href]).toEqual(["Check the connection with {source}", "/app/connections/c1"]);
  });
  it("judges an ad only when enough people came", () => {
    expect(title(facts())).toBe("Look at who sees the ad “{channel}”");
    expect(title(facts({ ads: [ad({ visits: 12 })] }))).toBe("Change nothing this week");
    expect(title(facts({ ads: [ad({ actions: 18 })] }))).toBe("See where people from the ad stop");
    expect(title(facts({ ads: [ad({ visits: 0 })] }))).toBe("Check where the ad “{channel}” leads");
  });
  it("money: add to what earns, not to what loses; silent while payments are unknown", () => {
    expect(title(facts({ ads: [ad({ buyers: 3, revenue: 150, profit: 96 })] }))).toBe("Add a little money to “{channel}”");
    expect(title(facts({ ads: [ad({ buyers: 1, revenue: 20, profit: -34 })] }))).toBe("Do not add money to “{channel}” yet");
    expect(title(facts({ paymentsFailed: true, ads: [ad({ actions: 5 })] }))).toBe("Change nothing this week");
  });
  it("a business that works by phone is told to answer; no visits from a call ad is no mistake", () => {
    expect(title(facts({ businessType: "local_service", ads: [ad({ actions: 6 })] }))).toBe("Call back everyone who wrote or called");
    expect(title(facts({ businessType: "local_service", ads: [ad({ visits: 0 })] }))).toBe("Change nothing this week");
    expect(title(facts({ ads: [ad({ channel: CHANNELS.yelp, visits: 0 })] }))).toBe("Change nothing this week");
  });
  it("the ads' own advice goes before the general rules, a broken source before both", () => {
    const term: Advice = { kind: "term", campaign: "a", name: "LICENA", platform: "google_ads", subject: "cslb", text: "People searched “{text}”: {money} spent for {clicks} clicks since {since}, nobody signed up. Stop showing the ad for it?", vars: { text: "cslb", money: "$18.00", clicks: "9", since: "2026-12-21" }, early: true, spend: 18, href: "/app/search-ads" };
    expect(actionText(chooseAction(facts(), term), makeT("en")).title).toBe("Stop showing the ad for “cslb”?");
    expect(actionText(chooseAction(facts(), term), makeT("ru")).why).toContain("$18.00");
    expect(chooseAction(facts({ broken: [{ id: "c1", name: "Google Ads" }] }), term).href).toBe("/app/connections/c1");
    const count: Advice = { ...term, kind: "count_words", vars: { name: "LICENA" } };
    expect(chooseAction(facts(), count).title).toBe("Look at who sees the ad “{channel}”");
    expect(chooseAction(facts({ ads: [ad({ visits: 12 })] }), count).title).toBe("Start counting sign-ups by phrase");
  });
  it("no ads: a free post; nothing connected: connect", () => {
    const f = facts({ spend: none, ads: [], bestFree: { channel: CHANNELS.googleSearch, visits: 120 } });
    expect(actionText(chooseAction(f), makeT("ru")).why).toContain("«Поиск Google»: 120");
    expect(title(facts({ spend: none, revenue: none, sales: none, visits: none, ads: null }))).toBe("Connect your ads and your website");
  });
});

describe("the notification", () => {
  it("says it in the reader's language", () => {
    const f = facts();
    expect(pushMessage("LICENA", f, chooseAction(f), "ru")).toEqual({
      title: "LICENA: итоги недели",
      body: "Потрачено на рекламу: $54.00\nРеклама принесла: заходов 39, покупок 0\nВесь бизнес: $240.00, продаж 5\nСделать: Посмотрите, кому показывают рекламу «Google Ads»",
    });
  });
  it("does not call an unknown number of purchases zero", () => {
    expect(pushMessage("A", facts({ paymentsFailed: true }), null, "en").body).not.toContain("purchases");
    expect(pushMessage("A", facts({ businessType: "local_service" }), null, "en").body).not.toContain("purchases");
  });
});

describe("the phone's address", () => {
  const keys = { p256dh: "B".repeat(87), auth: "a".repeat(22) };
  it("only the browsers' own push services are accepted", () => {
    for (const ok of ["https://fcm.googleapis.com/fcm/send/x", "https://web.push.apple.com/x", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://wns2-by3p.notify.windows.com/w/?token=x"]) expect(parseDevice({ endpoint: ok, keys })).not.toBeNull();
    for (const bad of ["http://fcm.googleapis.com/x", "https://169.254.169.254/x", "https://fcm.googleapis.com.evil.test/x", "https://evilpush.apple.com/x", "https://fcm.googleapis.com:8443/x", "https://a@fcm.googleapis.com/x"]) expect(parseDevice({ endpoint: bad, keys })).toBeNull();
    expect(parseDevice({ endpoint: "https://web.push.apple.com/x" })).toBeNull();
    expect(parseDevice(null)).toBeNull();
  });
});
