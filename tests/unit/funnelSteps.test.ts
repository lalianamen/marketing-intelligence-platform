import { describe, expect, it } from "vitest";
import { passedSteps, previousRequired, sanitizeStages, suggestStages } from "@/lib/funnel";
import { dropoffsOf, type FunnelPerson } from "@/server/connectors/appDatabase";

const stages = [
  { label: "Visited", events: ["page_view"] },
  { label: "Free test", events: ["sample_started"], optional: true },
  { label: "Started sign-up", events: ["registration_started"] },
  { label: "Signed up", events: ["account_created"] },
];

describe("optional funnel steps", () => {
  it("skipping an optional step does not end the way through the funnel; skipping a required one does", () => {
    expect(passedSteps([true, false, true, true], stages)).toEqual([true, false, true, true]);
    expect(passedSteps([true, true, false, true], stages)).toEqual([true, true, false, false]);
    expect(passedSteps([false, true, true, true], stages)).toEqual([false, false, false, false]);
  });

  it("“% of previous” compares with the previous required step", () => {
    expect(previousRequired(stages, 2)).toBe(0); // Started sign-up vs Visited, not vs the optional test
    expect(previousRequired(stages, 1)).toBe(0);
  });

  it("someone who skipped the optional step and went on is not counted as leaving", () => {
    const person = (reached: (string | null)[]): FunnelPerson => ({ key: "user-x", channel: "Search", source: null, firstSeen: "2026-11-01T00:00:00Z", reached, revenue: 0, landing: "/", lastAction: "x", lastAt: "2026-11-01T00:10:00Z" });
    const d = dropoffsOf(
      [
        person(["2026-11-01", null, "2026-11-01", "2026-11-01"]), // skipped the test, signed up
        person(["2026-11-01", "2026-11-01", "2026-11-01", null]), // started sign-up, did not finish
        person(["2026-11-01", null, null, null]), // left after the visit
      ],
      stages.map((s) => s.label),
    );
    expect(d.map((x) => [x.from, x.reached, x.lost])).toEqual([
      ["Visited", 3, 1],
      ["Free test", 1, 0],
      ["Started sign-up", 2, 1],
    ]);
  });

  it("the optional flag is kept when saving, and new connections get “Started sign-up” and an optional free test", () => {
    expect(sanitizeStages(stages)[1]).toEqual({ label: "Free test", events: ["sample_started"], optional: true });
    const s = suggestStages(["sample_started", "registration_started", "account_created", "purchase"]);
    expect(s.map((x) => [x.label, Boolean(x.optional)])).toEqual([
      ["Visited", false],
      ["Free test", true],
      ["Started sign-up", false],
      ["Signed up", false],
      ["Paid", false],
    ]);
  });
});
