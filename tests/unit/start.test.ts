import { describe, expect, it, vi } from "vitest";
import { readBusiness, type AskAi } from "@/server/start/readBusiness";
import { emptyFacts, goalOf, readFacts, startStep, timezoneOf } from "@/lib/start/facts";
import { simpleDraft } from "@/lib/studio/searchAds";

vi.mock("server-only", () => ({}));

const SITE: Record<string, string> = {
  "/": `<html><head><title>Cool Air | AC Repair in Glendale</title><meta name="description" content="Air conditioning and heating">
    <script type="application/ld+json">{"@type":"HVACBusiness","name":"Cool Air &amp; Heat","telephone":"+1 818-555-0100","address":{"@type":"PostalAddress","addressLocality":"Glendale","addressRegion":"CA"}}</script></head>
    <body><h1>HVAC company</h1><h2>AC installation</h2><h2>Furnace repair</h2><a href="/service-areas">Service areas</a><a href="/blog">Blog</a>
    <footer>Site by Studio, 5 Main St, New York, NY 10001</footer></body></html>`,
  "/service-areas": `<title>Areas</title><body><ul><li>Burbank</li><li><a href="/p">AC Repair in Pasadena</a></li><li>Commercial</li><li>Lennox</li><li>San Francisco</li></ul></body>`,
};
const asked: string[] = [];
const fetchSite = async (url: string | URL | Request) => {
  const path = new URL(String(url)).pathname;
  asked.push(path);
  return SITE[path] ? new Response(SITE[path], { headers: { "content-type": "text/html" } }) : new Response("", { status: 404 });
};
const opts = { fetch: fetchSite as never, check: async () => undefined };

describe("reading a business from its website", () => {
  it("finds the name, kind, services, phone and nearby cities without AI", async () => {
    const r = await readBusiness("coolair.example", opts);
    if (!r.ok) throw new Error(r.error);
    expect(r.value).toMatchObject({ read: true, ai: false, facts: { name: "Cool Air & Heat", kind: "hvac", phone: "(818) 555-0100", website: "https://coolair.example", radius: "15" } });
    expect(r.value.facts.services).toEqual(expect.arrayContaining(["AC repair", "AC installation", "Furnace repair"]));
    // The studio in New York and a city far away are not where the business works.
    expect(r.value.facts.places).toEqual(["Glendale, CA", "Burbank, CA", "Pasadena, CA"]);
    expect(asked).not.toContain("/blog");
  });

  it("takes the AI's answer, but no invented city; a failed AI leaves the rules' result", async () => {
    const ask = (text: string): AskAi => async () => ({ ok: true, text });
    const r = await readBusiness("coolair.example", { ...opts, ask: ask('{"name":"Cool Air","kind":"hvac","services":["Ductless AC repair"],"places":["Glendale, CA","Atlantis, CA"]}') });
    expect(r).toMatchObject({ ok: true, value: { ai: true, facts: { name: "Cool Air", services: ["Ductless AC repair"], places: ["Glendale, CA"] } } });
    const bad = await readBusiness("coolair.example", { ...opts, ask: async () => ({ ok: false, message: "no money" }) });
    expect(bad).toMatchObject({ ok: true, value: { ai: false, facts: { kind: "hvac" } } });
  });

  it("goes on by hand when the site does not open, and refuses a page on someone else's site", async () => {
    expect(await readBusiness("gone.example", { ...opts, fetch: (async () => new Response("", { status: 500 })) as never })).toMatchObject({ ok: true, value: { read: false, facts: { website: "https://gone.example", services: [] } } });
    expect((await readBusiness("https://www.facebook.com/coolair", opts)).ok).toBe(false);
    expect((await readBusiness("localhost", opts)).ok).toBe(false);
  });
});

describe("what the owner confirms", () => {
  const good = { ...emptyFacts(), name: "Cool Air", kind: "hvac" as const, services: ["AC repair"], places: ["Glendale, CA"], phone: "818 555 0100" };
  it("is checked before a company is made", () => {
    expect(readFacts(good, false)).toMatchObject({ ok: true, value: { phone: "(818) 555-0100" } });
    for (const bad of [{ name: "" }, { services: [] }, { places: [] }, { services: ["ремонт"] }, { phone: "12" }, { kind: "x" }, { website: "yelp.com/biz/x" }]) expect(readFacts({ ...good, ...bad }, false).ok).toBe(false);
    expect(readFacts({ ...good, website: "xfitness.com" }, false).ok).toBe(true);
  });
  it("decides calls or visits, the time zone and the step", () => {
    expect([goalOf(good), goalOf({ ...good, phone: "" }), goalOf({ ...good, kind: "store" })]).toEqual(["calls", "traffic", "traffic"]);
    expect([timezoneOf(["Glendale, CA"]), timezoneOf(["Dallas, Texas"]), timezoneOf(["Miami, FL"])]).toEqual(["America/Los_Angeles", "America/Chicago", "America/New_York"]);
    expect(startStep({ draft: false, account: true, campaign: null })).toBe("ad");
    expect(startStep({ draft: true, account: false, campaign: null })).toBe("connect");
    expect(startStep({ draft: true, account: true, campaign: null })).toBe("create");
    expect(startStep({ draft: true, account: true, campaign: "paused" })).toBe("check");
    expect(startStep({ draft: true, account: false, campaign: "active" })).toBe("on");
  });
  it("a local business in many cities is found nearby, not online", () => {
    const d = simpleDraft({ company: "Cool Air", site: "", what: "AC repair", own: [], place: "", local: false, near: true, goal: "calls", language: "en", explainIn: "English", page: null, queries: [] })!;
    expect(d.groups[0]!.keywords).toContain("ac repair near me");
    expect(JSON.stringify(d)).not.toMatch(/online/i);
  });
});
