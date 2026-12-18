import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { countryCode, placeOf } from "@/server/geo/places";
import { filterOptions, grandTotal, placeLabel, radiusFor, maxZoomFor, positionBand, totalsByPlace, rollUpRegions, KIND_SOURCES, type ReachMapData } from "@/lib/reachMap";
import { ACTIVITY_MAP_BLOCK, REACH_MAP_BLOCK, sanitizeBlocks, WIDGET_GALLERY } from "@/lib/boards";

describe("place lookup", () => {
  it("places GA4 cities, falls back to the state and the country", () => {
    const la = placeOf("United States", "California", "Los Angeles")!;
    expect(la.precision).toBe("city");
    expect(la.lat).toBeCloseTo(34.05, 1);
    expect(la.lng).toBeCloseTo(-118.24, 1);
    expect(placeOf("United States", "California", "Glendale")!.lng).toBeCloseTo(-118.25, 1); // not Glendale, Arizona
    expect(placeOf("United States", "Arizona", "Glendale")!.lng).toBeCloseTo(-112.19, 1);
    expect(placeOf("United States", "California", "(not set)")!.precision).toBe("region");
    expect(placeOf("United States", "", "")!.precision).toBe("country");
    expect(placeOf("Armenia", "Yerevan", "Yerevan")!.precision).toBe("city");
    expect(placeOf("(not set)", "", "")).toBeNull();
  });

  it("reads country names and codes", () => {
    expect(countryCode("United States")).toBe("US");
    expect(countryCode("US")).toBe("US");
    expect(countryCode("Türkiye")).toBe("TR");
    expect(countryCode("Atlantis")).toBeNull();
  });
});

const data: Pick<ReachMapData, "places" | "rows"> = {
  places: [
    { country: "United States", region: "California", city: "Los Angeles", lat: 34, lng: -118, precision: "city" },
    { country: "United States", region: "California", city: "Glendale", lat: 34.1, lng: -118.2, precision: "city" },
    { country: "United States", region: "Nevada", city: "Las Vegas", lat: 36, lng: -115, precision: "city" },
    { country: "Canada", region: "", city: "", lat: 56, lng: -100, precision: "country" },
  ],
  rows: [
    { p: 0, src: "ga4", campaign: "hvac-repair", m: { visits: 100, actions: 6, revenue: 900 } },
    { p: 0, src: "ga4", campaign: "(organic)", m: { visits: 50, actions: 1 } },
    { p: 1, src: "ga4", campaign: "hvac-repair", m: { visits: 30, actions: 4 } },
    { p: 2, src: "ga4", campaign: "(organic)", m: { visits: 10, actions: 0 } },
    { p: 3, src: "meta", campaign: "Winter", m: { adClicks: 40 } },
  ],
};

describe("reach map filters", () => {
  it("adds up per place, biggest first, and drops places without the number", () => {
    const all = totalsByPlace(data, {}, "visits");
    expect(all.map((t) => t.place.city)).toEqual(["Los Angeles", "Glendale", "Las Vegas"]);
    expect(all[0]!.m.visits).toBe(150);
    expect(grandTotal(all).actions).toBe(11);
    expect(totalsByPlace(data, {}, "adClicks").map((t) => t.place.country)).toEqual(["Canada"]);
  });

  it("filters by state, city and campaign", () => {
    expect(totalsByPlace(data, { region: "California" }, "visits").length).toBe(2);
    expect(totalsByPlace(data, { country: "United States", region: "California", city: "Glendale" }, "actions")[0]!.m.actions).toBe(4);
    const paid = totalsByPlace(data, { campaign: "hvac-repair" }, "visits");
    expect(grandTotal(paid).visits).toBe(130);
  });

  it("offers filter choices for the level below", () => {
    const o = filterOptions(data, { country: "United States", region: "California" });
    expect(o.countries).toEqual(["Canada", "United States"]);
    expect(o.regions).toEqual(["California", "Nevada"]);
    expect(o.cities).toEqual(["Glendale", "Los Angeles"]);
    expect(o.campaigns).toEqual(["(organic)", "hvac-repair", "Winter"]);
  });

  it("labels places and sizes circles by area", () => {
    expect(placeLabel(data.places[0]!)).toBe("Los Angeles, California");
    expect(placeLabel(data.places[3]!)).toBe("Canada");
    expect(radiusFor(0, 10)).toBe(0);
    expect(radiusFor(10, 10)).toBe(34);
    expect(radiusFor(2.5, 10)).toBeCloseTo(5 + 29 * 0.5);
  });
});

describe("map widgets", () => {
  it("activity map and reach map are separate gallery widgets and survive cleaning", () => {
    expect(WIDGET_GALLERY.some((w) => w.key === "map" && w.block.type === "map")).toBe(true);
    expect(WIDGET_GALLERY.some((w) => w.key === "reach" && w.block.type === "reach")).toBe(true);
    const [a, r] = sanitizeBlocks([{ ...ACTIVITY_MAP_BLOCK, id: "abcd1234" }, { ...REACH_MAP_BLOCK, id: "abcd1235" }]);
    expect(a!.type).toBe("map");
    expect(a!.title).toBe("Activity map");
    expect(r!.type).toBe("reach");
    expect(r!.title).toBe("Reach map");
    expect(r!.width).toBe("full");
  });
  it("renames the old visits map that was called Reach map", () => {
    const [b] = sanitizeBlocks([{ ...ACTIVITY_MAP_BLOCK, title: "Reach map", id: "abcd1234" }]);
    expect(b!.title).toBe("Activity map");
  });
  it("each map shows its own data", () => {
    expect(KIND_SOURCES.activity).toEqual(["ga4", "meta"]);
    expect(KIND_SOURCES.reach).toEqual(["rank", "gsc"]);
  });
});

describe("maxZoomFor", () => {
  it("does not zoom past a country or state when its circle is at the centre", () => {
    expect(maxZoomFor(["city", "country"])).toBe(4);
    expect(maxZoomFor(["city", "region"])).toBe(6);
    expect(maxZoomFor(["city"])).toBe(10);
  });
});

describe("search position", () => {
  it("reads Search Console's three-letter country codes", () => {
    expect(countryCode("usa")).toBe("US");
    expect(countryCode("gbr")).toBe("GB");
  });
  it("colours positions by band", () => {
    expect([1, 3, 3.1, 10, 10.5].map(positionBand)).toEqual(["top", "top", "page1", "page1", "far"]);
  });
});

describe("activity map by state", () => {
  it("adds cities up into one circle per state at the state's centre", () => {
    const place = (city: string, region: string, lat: number, lng: number) => ({ country: "United States", region, city, lat, lng, precision: "city" as const });
    const data = {
      places: [place("Los Angeles", "California", 34, -118), place("Glendale", "California", 34.1, -118.2), place("Phoenix", "Arizona", 33.4, -112), { country: "Canada", region: "", city: "", lat: 56, lng: -106, precision: "country" as const }],
      rows: [
        { p: 0, src: "ga4" as const, campaign: "", m: { visits: 10 } },
        { p: 1, src: "ga4" as const, campaign: "", m: { visits: 5 } },
        { p: 2, src: "ga4" as const, campaign: "", m: { visits: 3 } },
        { p: 3, src: "ga4" as const, campaign: "", m: { visits: 1 } },
      ],
    };
    const states = rollUpRegions(totalsByPlace(data, {}, "visits"), "visits", { California: [36.1, -119.7] });
    expect(states.map((s) => [s.place.region || s.place.country, s.m.visits])).toEqual([["California", 15], ["Arizona", 3], ["Canada", 1]]);
    expect(states[0]!.place).toMatchObject({ city: "", precision: "region", lat: 36.1, lng: -119.7 });
    expect(states[1]!.place.lat).toBeCloseTo(33.4);
  });
});
