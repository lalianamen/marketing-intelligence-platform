import { describe, expect, it } from "vitest";
import { PREPARE_ADS, readAdRequest, readPrepared } from "@/lib/assistant/adRequest";

const company = { website: "https://coolair.example", today: "2027-01-01" };
const base = { customers: "homeowners", offer: "AC repair", places: ["Glendale, CA"], goal: "calls" };

describe("what the AI asks to prepare", () => {
  it("becomes the form, with the company's site and usual settings filled in", () => {
    expect(readAdRequest({ ...base, daily_budget: 20.9, places: ["Glendale, CA", " Burbank,  CA "] }, company)).toEqual({
      ok: true,
      value: { budget: 20, end: "", form: { audience: "homeowners", own: "", what: "AC repair", places: "Glendale, CA\nBurbank, CA", radius: "15", link: "https://coolair.example", phone: "", goal: "calls", language: "en" } },
    });
    expect(readAdRequest({ ...base, customers: "other", customers_own_words: "salon owners", radius_miles: 900, language: "es", last_day: "2027-01-14" }, company)).toMatchObject({ value: { budget: null, end: "2027-01-14", form: { audience: "own", own: "salon owners", radius: "15", language: "es" } } });
  });

  it("is refused with a reason the AI can act on", () => {
    const error = (x: object, c = company) => (readAdRequest({ ...base, ...x }, c) as { error?: string }).error;
    expect(error({ places: [] })).toContain("Ask the person in which city");
    expect(error({ customers: "other" })).toContain("customers_own_words");
    expect(error({ daily_budget: 0 })).toContain("daily_budget");
    expect(error({ last_day: "2026-12-31" })).toContain("last_day");
    expect(error({ last_day: "2027-02-31" })).toContain("last_day");
    expect(error({}, { ...company, website: null! })).toContain("no website");
  });
});

it("only a successful result of this tool makes a card", () => {
  const good = JSON.stringify({ ready: true, draft: "2027-01-01T00:00:00.000Z", daily_budget: 20, last_day: "", warnings: [{ text: "w" }, 5] });
  expect(readPrepared(PREPARE_ADS, good)).toEqual({ ready: true, draft: "2027-01-01T00:00:00.000Z", daily_budget: 20, last_day: "", warnings: [{ text: "w" }] });
  expect(readPrepared("get_metrics", good)).toBeNull();
  expect(readPrepared(PREPARE_ADS, '{"error":"x"}')).toBeNull();
  expect(readPrepared(PREPARE_ADS, "cut off {")).toBeNull();
});
