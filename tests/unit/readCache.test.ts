import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { clearReadCache, withReadCache } from "@/server/warehouse/readCache";
import type { Warehouse } from "@/server/warehouse/types";

function fakeWarehouse() {
  const calls = { queryDaily: 0, insertRaw: 0 };
  let fail = false;
  const wh = {
    provider: "bigquery",
    async queryDaily(_ref: unknown, range: { from: string }) {
      calls.queryDaily++;
      if (fail) throw new Error("boom");
      return { rows: [{ from: range.from }], stats: {} };
    },
    async insertRaw() {
      calls.insertRaw++;
      return { written: 1, stats: {} };
    },
  } as unknown as Warehouse;
  return { wh, calls, setFail: (v: boolean) => (fail = v) };
}

const ref = { provider: "bigquery", projectId: "p", datasetId: "d", location: "US" } as const;

describe("warehouse read cache", () => {
  beforeEach(() => clearReadCache());

  it("answers a repeated read from memory, per data version and arguments", async () => {
    const f = fakeWarehouse();
    const a = withReadCache(f.wh, "c1|v1");
    await a.queryDaily(ref, { from: "2026-12-01", to: "2026-12-10" });
    await a.queryDaily(ref, { from: "2026-12-01", to: "2026-12-10" });
    expect(f.calls.queryDaily).toBe(1);
    await a.queryDaily(ref, { from: "2026-11-01", to: "2026-11-10" });
    expect(f.calls.queryDaily).toBe(2);
    // New load → new version → fresh read.
    await withReadCache(f.wh, "c1|v2").queryDaily(ref, { from: "2026-12-01", to: "2026-12-10" });
    expect(f.calls.queryDaily).toBe(3);
  });

  it("shares one query between parallel callers and never caches writes or failures", async () => {
    const f = fakeWarehouse();
    const a = withReadCache(f.wh, "c1|v1");
    await Promise.all([a.queryDaily(ref, { from: "x", to: "y" }), a.queryDaily(ref, { from: "x", to: "y" })]);
    expect(f.calls.queryDaily).toBe(1);
    await a.insertRaw(ref, []);
    await a.insertRaw(ref, []);
    expect(f.calls.insertRaw).toBe(2);
    f.setFail(true);
    await expect(a.queryDaily(ref, { from: "e", to: "e" })).rejects.toThrow("boom");
    f.setFail(false);
    await expect(a.queryDaily(ref, { from: "e", to: "e" })).resolves.toBeTruthy();
    expect(a.provider).toBe("bigquery");
  });
});
