import { describe, expect, it } from "vitest";
import { dfsGetTask, dfsPostTasks, findPositions, isOurs } from "@/server/rank/dataforseo";
import { areaLocation, milesBetween, monthlyCost, US_STATES, parseCityLines, parseKeywords, parseZips } from "@/lib/rankPlaces";
import { zipsWithin } from "@/server/rank/tracker";
import { goodness, heatColor } from "@/lib/reachMap";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("DataForSEO results", () => {
  const items = [
    { type: "local_pack", rank_group: 1, domain: "other.com", title: "Other HVAC" },
    { type: "local_pack", rank_group: 2, domain: null, title: "Cool Air HVAC Repair" },
    { type: "organic", rank_group: 1, domain: "big.com", url: "https://big.com/" },
    { type: "organic", rank_group: 2, domain: "www.coolair.example", url: "https://www.coolair.example/ac" },
    { type: "organic", rank_group: 3, domain: "blog.coolair.example", url: "https://blog.coolair.example/x" },
  ];
  it("finds the site's first organic place and its place in the Maps block", () => {
    expect(findPositions(items, "coolair.example", "Cool Air")).toEqual({ position: 2, url: "https://www.coolair.example/ac", localPosition: 2 });
    expect(findPositions(items, "https://www.nobody.example/", "")).toEqual({ position: null, url: null, localPosition: null });
  });
  it("matches subdomains, not look-alike domains", () => {
    expect(isOurs("shop.coolair.example", "coolair.example")).toBe(true);
    expect(isOurs("notcoolair.example", "coolair.example")).toBe(false);
  });
  it("posts tasks with the point and depth, and reads queue states", async () => {
    const calls: { url: string; body: unknown }[] = [];
    const f = async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : null });
      if (String(url).endsWith("/task_post")) return json({ status_code: 20000, tasks: [{ id: "11111111-aaaa-bbbb-cccc-000000000001", status_code: 20100, data: { tag: "7" } }] });
      if (String(url).includes("000000000001")) return json({ status_code: 20000, tasks: [{ status_code: 20000, result: [{ items }] }] });
      return json({ status_code: 20000, tasks: [{ status_code: 40602, status_message: "Task In Queue." }] });
    };
    const key = { login: "a", password: "b" };
    const posted = await dfsPostTasks(key, [{ keyword: "ac repair", lat: 34.05, lng: -118.24, depth: 30, tag: "7" }], f as typeof fetch);
    expect(posted).toEqual([{ tag: "7", id: "11111111-aaaa-bbbb-cccc-000000000001", error: null }]);
    expect(calls[0]!.body).toEqual([{ keyword: "ac repair", location_coordinate: "34.0500000,-118.2400000,200", language_code: "en", device: "desktop", depth: 30, tag: "7" }]);
    expect((await dfsGetTask(key, "11111111-aaaa-bbbb-cccc-000000000001", f as typeof fetch)).state).toBe("done");
    expect(await dfsGetTask(key, "11111111-aaaa-bbbb-cccc-000000000002", f as typeof fetch)).toEqual({ state: "waiting" });
    await dfsPostTasks(key, [{ keyword: "ac repair", lat: 39.8, lng: -98.6, area: areaLocation("country:us"), depth: 10, tag: "7" }], f as typeof fetch);
    expect(calls.at(-1)!.body).toEqual([{ keyword: "ac repair", location_code: 2840, language_code: "en", device: "desktop", depth: 10, tag: "7" }]);
    await dfsPostTasks(key, [{ keyword: "ac repair", lat: 36.1, lng: -119.7, area: areaLocation("state:CA"), depth: 10, tag: "7" }], f as typeof fetch);
    expect(calls.at(-1)!.body).toEqual([{ keyword: "ac repair", location_name: "California,United States", language_code: "en", device: "desktop", depth: 10, tag: "7" }]);
    expect(US_STATES).toHaveLength(50);
    expect(areaLocation("city:los angeles|ca")).toBeNull();
  });
});

describe("radius around the business", () => {
  it("measures miles and finds ZIP codes nearest first", async () => {
    expect(milesBetween(34.0522, -118.2437, 34.1425, -118.2551)).toBeGreaterThan(5);
    expect(milesBetween(34.0522, -118.2437, 34.1425, -118.2551)).toBeLessThan(7);
    const r = await zipsWithin("91201", 5);
    expect(r.center?.key).toBe("zip:91201");
    expect(r.places[0]!.key).toBe("zip:91201");
    expect(r.places.length).toBeGreaterThan(10);
    expect(r.places.every((p) => milesBetween(r.center!.lat, r.center!.lng, p.lat, p.lng) <= 5)).toBe(true);
    expect((await zipsWithin("00000", 5)).center).toBeNull();
  });
});

describe("rank settings", () => {
  it("cleans searches, ZIP codes and city lines", () => {
    expect(parseKeywords("ac repair\nAC Repair, hvac  near me\n\n")).toEqual(["ac repair", "hvac near me"]);
    expect(parseZips("90012, 91201 9120 90012")).toEqual(["90012", "91201"]);
    expect(parseCityLines("Glendale, CA\nBurbank")).toEqual([{ city: "Glendale", state: "CA" }, { city: "Burbank", state: "" }]);
  });
  it("estimates the monthly price", () => {
    // 5 searches × 10 cities × ($0.0012 first page + 2 × $0.0006) × ~4.3 weeks
    expect(monthlyCost(5, 10, 30, 7)).toBeCloseTo(0.52, 2);
  });
});

describe("map colours", () => {
  it("goes from red (weak) to green (strong)", () => {
    expect(heatColor(0)).toBe("hsl(0, 75%, 42%)");
    expect(heatColor(1)).toBe("hsl(120, 75%, 42%)");
    expect(goodness("rankPos", 1, 0)).toBe(1);
    expect(goodness("rankPos", 31, 0)).toBe(0);
    expect(goodness("visits", 25, 100)).toBe(0.5);
  });
});
