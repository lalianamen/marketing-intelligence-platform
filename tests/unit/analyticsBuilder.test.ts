import { describe, expect, it } from "vitest";
import { evalFormula, formulaRefs, formulaToString, FormulaError, parseFormula } from "@/lib/formula";
import { baseRefs, buildCatalog } from "@/lib/metricCatalog";
import { BOARD_TEMPLATES, bucketOf, sanitizeBlocks, templateBlocks } from "@/lib/boards";
import { computeBlock } from "@/server/analytics/engine";

describe("formulas", () => {
  it("parse + − × ÷, brackets and metric names, with normal precedence", () => {
    const e = parseFormula("(gsc.clicks + bing.clicks) / ga4.sessions * 100");
    expect([...formulaRefs(e)].sort()).toEqual(["bing.clicks", "ga4.sessions", "gsc.clicks"]);
    const v = { "gsc.clicks": 30, "bing.clicks": 10, "ga4.sessions": 200 } as Record<string, number>;
    expect(evalFormula(e, (id) => v[id] ?? null)).toBe(20);
    expect(evalFormula(parseFormula("2 + 3 × 4"), () => null)).toBe(14);
    expect(evalFormula(parseFormula("-app.event:purchase + 5"), () => 2)).toBe(3);
  });

  it("no data or a division by zero is “not available”, never 0", () => {
    expect(evalFormula(parseFormula("stripe.revenue / ga4.sessions"), (id) => (id === "ga4.sessions" ? 0 : 100))).toBeNull();
    expect(evalFormula(parseFormula("stripe.revenue + 1"), () => null)).toBeNull();
  });

  it("refuses anything that is not a formula (no code can run)", () => {
    for (const bad of ["", "process.exit()", "ga4.sessions; drop table x", "1 +", "(ga4.sessions", "constructor", "ga4.sessions ** 2", "a".repeat(400)]) {
      expect(() => parseFormula(bad), bad).toThrow(FormulaError);
    }
  });

  it("prints back with the brackets it needs", () => {
    for (const f of ["a.x - (b.y + c.z)", "a.x / (b.y * c.z)", "(a.x + b.y) * c.z", "a.x + b.y * c.z"]) {
      expect(formulaToString(parseFormula(f))).toBe(f);
    }
  });
});

describe("metric catalog", () => {
  it("offers each connected source's numbers, its rates, and cross-source formulas only when all sources are there", () => {
    const ids = buildCatalog(["ga4", "google_search_console", "stripe"]).map((m) => m.id);
    expect(ids).toEqual(expect.arrayContaining(["ga4.sessions", "ga4.key_events", "gsc.clicks", "gsc.ctr", "stripe.revenue", "x.revenue_per_visit"]));
    expect(ids).not.toContain("x.search_clicks"); // needs Bing too
    expect(ids).not.toContain("x.signup_rate"); // needs the app database
    const withBing = buildCatalog(["google_search_console", "bing_webmaster"]).map((m) => m.id);
    expect(withBing).toContain("x.search_clicks");
  });

  it("one metric per app event (amount only where money is recorded)", () => {
    const ids = buildCatalog(["app_database"], [{ event: "purchase", hasAmount: true }, { event: "sample_started", hasAmount: false }]).map((m) => m.id);
    expect(ids).toEqual(expect.arrayContaining(["app.signups", "app.purchases", "app.event:purchase", "app.amount:purchase", "app.event:sample_started"]));
    expect(ids).not.toContain("app.amount:sample_started");
  });

  it("rates are formulas over sums", () => {
    const cat = new Map(buildCatalog(["google_search_console"]).map((m) => [m.id, m]));
    expect(cat.get("gsc.ctr")!.expr).toBe("gsc.clicks / gsc.impressions * 100");
    expect([...baseRefs("gsc.ctr", cat)].sort()).toEqual(["gsc.clicks", "gsc.impressions"]);
  });
});

describe("boards", () => {
  it("standard boards are valid and survive cleaning unchanged", () => {
    for (const t of BOARD_TEMPLATES) {
      const blocks = templateBlocks(t.key);
      expect(sanitizeBlocks(blocks)).toEqual(blocks);
      expect(blocks.length).toBeGreaterThan(0);
    }
  });

  it("cleaning drops invalid formulas, unknown chart kinds and junk", () => {
    const out = sanitizeBlocks([
      { id: "abcd1234", type: "metric", title: "  x  ", series: [{ expr: "ga4.sessions" }, { expr: "alert(1)" }], chart: "pie", grain: "year", compare: 1, width: "huge" },
      { type: "metric", title: "empty", series: [] },
      "nonsense",
    ]);
    expect(out).toEqual([{ id: "abcd1234", type: "metric", title: "x", series: [{ expr: "ga4.sessions" }], chart: "line", grain: "day", compare: true, width: "full" }]);
  });

  it("weeks start on Monday, months on the 1st", () => {
    expect(bucketOf("2026-12-06", "week")).toBe("2026-11-30"); // Sunday → Monday before
    expect(bucketOf("2026-11-30", "week")).toBe("2026-11-30");
    expect(bucketOf("2026-12-06", "month")).toBe("2026-12-01");
    expect(bucketOf("2026-12-06", "day")).toBe("2026-12-06");
  });
});

describe("block values", () => {
  const catalogList = buildCatalog(["google_search_console", "stripe", "ga4"]);
  const catalog = new Map(catalogList.map((m) => [m.id, m]));
  const day = (pairs: [string, number][]) => new Map(pairs);
  const loaded = {
    catalog,
    current: new Map([
      ["gsc.clicks", day([["2026-11-02", 1], ["2026-11-03", 99]])],
      ["gsc.impressions", day([["2026-11-02", 2], ["2026-11-03", 9900]])],
      ["stripe.revenue", day([["2026-11-03", 50]])],
    ]),
    previous: new Map([["gsc.clicks", day([["2026-10-31", 50]])]]),
    present: new Set(["gsc.clicks", "gsc.impressions", "stripe.revenue"]),
    presentPrev: new Set(["gsc.clicks"]),
    currencies: new Map([["stripe.revenue", new Set(["USD"])]]),
    sample: new Set<string>(),
  };
  const range = { from: "2026-11-02", to: "2026-11-03" };

  it("a rate over the period comes from the period's sums, not from averaging days", () => {
    const r = computeBlock({ id: "b1", type: "metric", title: "CTR", series: [{ expr: "gsc.ctr" }], chart: "number", grain: "day", compare: false, width: "half" }, loaded, range);
    // Days: 50% and 1% (average 25.5%); the true rate is 100 / 9902 = 1.0099…%.
    expect(r.series[0]!.total).toBeCloseTo((100 / 9902) * 100, 6);
    expect(r.series[0]!.points.map((p) => p.value)).toEqual([50, 1]);
  });

  it("compares with the previous period and keeps money in its currency", () => {
    const r = computeBlock({ id: "b2", type: "metric", title: "x", series: [{ expr: "gsc.clicks" }, { expr: "stripe.revenue" }], chart: "line", grain: "day", compare: true, width: "full" }, loaded, range);
    expect(r.series[0]).toMatchObject({ total: 100, previousTotal: 50, unit: "count" });
    expect(r.series[1]).toMatchObject({ total: 50, unit: "money", currency: "USD" });
    expect(r.series[1]!.points.map((p) => p.value)).toEqual([0, 50]); // a day without payments is 0, not missing
  });

  it("a block that needs a source the company does not have is marked unavailable", () => {
    const r = computeBlock({ id: "b3", type: "metric", title: "Bing", series: [{ expr: "bing.clicks" }], chart: "line", grain: "day", compare: false, width: "full" }, loaded, range);
    expect(r.available).toBe(false);
    expect(r.series[0]!.missing).toEqual(["bing.clicks"]);
  });

  it("weeks only partly inside the period are marked, and series say which source they are", () => {
    const r = computeBlock({ id: "b5", type: "metric", title: "x", series: [{ expr: "gsc.clicks" }], chart: "line", grain: "week", compare: false, width: "full" }, loaded, range);
    // Nov 2 (Mon) and Nov 3 (Tue) are 2 of the 7 days of their week.
    expect(r.series[0]!.points).toEqual([{ bucket: "2026-11-02", value: 100, partial: true }]);
    expect(r.series[0]!.label).toBe("Clicks (Search Console)");
  });

  it("mixing Search Console with other sources carries the time-zone note", () => {
    const r = computeBlock({ id: "b4", type: "metric", title: "x", series: [{ expr: "stripe.revenue / gsc.clicks" }], chart: "number", grain: "day", compare: false, width: "half" }, loaded, range);
    expect(r.series[0]!.total).toBe(0.5);
    expect(r.series[0]!.notes.join(" ")).toMatch(/Pacific Time/);
  });
});
