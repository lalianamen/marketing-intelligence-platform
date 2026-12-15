import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { asNews, asSnapshot, diffSnapshots, MAX_NEWS, mergeNews, shortName, type AppDbSnapshot } from "@/lib/appDbNews";
import { recordAppDbNews } from "@/server/sync/runSync";
import type { Connector, FetchContext } from "@/server/connectors/types";

const base: AppDbSnapshot = {
  v: 1,
  events: ["account_created", "purchase"],
  tables: { "public.app_events": ["id", "at", "name", "meta"], "marketing_intel.events": ["id", "event"] },
};

describe("New in your app's data", () => {
  it("the first look only remembers; later a new event, table and column are reported once each", () => {
    expect(diffSnapshots(null, base, "2026-12-15")).toEqual([]);
    const next: AppDbSnapshot = {
      v: 1,
      events: ["account_created", "purchase", "quiz_finished"],
      tables: { ...base.tables, "public.app_events": ["id", "at", "name", "meta", "utm"], "public.quiz_results": ["id", "score"] },
    };
    expect(diffSnapshots(base, next, "2026-12-15", { quiz_finished: "2026-12-14" })).toEqual([
      { kind: "event", name: "quiz_finished", since: "2026-12-14" },
      { kind: "column", name: "public.app_events.utm", since: "2026-12-15" },
      { kind: "table", name: "public.quiz_results", since: "2026-12-15" },
    ]);
    // Removed things are not news.
    expect(diffSnapshots(next, base, "2026-12-16")).toEqual([]);
  });

  it("keeps the list without repeats, newest first, capped; ignores malformed stored values", () => {
    const a = { kind: "event" as const, name: "x", since: "2026-12-01" };
    const b = { kind: "table" as const, name: "public.t", since: "2026-12-02" };
    expect(mergeNews([a], [a, b])).toEqual([b, a]);
    const many = Array.from({ length: 70 }, (_, i) => ({ kind: "event" as const, name: `e${i}`, since: "2026-12-02" }));
    expect(mergeNews([], many)).toHaveLength(MAX_NEWS);
    expect(asNews([a, { kind: "drop", name: "x", since: "2026-12-01" }, { kind: "event", name: 1 }, null])).toEqual([a]);
    expect(asSnapshot({ v: 2 })).toBeNull();
    expect(asSnapshot(base)).toEqual(base);
    expect(shortName("public.quiz_results")).toBe("quiz_results");
    expect(shortName("reporting.weeks")).toBe("reporting.weeks");
  });

  it("after a load: compares with the stored snapshot, adds to the shown list and stores the new snapshot", async () => {
    const stored: Record<string, unknown> = { funnel_stages: [], schema_snapshot: base, schema_news: [] };
    const calls: unknown[][] = [];
    const db = {
      query: async (sql: string, params: unknown[]) => {
        calls.push([sql, params]);
        if (sql.startsWith("select settings")) return { rows: [{ settings: stored }] };
        Object.assign(stored, JSON.parse(params[1] as string));
        return { rows: [] };
      },
    };
    const next: AppDbSnapshot = { v: 1, events: [...base.events, "quiz_finished"], tables: base.tables };
    const connector = { readSnapshot: async () => ({ snapshot: next, eventFirstDay: { quiz_finished: "2026-12-14" } }) } as unknown as Connector;
    const n = await recordAppDbNews(db as never, "conn-1", connector, {} as FetchContext, "2026-12-15");
    expect(n).toBe(1);
    expect(stored.schema_news).toEqual([{ kind: "event", name: "quiz_finished", since: "2026-12-14" }]);
    expect(stored.schema_snapshot).toEqual(next);
    expect(stored.funnel_stages).toEqual([]);
    // Connectors without a snapshot reader are left alone.
    expect(await recordAppDbNews(db as never, "conn-1", {} as Connector, {} as FetchContext, "2026-12-15")).toBe(0);
  });
});
