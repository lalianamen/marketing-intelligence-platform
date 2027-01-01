import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { adviceFor, broughtNobody, readDecisions, sortAdvice, wordResults, type AdForAdvice, type AdPath, type WordRow } from "@/lib/studio/adPath";
import { middleStages } from "@/server/studio/adPath";
import { countByPhrase, excludeTerm, googleAdWords, pausePhrase, undoWord } from "@/server/studio/googleWords";
import { countsWords } from "@/server/studio/googleSearch";

const path = (o: Partial<AdPath> = {}): AdPath => ({ campaign: "c", name: "Ad", platform: "google_ads", currency: "USD", spend: 40, clicks: 40, visits: 39, steps: [], signups: 0, from: "payments", buyers: 0, revenue: 0, revenueCurrency: "USD", ...o });
const word = (o: Partial<WordRow> = {}): WordRow => ({ kind: "term", text: "free exam", phrase: "exam prep", clicks: 9, spend: 18, results: 0, ...o });
const ad = (o: Partial<AdForAdvice> = {}): AdForAdvice => ({ path: path(), status: "active", budget: 10, budgetType: "daily", search: true, since: "2026-12-27", words: [word()], phrasesOn: 5, wordsFrom: null, canCountWords: true, decisions: [], ...o });

describe("advice about an ad", () => {
  it("a search that spent a day's budget and brought nobody", () => {
    const a = adviceFor(ad());
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ kind: "term", subject: "free exam", early: true, href: "/app/search-ads", vars: { money: "$18.00", clicks: "9" } });
  });
  it("says nothing without enough money or clicks, for an ad that is off, or when the result is unknown", () => {
    expect(adviceFor(ad({ words: [word({ spend: 9 })] }))).toEqual([]);
    expect(adviceFor(ad({ words: [word({ clicks: 7 })] }))).toEqual([]);
    expect(adviceFor(ad({ words: [word({ results: null })] }))).toEqual([]);
    expect(adviceFor(ad({ status: "paused" }))).toEqual([]);
  });
  it("a decision is not asked again", () => {
    expect(adviceFor(ad({ decisions: [{ kind: "term", text: "Free Exam", ref: [], done: "keep", at: "" }] }))).toEqual([]);
  });
  it("a phrase: not when one search explains it, and never the last phrase", () => {
    const phrase = word({ kind: "phrase", text: "exam prep", clicks: 20, spend: 30 });
    expect(adviceFor(ad({ words: [word(), phrase] })).map((a) => a.kind)).toEqual(["term"]);
    expect(adviceFor(ad({ words: [phrase] })).map((a) => a.kind)).toEqual(["phrase"]);
    expect(adviceFor(ad({ words: [phrase], phrasesOn: 1 }))).toEqual([]);
  });
  it("a lost label is not \"nobody signed up\"", () => {
    const lost = path({ visits: 0, spend: 90, clicks: 80 });
    expect(broughtNobody(lost)).toBe(false);
    expect(broughtNobody(path({ signups: null }))).toBe(false);
    expect(adviceFor(ad({ path: lost, words: wordResults([word()], lost, null) }))).toEqual([]);
    expect(adviceFor(ad({ path: path({ spend: 90, clicks: 80 }), words: [] })).map((a) => a.kind)).toEqual(["ad"]);
  });
  it("sign-ups without phrases: offers to count; the whole ad stands first", () => {
    const some = path({ signups: 1 });
    expect(adviceFor(ad({ path: some, words: wordResults([word()], some, null) })).map((a) => a.kind)).toEqual(["count_words"]);
    expect(adviceFor(ad({ path: some, words: [], wordsFrom: "2027-01-01" }))).toEqual([]);
    const all = [...adviceFor(ad({ path: some, words: [] })), ...adviceFor(ad()), ...adviceFor(ad({ path: path({ spend: 60, clicks: 60 }), words: [] }))];
    expect(sortAdvice(all).map((a) => a.kind)).toEqual(["ad", "term", "count_words"]);
  });
  it("with sign-ups, blames only phrases that GA4 saw bring nothing", () => {
    const some = path({ signups: 2 });
    const words = [word({ text: "a", phrase: "Good" }), word({ text: "b", phrase: "bad" }), word({ kind: "phrase", text: "Good", phrase: "Good" })];
    expect(wordResults(words, some, { good: 2, bad: 0 }).map((w) => w.results)).toEqual([null, 0, 2]);
    expect(wordResults(words, some, { good: 0 }).map((w) => w.results)).toEqual([null, null, null]);
  });
  it("stored decisions and funnel stages are read safely", () => {
    expect(readDecisions("x")).toEqual([]);
    expect(readDecisions([null, { kind: "term", text: "a", done: "off" }, { kind: "zzz", text: "a", done: "off" }])).toEqual([{ kind: "term", text: "a", done: "off", ref: [], at: "" }]);
    const st = (label: string, e: string) => ({ label, events: [e] });
    expect(middleStages([st("Visited", "page_view"), st("Test", "sample_started"), st("Signed up", "account_created"), st("Trial", "trial_started"), st("Paid", "purchase")]).map((s) => [s.label, s.after])).toEqual([["Test", false], ["Trial", true]]);
  });
});

describe("words on Google", () => {
  const cfg = { apiVersion: "v26" };
  const account = { external_id: "1234567890", token: "t" };
  const ref = "customers/1234567890/campaigns/77";
  const google = (answer: (q: string) => unknown) => {
    const sent: unknown[] = [];
    const f = async (u: string, init?: RequestInit) => {
      const b = JSON.parse(String(init?.body));
      if (u.endsWith(":mutate")) sent.push(...b.mutateOperations);
      return new Response(JSON.stringify(u.endsWith(":mutate") ? { mutateOperationResponses: [{ campaignCriterionResult: { resourceName: "customers/1234567890/campaignCriteria/77~5" } }] } : { results: answer(b.query) }));
    };
    return { f, sent };
  };
  const kw = (text: string, n: number) => ({ adGroupCriterion: { resourceName: `customers/1234567890/adGroupCriteria/1~${n}`, keyword: { text } } });

  it("reads searches (excluded ones out, one line each) and phrases", async () => {
    const term = (searchTerm: string, phrase: string, costMicros: string, status = "NONE") => ({ searchTermView: { searchTerm, status }, segments: { keyword: { info: { text: phrase } } }, metrics: { clicks: "2", costMicros } });
    const g = google((q) => (q.includes("search_term_view") ? [term("free exam", "exam", "1000000"), term("free exam", "prep", "3000000"), term("jobs", "exam", "9", "EXCLUDED")] : q.includes("keyword_view") ? [{ ...kw("exam", 1), metrics: { clicks: "4", costMicros: "5000000" } }] : [kw("exam", 1), kw("prep", 2)]));
    expect(await googleAdWords(g.f, cfg, account, ref, { from: "2026-12-27", to: "2026-12-31" })).toEqual({
      phrasesOn: 2, words: [{ kind: "term", text: "free exam", phrase: "prep", clicks: 4, spend: 4 }, { kind: "phrase", text: "exam", phrase: "exam", clicks: 4, spend: 5 }],
    });
  });
  it("excludes exactly this search and puts it back", async () => {
    const g = google(() => []);
    const refs = await excludeTerm(g.f, cfg, account, ref, "free exam");
    await undoWord(g.f, cfg, account, "term", refs);
    expect(g.sent).toEqual([
      { campaignCriterionOperation: { create: { campaign: ref, negative: true, keyword: { text: "free exam", matchType: "EXACT" } } } },
      { campaignCriterionOperation: { remove: "customers/1234567890/campaignCriteria/77~5" } },
    ]);
    await expect(undoWord(g.f, cfg, account, "term", ["customers/999/campaignCriteria/1~2"])).rejects.toThrow(/nothing to put back/);
  });
  it("pauses a phrase, but not the last one", async () => {
    const g = google(() => [kw("Exam", 1), kw("prep", 2)]);
    expect(await pausePhrase(g.f, cfg, account, ref, "exam")).toEqual(["customers/1234567890/adGroupCriteria/1~1"]);
    expect(g.sent).toEqual([{ adGroupCriterionOperation: { update: { resourceName: "customers/1234567890/adGroupCriteria/1~1", status: "PAUSED" }, updateMask: "status" } }]);
    await expect(pausePhrase(google(() => [kw("exam", 1)]).f, cfg, account, ref, "exam")).rejects.toThrow(/last phrase/);
  });
  it("counts by phrase and keeps the person's own suffix", async () => {
    const g = google(() => [{ campaign: { finalUrlSuffix: "x=1" } }]);
    await countByPhrase(g.f, cfg, account, ref);
    expect(g.sent).toEqual([{ campaignOperation: { update: { resourceName: ref, finalUrlSuffix: "x=1&utm_term={keyword}" }, updateMask: "final_url_suffix" } }]);
    await expect(countByPhrase(google(() => [{ campaign: { finalUrlSuffix: "utm_term=mine" } }]).f, cfg, account, ref)).rejects.toThrow(/own utm_term/);
    expect([countsWords("https://a.b/?src=x"), countsWords("https://a.b/?utm_term=x"), countsWords(null)]).toEqual([true, false, false]);
  });
});
