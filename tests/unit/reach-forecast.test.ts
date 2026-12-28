import { describe, expect, it } from "vitest";
import { ownViewPrice, reachForecast, type ReachInput } from "@/lib/studio/reachForecast";

const ask = (over: Partial<ReachInput> = {}) => reachForecast({ budget: 50, budgetType: "daily", start: "2026-12-28", end: "2027-01-03", currency: "USD", own: null, audience: null, ...over });
const good = (over: Partial<ReachInput> = {}) => {
  const f = ask(over);
  if (!f.ok) throw new Error(f.need);
  return f;
};

describe("how many people will see the ad", () => {
  it("a longer run at the same daily budget reaches more people, but not in proportion", () => {
    const week = good();
    const month = good({ end: "2027-01-26" });
    expect([week.days, week.spend, month.days, month.spend]).toEqual([7, 350, 30, 1500]);
    expect(week.views).toEqual({ from: 12000, to: 18000 });
    expect(month.people.from).toBeGreaterThan(week.people.from);
    expect(month.people.to).toBeLessThan((week.people.to * 30) / 7);
  });
  it("a budget for the whole period is spent once", () => {
    expect(good({ budget: 400, budgetType: "total" }).spend).toBe(400);
    expect(ask({ budgetType: "total", end: "" })).toEqual({ ok: false, need: "end" });
  });
  it("no end date: a month; no budget: nothing", () => {
    expect(good({ end: "" })).toMatchObject({ days: 30, open: true });
    expect(ask({ budget: 0 })).toEqual({ ok: false, need: "budget" });
  });
  it("never more people than fit the settings", () => {
    expect(good({ audience: 3000 }).people).toEqual({ from: 3000, to: 3000 });
  });
  it("the account's own price wins; without one only dollars have a usual price", () => {
    expect(ownViewPrice(100, 10_000)).toEqual({ from: 7, to: 13 });
    expect([ownViewPrice(5, 400), ownViewPrice(0, 10_000), ownViewPrice(NaN, NaN)]).toEqual([null, null, null]);
    expect(good({ own: { from: 7, to: 13 }, currency: "EUR" })).toMatchObject({ own: true, price: { from: 7, to: 13 } });
    expect(ask({ currency: "EUR" })).toEqual({ ok: false, need: "price" });
  });
});
