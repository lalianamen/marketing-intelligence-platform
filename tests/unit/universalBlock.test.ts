import { describe, expect, it } from "vitest";
import { type Block, ownPointsText, parseOwnPoints, sanitizeBlocks, WIDGET_GALLERY } from "@/lib/boards";
import { computeBlock, foldOwn } from "@/server/analytics/engine";

describe("universal block: own numbers", () => {
  it("reads pasted columns from Excel, Sheets, CSV and typed lines", () => {
    const r = parseOwnPoints("Date\tCalls\n2026-12-01\t15\n12/02/2026\t1,234\n03.12.2026; 7,5\n2026-11, 420\n\nnot a line");
    expect(r.points).toEqual([
      ["2026-11", 420],
      ["2026-12-01", 15],
      ["2026-12-02", 1234],
      ["2026-12-03", 7.5],
    ]);
    expect(r.skipped).toEqual([1, 7]);
    expect(parseOwnPoints("2026-02-30 5").points).toEqual([]);
    expect(parseOwnPoints(ownPointsText(r.points)).points).toEqual(r.points);
  });

  it("keeps an empty universal block and cleans its data", () => {
    const [b] = sanitizeBlocks([{ id: "abcd1234", type: "metric", title: "Mine", series: [], chart: "share", grain: "week", compare: true, width: "half", own: [{ key: "d1", name: "Calls", unit: "count", points: [["2026-12-01", 3], ["bad", 1], ["2026-12-02", "x"]] }, { key: "zz", name: "No key" }] }]);
    expect(b!.chart).toBe("share");
    expect(b!.own).toEqual([{ key: "d1", name: "Calls", unit: "count", agg: "sum", points: [["2026-12-01", 3]] }]);
    // A plain metric block without series is still dropped.
    expect(sanitizeBlocks([{ type: "metric", title: "x", series: [] }])).toEqual([]);
    expect(WIDGET_GALLERY[0]!.key).toBe("custom");
  });

  it("spreads a summed month over its days, a typed day wins", () => {
    const into = new Map<string, Map<string, number>>();
    const present = new Set<string>();
    foldOwn({ key: "d1", name: "Calls", unit: "count", agg: "sum", points: [["2026-11", 300], ["2026-11-02", 50]] }, { from: "2026-11-01", to: "2026-11-03" }, into, present, "my.d1");
    expect(Object.fromEntries(into.get("my.d1")!)).toEqual({ "2026-11-01": 10, "2026-11-02": 50, "2026-11-03": 10 });
    expect(present.has("my.d1")).toBe(true);
  });

  it("computes own numbers with sum, average and latest, also inside formulas", () => {
    const block: Block = {
      id: "abcd1234", type: "metric", title: "Mine", chart: "number", grain: "day", compare: true, width: "half",
      series: [{ expr: "my.d1" }, { expr: "my.d2" }, { expr: "my.d3" }, { expr: "my.d1 / x.leads" }],
      own: [
        { key: "d1", name: "Calls", unit: "count", agg: "sum", points: [["2026-12-01", 10], ["2026-12-02", 20], ["2026-11-30", 5]] },
        { key: "d2", name: "Rating", unit: "number", agg: "avg", points: [["2026-12-01", 4], ["2026-12-02", 5]] },
        { key: "d3", name: "Price", unit: "money", agg: "last", currency: "USD", points: [["2026-12-01", 99], ["2026-12-02", 89]] },
      ],
    };
    const loaded = {
      catalog: new Map([["x.leads", { id: "x.leads", label: "Leads", source: "Results", unit: "count" as const, description: "", manual: "leads" as const }]]),
      current: new Map([["x.leads", new Map([["2026-12-01", 2], ["2026-12-02", 3]])]]),
      previous: new Map(),
      present: new Set(["x.leads"]),
      presentPrev: new Set<string>(),
      currencies: new Map(),
      sample: new Set<string>(),
    };
    const r = computeBlock(block, loaded, { from: "2026-12-01", to: "2026-12-02" });
    expect(r.available).toBe(true);
    expect(r.series.map((s) => s.total)).toEqual([30, 4.5, 89, 6]);
    expect(r.series[0]!.previousTotal).toBe(5);
    expect(r.series[2]!.currency).toBe("USD");
    // The shared data is not changed by one block's own numbers.
    expect(loaded.catalog.has("my.d1")).toBe(false);
  });
});
