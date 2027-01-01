import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { readPlanForm, readYelpJob, suggestYelpText, yelpFeatures, yelpTag, yelpTracking, yelpWebsite, YELP_TEXT_MAX } from "@/lib/studio/yelpAds";
import { parseTag, tagUrl } from "@/lib/studio/fileResults";
import { checkYelpLogin, createYelpProgram, endYelpProgram, setYelpFeatures, yelpJobStatus } from "@/server/studio/yelpAds";
import { StudioError } from "@/server/studio/http";

const TODAY = "2027-01-01";
const ID = "1a2b3c4d-0000-4000-8000-000000000000";
const LOGIN = { username: "not-a-real-login", password: "not-a-real-password" };
const BIZ = "pd4KsaDOBCCMBGEaJJwAbc";

const answer = (status: number, body: unknown) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });

describe("Yelp ad plan form", () => {
  it("reads a usual plan", () => {
    const r = readPlanForm({ budget: "$300", goal: "CALLS", radius: "15", places: "", hours: "on", text: "Fast AC repair in Glendale, call today.", ends: "" }, TODAY);
    expect(r).toEqual({ ok: true, value: { budgetCents: 30000, goal: "CALLS", radius: 15, places: [], openingHours: true, text: "Fast AC repair in Glendale, call today.", endsOn: null } });
  });

  it("uses places instead of the radius when they are given", () => {
    const r = readPlanForm({ budget: "50", goal: "x", radius: "99", places: "91201\nGlendale, CA\n91201\n", text: "" }, TODAY);
    expect(r.ok && r.value).toMatchObject({ goal: "DEFAULT", radius: null, places: ["91201", "Glendale, CA"] });
  });

  it("refuses what Yelp refuses", () => {
    const bad = (raw: Record<string, string>) => readPlanForm({ budget: "300", radius: "15", ...raw }, TODAY).ok;
    expect(bad({ budget: "20" })).toBe(false); // Yelp's minimum is $25
    expect(bad({ budget: "abc" })).toBe(false);
    expect(bad({ radius: "61" })).toBe(false);
    expect(bad({ text: "too short" })).toBe(false);
    expect(bad({ text: "Visit www.example.com for a great deal today" })).toBe(false);
    expect(bad({ text: "x".repeat(YELP_TEXT_MAX + 1) })).toBe(false);
    expect(bad({ ends: TODAY })).toBe(false);
    expect(bad({ places: Array.from({ length: 501 }, (_, i) => String(90000 + i)).join("\n") })).toBe(false);
    expect(bad({ budget: "25" })).toBe(true);
  });
});

describe("Yelp tags", () => {
  it("tags website clicks so visits and sales find the ad", () => {
    expect(yelpTag(ID)).toBe("yl-1a2b3c4d");
    expect(parseTag("yl-1a2b3c4d")).toEqual({ channel: "yelp", key: "1a2b3c4d" });
    expect(yelpTracking(ID)).toContain("utm_source=yelp");
    expect(yelpWebsite("licena.us", ID)).toBe("https://licena.us/?utm_source=yelp&utm_medium=cpc&utm_campaign=yelp_ads&utm_content=yl-1a2b3c4d");
    expect(yelpWebsite(null, ID)).toBeNull();
    expect(tagUrl("https://licena.us/", "yelp_ads", ID, { paid: true, src: false })).toContain("utm_medium=cpc");
  });

  it("suggests a first text within Yelp's limits", () => {
    const s = suggestYelpText("Cool Air LA", "AC repair and installation", "Los Angeles");
    expect(s.length).toBeGreaterThanOrEqual(15);
    expect(s).toContain("Cool Air LA");
    expect(suggestYelpText("", null, null)).toBe("");
  });
});

describe("Yelp ad settings", () => {
  const plan = { id: ID, budgetCents: 30000, goal: "CALLS" as const, radius: 15, places: [], openingHours: true, text: "Fast AC repair in Glendale, call today.", endsOn: null };
  it("sends goal, radius, schedule, tags and text", () => {
    expect(yelpFeatures(plan, BIZ)).toEqual({
      AD_GOAL: { ad_goal: "CALLS" },
      AD_SCHEDULING: { uses_opening_hours: true },
      LINK_TRACKING: { website: yelpTracking(ID), menu: null, call_to_action: yelpTracking(ID) },
      CUSTOM_RADIUS_TARGETING: { custom_radius: 15 },
      CUSTOM_AD_TEXT: { custom_text: plan.text },
    });
  });
  it("sends places for the business instead of a radius", () => {
    const f = yelpFeatures({ ...plan, radius: null, places: ["91201"], text: "" }, BIZ);
    expect(f.CUSTOM_LOCATION_TARGETING).toEqual({ businesses: [{ business_id: BIZ, locations: ["91201"] }] });
    expect(f).not.toHaveProperty("CUSTOM_RADIUS_TARGETING");
    expect(f).not.toHaveProperty("CUSTOM_AD_TEXT");
  });
});

describe("Yelp job status", () => {
  it("is still working until COMPLETED or REJECTED", () => {
    expect(readYelpJob({ status: "PROCESSING" })).toEqual({ state: "working" });
  });
  it("finds the new ad's id", () => {
    const body = { status: "COMPLETED", business_results: [{ status: "COMPLETED", identifier: BIZ, update_results: { program_added: { program_id: { requested_value: "prog-123", status: "COMPLETED" } } } }] };
    expect(readYelpJob(body)).toEqual({ state: "done", programId: "prog-123" });
  });
  it("gives the real reason, not the follow-up ones", () => {
    const body = {
      status: "REJECTED",
      business_results: [{ status: "REJECTED", update_results: {
        program_added: { program_id: { requested_value: null, status: "REJECTED", error: { code: "PARENT_WAS_REJECTED", message: "parent" } } },
        budget: { requested_value: 300, status: "REJECTED", error: { code: "BID_TOO_HIGH_FOR_BUDGET", message: "too low" } },
      } }],
    };
    expect(readYelpJob(body)).toEqual({ state: "refused", code: "BID_TOO_HIGH_FOR_BUDGET", message: "too low" });
  });
});

describe("Yelp Ads API calls", () => {
  it("creates a CPC program with Basic auth and returns the job", async () => {
    const f = vi.fn(async (_url: string, _init?: RequestInit) => answer(200, { job_id: "job-1" }));
    expect(await createYelpProgram(f, LOGIN, { businessId: BIZ, budgetCents: 30000, start: TODAY, end: null })).toBe("job-1");
    const [url, init] = f.mock.calls[0]!;
    const u = new URL(url);
    expect(u.origin + u.pathname).toBe("https://partner-api.yelp.com/v1/reseller/program/create");
    expect(Object.fromEntries(u.searchParams)).toEqual({ business_id: BIZ, program_name: "CPC", budget: "30000", is_autobid: "true", start: TODAY });
    expect(init?.method).toBe("POST");
    expect((init?.headers as Record<string, string>).authorization).toBe(`Basic ${Buffer.from("not-a-real-login:not-a-real-password").toString("base64")}`);
  });

  it("reads status, sets settings and ends", async () => {
    const f = vi.fn(async (url: string, _init?: RequestInit) =>
      url.includes("/status/") ? answer(200, { status: "PROCESSING" }) : url.endsWith("/end") ? answer(200, { job_id: "job-2" }) : answer(200, {}),
    );
    expect(await yelpJobStatus(f, LOGIN, "job-1")).toEqual({ state: "working" });
    await setYelpFeatures(f, LOGIN, "prog-1", { AD_GOAL: { ad_goal: "CALLS" } });
    expect(f.mock.calls[1]![0]).toBe("https://partner-api.yelp.com/program/prog-1/features/v1");
    expect(JSON.parse(String(f.mock.calls[1]![1]?.body))).toEqual({ features: { AD_GOAL: { ad_goal: "CALLS" } } });
    expect(await endYelpProgram(f, LOGIN, "prog-1")).toBe("job-2");
  });

  it("turns Yelp's errors into plain words", async () => {
    const bad = vi.fn(async () => answer(401, { error: { code: "INVALID_OR_MISSING_KEY" } }));
    await expect(checkYelpLogin(bad, LOGIN)).rejects.toMatchObject({ kind: "auth" });
    const busy = vi.fn(async () => answer(400, { error: { code: "CONFLICTS_WITH_ANOTHER_ACTIVE_PROGRAM" } }));
    const err = await createYelpProgram(busy, LOGIN, { businessId: BIZ, budgetCents: 30000, start: TODAY, end: null }).catch((e) => e);
    expect(err).toBeInstanceOf(StudioError);
    expect(err.message).toMatch(/already has a Yelp ad running/);
    // Good logins: an unknown job is simply not found.
    await expect(checkYelpLogin(vi.fn(async () => answer(404, { error: { code: "NOT_FOUND" } })), LOGIN)).resolves.toBeUndefined();
  });
});
