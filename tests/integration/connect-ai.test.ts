import { afterAll, expect, it, vi } from "vitest";

const user = vi.hoisted(() => ({ id: "" }));
const verdict = vi.hoisted(() => ({ value: "ok" }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/server/supabase/server", () => ({ getUser: async () => ({ user }) }));
vi.mock("@/server/assistant/keys", () => ({ verifyKey: async () => verdict.value }));

import { connectAiAction } from "@/app/app/ai/actions";
import { listAiKeys } from "@/server/assistant/credentials";
import { getPool } from "@/server/db";
import { createVerifiedUser, pool } from "./helpers";

afterAll(async () => {
  await pool.end();
  await getPool().end();
});

it("connects an AI without a company, keeps only keys the AI company accepted", async () => {
  const u = await createVerifiedUser("connectai");
  const other = await createVerifiedUser("connectaiother");
  user.id = u.id;
  const key = "fixture-" + "k".repeat(30); // secret-scan:allow-fixture
  expect(await connectAiAction("nobody", key)).toMatchObject({ ok: false });
  expect(await connectAiAction("anthropic", key)).toMatchObject({ ok: false, vars: { name: "Claude" } });
  for (const v of ["invalid", "unreachable"]) {
    verdict.value = v;
    expect(await connectAiAction("gemini", key)).toMatchObject({ ok: false, vars: { company: "Google" } });
  }
  expect(await listAiKeys(pool, u.id)).toEqual([]);
  verdict.value = "ok";
  expect(await connectAiAction("gemini", ` ${key}\n`)).toEqual({ ok: true });
  expect(await listAiKeys(pool, u.id)).toMatchObject([{ provider: "gemini", hint: "kkkk" }]);
  expect(await listAiKeys(pool, other.id)).toEqual([]);
});
