import { describe, expect, it } from "vitest";
import { AD_EXAMPLES, AD_HELP, GOAL_HELP } from "@/lib/help";
import { moneySign } from "@/lib/format";
import { PACKS } from "@/lib/packs";
import { adOutcome, adTextNotes, headlineNote, type OutcomeInput } from "@/lib/studio/adOutcome";
import { GOALS } from "@/lib/studio/platforms";

const wide: OutcomeInput = {
  meta: true, goal: "traffic", budget: 20, budgetType: "daily", start: "2027-01-01", end: "", price: 0,
  age: false, gender: false, languages: false, devices: false, hours: false, placements: false, interests: false, audience: false, widen: false,
};
const texts = (x: Partial<OutcomeInput>) => adOutcome({ ...wide, ...x }).map((l) => l.text).join("\n");

describe("explanations of the ad form", () => {
  it("says for every goal what it raises and lowers, whom it suits and what it needs", () => {
    for (const g of Object.keys(GOALS) as (keyof typeof GOALS)[]) {
      const h = GOAL_HELP[g];
      expect([h.what, h.up, h.down, h.fit, h.need].every(Boolean), g).toBe(true);
    }
  });

  it("gives every setting a consequence or advice, not only a description", () => {
    for (const [id, h] of Object.entries(AD_HELP) as [string, { up?: string; down?: string; tip?: string }][]) expect(h.up || h.down || h.tip, id).toBeTruthy();
  });

  it("has example texts for every kind of business, short enough and without its own warnings", () => {
    for (const p of PACKS) {
      const ex = AD_EXAMPLES[p.id];
      expect(headlineNote(ex.headline)?.tone, p.id).toBe("good");
      expect(adTextNotes(ex.better).some((n) => n.tone === "warn"), p.id).toBe(false);
    }
  });
});

describe("currency sign", () => {
  it("follows the ad account's currency and stays empty when it is unknown", () => {
    expect(moneySign("USD")).toBe("$");
    expect(moneySign("EUR")).toBe("€");
    expect(moneySign(null)).toBe("");
  });
});

describe("what the settings lead to", () => {
  it("counts the money from the budget and the dates", () => {
    expect(adOutcome(wide)[0]!.money).toEqual({ week: 140, month: 600 });
    expect(adOutcome({ ...wide, end: "2027-01-10" })[0]!.money).toEqual({ money: 200, day: 20 });
    expect(adOutcome({ ...wide, budget: 300, budgetType: "total", end: "2027-01-10" })[0]!.money).toEqual({ money: 300, day: 30 });
    expect(texts({ budget: 300, budgetType: "total" })).toContain("Set the end date");
    expect(texts({ budget: 0 })).toContain("Set the budget");
    expect(texts({ end: "2027-01-03" })).toContain("Short run");
    expect(texts({ end: "2027-01-07" })).not.toContain("Short run");
  });

  it("compares the budget with the 50 results a week Meta needs", () => {
    expect(adOutcome({ ...wide, price: 10 }).find((l) => l.vars)).toMatchObject({ tone: "warn", vars: { n: 14 } });
    expect(adOutcome({ ...wide, price: 2 }).find((l) => l.vars)).toMatchObject({ tone: "good", vars: { n: 70 } });
    expect(adOutcome({ ...wide, meta: false, price: 10 }).find((l) => l.vars)).toBeUndefined();
  });

  it("names what narrows the audience and warns when it is too much", () => {
    expect(texts({})).toContain("audience is wide");
    expect(adOutcome({ ...wide, age: true, interests: true }).at(-1)).toMatchObject({ tone: "info", list: ["age", "interests"] });
    expect(adOutcome({ ...wide, age: true, interests: true, gender: true, languages: true }).at(-1)).toMatchObject({ tone: "warn", vars: { n: 4 } });
    expect(texts({ age: true, interests: true, widen: true })).toContain("audience is wide");
  });

  it("warns early about show time with a daily budget on Meta", () => {
    expect(texts({ hours: true })).toContain("Show time works on Meta only");
    expect(texts({ hours: true, meta: false })).not.toContain("Show time works on Meta only");
  });

  it("notes long, shouting and number-free texts", () => {
    expect(headlineNote("")).toBeNull();
    expect(headlineNote("Same-day AC repair for homes and offices in Los Angeles")?.tone).toBe("warn");
    expect(headlineNote("Repair today!!!")?.tone).toBe("warn");
    expect(headlineNote("HVAC repair in LA")?.tone).toBe("good");
    expect(adTextNotes("We fix it fast.").map((n) => n.text).join()).toContain("No number");
  });
});
