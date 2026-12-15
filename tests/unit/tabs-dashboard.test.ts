import { describe, expect, it } from "vitest";
import { allowedTabs, cleanTabs, GRANTABLE_TABS, homeTab, TAB_KEYS } from "@/lib/tabs";
import { dashboardTemplate, sanitizeBlocks, WIDGET_GALLERY } from "@/lib/boards";
import { buildCatalog } from "@/lib/metricCatalog";

describe("tabs", () => {
  it("owner/admin see everything, members all but Access, invited people their list", () => {
    expect(allowedTabs("owner", null)).toEqual([...TAB_KEYS]);
    expect(allowedTabs("member", ["dashboard"])).toEqual(GRANTABLE_TABS);
    expect(allowedTabs(null, null)).toEqual(GRANTABLE_TABS);
    expect(allowedTabs(null, ["connections", "dashboard", "access", "nope"])).toEqual(["dashboard", "connections"]);
    expect(cleanTabs(null)).toBeNull();
    expect(homeTab(["settings", "connections"])?.href).toBe("/app/connections");
  });
});

describe("dashboard widgets", () => {
  it("the template and gallery survive cleaning", () => {
    const t = dashboardTemplate().map((b, i) => ({ ...b, id: `blk0000${i}` }));
    expect(sanitizeBlocks(t)).toHaveLength(t.length);
    for (const w of WIDGET_GALLERY) expect(sanitizeBlocks([{ ...w.block, id: "abcd1234" }])).toHaveLength(1);
  });
  it("keeps note text and goal target, drops a hero without two numbers", () => {
    const out = sanitizeBlocks([
      { id: "n0000001", type: "note", title: "Note", series: [], chart: "number", grain: "day", compare: false, width: "half", text: "hi" },
      { id: "g0000001", type: "goal", title: "Goal", series: [{ expr: "x.sales" }], chart: "number", grain: "day", compare: false, width: "third", target: 20 },
      { id: "h0000001", type: "hero", title: "Hero", series: [{ expr: "x.ad_spend" }], chart: "number", grain: "day", compare: false, width: "full" },
    ]);
    expect(out.map((b) => [b.type, b.text ?? b.target])).toEqual([["note", "hi"], ["goal", 20]]);
  });
  it("result totals use only the parts a company has", () => {
    const cat = buildCatalog(["google_ads"], [], { manual: true });
    const byId = new Map(cat.map((m) => [m.id, m]));
    expect(byId.get("x.ad_spend")?.sumOf).toEqual(["gads.spend"]);
    expect(byId.get("x.revenue")?.sumOf).toEqual(["manual.revenue"]);
    expect(byId.has("x.roas")).toBe(true);
    expect(buildCatalog(["ga4"]).some((m) => m.id === "x.roas")).toBe(false);
  });
});
