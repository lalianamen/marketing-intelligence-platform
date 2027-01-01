import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { AUDIENCES, audienceWords, feedPrompt, parseFeed, readKitForm, simpleFeed, splitBudget, telegramText } from "@/lib/studio/audience";
import { fillPlan, readOrder } from "@/lib/studio/audienceOrder";
import { type DraftFacts, readPlan, searchPrompt, simpleDraft } from "@/lib/studio/searchAds";
import { findInterests } from "@/server/studio/audienceKit";

const form = { audience: "contractors", own: "", places: "Glendale, CA", radius: "20", what: "AC installation", link: "coolair.example", phone: "", goal: "calls", language: "en" };
const facts: DraftFacts = { own: [], company: "Cool Air", site: "https://coolair.example/", what: "AC installation", place: "Glendale, CA", local: true, goal: "calls", language: "en", explainIn: "Russian", page: null, queries: [], audience: "contractors" };

describe("who do you want to reach", () => {
  it("reads the form; without AI the words must be usable in English ads", () => {
    expect(readKitForm({ ...form, language: "es" }, true)).toMatchObject({ ok: true, value: { audience: "contractors", language: "es", goal: "calls" } });
    expect(readKitForm({ ...form, language: "es" }, false)).toMatchObject({ ok: true, value: { language: "en" } });
    expect(readKitForm({ ...form, what: "" }, true).ok).toBe(true);
    expect(readKitForm({ ...form, what: "" }, false).ok).toBe(false);
    expect(readKitForm({ ...form, what: "ремонт" }, false)).toMatchObject({ ok: false, error: expect.stringMatching(/in English/) });
    expect(readKitForm({ ...form, audience: "own", own: " " }, true).ok).toBe(false);
    expect(readKitForm({ ...form, audience: "toString" }, true).ok).toBe(false);
    expect(audienceWords({ audience: "own", own: "salon owners" })).toBe("salon owners");
  });

  it("tells the AI who the search ad is for, and leaves ordinary ads as they were", () => {
    expect(searchPrompt(facts)).toMatch(/only for these customers: contractors/);
    expect(searchPrompt({ ...facts, audience: undefined })).not.toMatch(/only for these customers/);
    expect(simpleDraft({ ...facts, audience: undefined })!.groups[0]!.keywords[0]).toBe("ac installation");
  });

  it("makes a plan Google takes for every kind of customers, without AI", () => {
    for (const a of Object.values(AUDIENCES)) {
      const d = simpleDraft({ ...facts, audience: a.en })!;
      expect(d.groups[0]!.keywords, a.en).toContain(`ac installation for ${a.en}`);
      const plan = readPlan(fillPlan({ groups: d.groups, negatives: d.negatives, callouts: d.callouts }));
      expect(plan, a.en).toMatchObject({ ok: true, value: { match: "PHRASE", maxClick: null } });
    }
  });

  it("writes and reads the feed ad and the Telegram text", () => {
    const f = { company: "Cool Air", site: "https://coolair.example/", who: "contractors", what: "AC installation", place: "Glendale, CA", goal: "calls" as const, language: "en" as const, page: null };
    expect(feedPrompt(f)).toMatch(/these customers only: contractors/);
    expect(simpleFeed(f, "contractors")).toMatchObject({ headline: "AC installation for contractors", topics: ["contractors"] });
    const good = { headline: "AC crews for contractors", text: "Contractor in Glendale?\n\n\n\nWe install AC.", interests: ["General contractor", 5], telegram: "Hi", topics: ["construction"], category: "EMPLOYMENT" };
    expect(parseFeed(`Here: ${JSON.stringify(good)}`)).toMatchObject({ text: "Contractor in Glendale?\n\nWe install AC.", category: "EMPLOYMENT" });
    expect(parseFeed(JSON.stringify({ ...good, category: "x" }))!.category).toBe("NONE");
    expect(parseFeed(JSON.stringify({ ...good, text: "Call (213) 555-0100" }))).toBeNull();
    expect(parseFeed("no")).toBeNull();
    expect(telegramText("Hi", "+1 213 555 0100")).toBe("Hi\n\n☎ +1 213 555 0100");
  });

  it("takes only interests with the same name", async () => {
    const list: Record<string, { id: string; name: string }[]> = { Construction: [{ id: "1", name: "Construction set" }, { id: "2", name: "Construction (industry)" }], Cars: [{ id: "3", name: "Cars 2" }] };
    expect(await findInterests(["Construction", "Cars", "Down"], async (q) => { if (!list[q]) throw new Error("down"); return list[q]; })).toEqual([{ id: "2", name: "Construction (industry)" }]);
  });

  it("splits the budget and never loses or adds a dollar", () => {
    expect(splitBudget(20, ["google_ads", "meta_ads", "microsoft_ads"])).toEqual({ google_ads: 10, meta_ads: 8, microsoft_ads: 2 });
    for (let n = 3; n < 60; n++) expect(Object.values(splitBudget(n, ["google_ads", "meta_ads", "microsoft_ads"])).reduce((a, b) => a + b, 0), String(n)).toBe(n);
    expect(splitBudget(15, ["meta_ads"])).toEqual({ meta_ads: 15 });
    expect(splitBudget(0, ["meta_ads"])).toEqual({});
  });

  it("reads the order: known channels once, real interest ids only", () => {
    const o = readOrder({ channels: [{ channel: "google_ads", account: "a", budget: 5 }, { channel: "google_ads", account: "b" }, { channel: "x" }], feed: { interests: [{ id: "12", name: "A" }, { id: "x" }, null], category: "HOUSING" } });
    expect(o.channels).toEqual([{ channel: "google_ads", account: "a", budget: "5" }]);
    expect(o.feed).toMatchObject({ interests: [{ id: "12", name: "A" }], category: "HOUSING" });
    expect(readOrder(null).channels).toEqual([]);
  });
});
