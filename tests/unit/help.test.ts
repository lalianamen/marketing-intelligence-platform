import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { questionCost, PROVIDER_IDS, PROVIDERS } from "@/lib/assistant/providers";
import { WIDGET_GALLERY } from "@/lib/boards";
import { blockHelp, metricHelp, PRICES_CHECKED, SERVICE_GROUPS, SERVICES, WIDGET_HELP } from "@/lib/help";
import { makeT } from "@/lib/i18n";
import { buildCatalog } from "@/lib/metricCatalog";
import { PACKS } from "@/lib/packs";
import { PROVIDER_LABEL } from "@/server/companyStatus";

vi.mock("server-only", () => ({}));

const ru = makeT("ru");

describe("explanations and prices", () => {
  it("covers every connector, every step of the business sets and every widget", () => {
    expect(Object.keys(PROVIDER_LABEL).filter((id) => !SERVICES[id])).toEqual([]);
    // "manual" is typing numbers in; "marketplaces_more" is several services in one line.
    const steps = PACKS.flatMap((p) => p.sources.map((s) => s.provider)).filter((id) => !["manual", "marketplaces_more"].includes(id));
    expect(steps.filter((id) => !SERVICES[id])).toEqual([]);
    expect(WIDGET_GALLERY.filter((w) => !WIDGET_HELP[w.key]).map((w) => w.key)).toEqual([]);
  });

  it("shows every service on the guide page once", () => {
    const ids = SERVICE_GROUPS.flatMap((g) => g.ids);
    expect([...ids].sort()).toEqual(Object.keys(SERVICES).sort());
  });

  it("gives a price, its source and the date it was checked", () => {
    for (const s of Object.values(SERVICES)) {
      expect(s.cost.length, s.id).toBeGreaterThan(0);
      if (s.id !== "csv") expect(s.url, s.id).toMatch(/^https:\/\//);
    }
    expect(PRICES_CHECKED).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    for (const p of PROVIDER_IDS) {
      expect(PROVIDERS[p].priceUrl, p).toMatch(/^https:\/\//);
      if (PROVIDERS[p].models.length) expect(PROVIDERS[p].models.some((m) => m.price), p).toBe(true);
    }
  });

  it("estimates the price of one AI question from the provider's rates", () => {
    expect(questionCost([4, 20])).toBeCloseTo(0.1, 5);
    expect(questionCost([0.1, 0.5])).toBeCloseTo(0.0025, 5);
  });

  it("explains every number in the interface language, without technical names", () => {
    const catalog = buildCatalog(["ga4", "google_ads", "meta_ads", "facebook_page", "instagram", "stripe", "callrail", "shopify", "yelp_ads", "google_business_profile", "ebay", "google_merchant_center"], [], { manual: true });
    for (const m of catalog) {
      const text = metricHelp(m, ru);
      expect(text, m.id).toMatch(/[а-я]/i);
      expect(text, m.id).not.toMatch(/\b(gads|x|gbp)\.[a-z]/);
    }
    const map = new Map(catalog.map((m) => [m.id, m]));
    expect(blockHelp({ type: "metric", chart: "number", series: [{ expr: "x.ad_spend" }] }, map, ru)).toContain("Деньги, потраченные на рекламу");
    expect(blockHelp({ type: "hero", chart: "number", series: [] }, map, ru)).toMatch(/рекламу/);
  });

  it("keeps the marketplace fees of the Profit page in line with the prices shown", () => {
    const profit = readFileSync("src/lib/profit.ts", "utf8");
    expect(profit).toContain("ebay: { pct: 13.6");
    expect(SERVICES.ebay!.price).toContain("13.6%");
  });
});
