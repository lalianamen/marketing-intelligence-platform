import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { checkPrompt, dropKeywords, readCheck, ruleFindings, type AdToCheck } from "@/lib/studio/adCheck";
import { withoutSwitchedOff } from "@/lib/studio/searchForm";
import { stateOfPlace, statesIn } from "@/lib/studio/usStates";
import { parsePage } from "@/server/studio/siteText";

const group = (over: Partial<AdToCheck["plan"]["groups"][number]> = {}) => ({ name: "CSLB", keywords: ["cslb practice test", "contractor exam prep"], headlines: ["CSLB Exam Prep", "B", "C"], descriptions: ["Practice online.", "Start today."], ...over });
const ad = (places: string[], groups = [group()]): AdToCheck => ({ link: "https://s.example/", plan: { groups, negatives: [] }, targeting: { area: "custom", places: places.map((q) => ({ q })) } });
const page = { title: "Exams", description: "", headings: [], text: "Exams", phone: null };

describe("states in places, phrases and texts", () => {
  it("reads typed places", () => {
    expect(["Glendale, CA", "Austin, Texas, US", "nevada", "TX", "Reno, NV 89501", "90028", "Paris, France"].map(stateOfPlace)).toEqual(["California", "Texas", "Nevada", "Texas", "Nevada", null, null]);
  });
  it("does not take everyday words and other cities for states", () => {
    expect(statesIn("cslb practice test")).toEqual(["California"]);
    expect(statesIn("contractor license ca")).toEqual(["California"]);
    expect(statesIn("West Virginia license")).toEqual(["West Virginia"]);
    expect(statesIn("call me or come in, ok")).toEqual([]);
    expect(statesIn("Qué es la ca sa")).toEqual([]);
    expect(statesIn("roofing kansas city")).toEqual([]);
  });
});

describe("the check before launch: plain rules", () => {
  it("words of one state shown in others: names the places and offers only that state", () => {
    const [f, ...rest] = ruleFindings(ad(["Los Angeles, CA", "Austin, TX", "Miami, FL"]), page);
    expect(rest).toEqual([]);
    expect(f!.problem!.vars).toMatchObject({ states: "California", n: 2, list: "Austin, TX, Miami, FL" });
    expect(f!.fixes).toEqual([{ kind: "places", items: ["Los Angeles, CA"], state: "California" }]);
    expect(ruleFindings({ ...ad([]), targeting: { area: "united_states", places: [] } }, page)[0]!.fixes).toEqual([{ kind: "places", items: ["California"], state: "California" }]);
  });
  it("is silent when everything fits", () => {
    expect(ruleFindings(ad(["Los Angeles, CA", "90028"]), page)).toEqual([]);
    expect(ruleFindings({ ...ad([]), targeting: { area: "la_radius", places: [] } }, page)).toEqual([]);
    expect(ruleFindings(ad(["Austin, TX"], [group({ keywords: ["contractor exam"], headlines: ["Exam Prep", "B", "C"] })]), page)).toEqual([]);
  });
  it("a whole-site ad: only the group whose texts are about one state", () => {
    const general = group({ name: "All", keywords: ["contractor exam"], headlines: ["Exam Prep", "B", "C"] });
    const found = ruleFindings(ad(["Los Angeles, CA", "Austin, TX"], [group(), general]), page);
    expect(found).toHaveLength(1);
    expect(found[0]!.fixes).toEqual([{ kind: "drop_keywords", items: ["contractor exam prep"] }]);
  });
  it("a page that lists its states; a page that does not open", () => {
    const general = [group({ keywords: ["contractor exam"], headlines: ["Exam Prep", "B", "C"] })];
    const f = ruleFindings(ad(["Reno, NV", "Boise, ID"], general), { ...page, states: ["Nevada", "Texas", "Florida"] });
    expect(f[0]!.fixes).toEqual([{ kind: "places", items: ["Reno, NV"] }]);
    expect(ruleFindings(ad(["Reno, NV"], general), null)[0]!.problem!.text).toMatch(/did not open/);
  });
});

describe("the check before launch: the AI", () => {
  const x = ad(["Los Angeles, CA", "Austin, TX"]);
  const withLinks = parsePage('<body><p>California, Texas and NV</p><a href="/cslb/?a=1&amp;b=2#top">CSLB <b>test</b></a><a href="https://other.example/">x</a><a href="mailto:a@b.c">m</a></body>', "https://s.example/");
  it("the page gives its states and its own links", () => {
    expect(withLinks.states).toEqual(["California", "Texas", "Nevada"]);
    expect(withLinks.links).toEqual([{ url: "https://s.example/cslb/?a=1&b=2", text: "CSLB test" }]);
    expect(checkPrompt({ company: "L", ad: x, page: withLinks, explainIn: "Russian", known: ["K"] })).toMatch(/in Russian[\s\S]*Austin, TX[\s\S]*cslb\/\?a=1/);
  });
  it("buttons touch only what is in the ad and never remove everything", () => {
    const r = readCheck(JSON.stringify({ findings: [
      { text: "Не подходит", drop_phrases: ["CSLB practice test", "made up"], drop_places: ["austin, tx", "Mars"], link: "https://s.example/cslb/?a=1&b=2" },
      { text: "Всё убрать", drop_phrases: x.plan.groups[0]!.keywords, drop_places: ["Los Angeles, CA", "Austin, TX"], link: "https://evil.example/" },
      { text: "" },
    ] }), x, withLinks);
    expect(r).toEqual([
      { said: "Не подходит", fixes: [{ kind: "drop_keywords", items: ["cslb practice test"] }, { kind: "places", items: ["Los Angeles, CA"] }, { kind: "link", url: "https://s.example/cslb/?a=1&b=2" }] },
      { said: "Всё убрать", fixes: [] },
    ]);
    expect(readCheck('{"findings": []}', x, null)).toEqual([]);
    expect(readCheck("sorry", x, null)).toBeNull();
  });
  it("a group left without phrases goes, the last one stays", () => {
    expect(dropKeywords([{ n: 1, keywords: "A b\nc" }, { n: 2, keywords: "d" }], ["a b", "d"])).toEqual([{ n: 1, keywords: "c" }]);
    expect(dropKeywords([{ n: 1, keywords: "a" }], ["a"])).toHaveLength(1);
  });
});

describe("a copy", () => {
  it("does not bring back what was switched off by a tip", () => {
    const plan = { groups: [group(), group({ name: "B", keywords: ["bad phrase"] })], match: "PHRASE" as const, negatives: ["free"], callouts: [], maxClick: null };
    const r = withoutSwitchedOff(plan, [{ kind: "phrase", text: "Bad phrase", done: "off" }, { kind: "term", text: "cslb pdf", done: "off" }, { kind: "term", text: "practice test", done: "off" }, { kind: "term", text: "kept", done: "keep" }]);
    expect(r.groups.map((g) => g.name)).toEqual(["CSLB"]);
    expect(r.negatives).toEqual(["free", "cslb pdf"]);
    expect(withoutSwitchedOff(plan, undefined)).toEqual(plan);
  });
});
