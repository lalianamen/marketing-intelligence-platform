import { describe, expect, it, vi } from "vitest";
import { cfg, createCompany, createVerifiedUser, pool } from "./helpers";
vi.mock("server-only", () => ({}));
import { checkYouTubeWait, startYouTubeWait } from "@/server/studio/youtubeWait";

const KEY = cfg.tokenEncryptionKey ?? Buffer.alloc(32, 5).toString("base64");
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const google = { clientId: "cid", clientSecret: "sec" };

describe("YouTube: create a channel, then it connects by itself", () => {
  it("waits while there is no channel, connects it once YouTube shows it, and is single-use", async () => {
    const u = await createVerifiedUser("ytwait");
    const companyId = await createCompany(u, "YT Wait Co");
    const ws = (await pool.query<{ workspace_id: string }>("select workspace_id from public.companies where id = $1", [companyId])).rows[0]!.workspace_id;
    const id = await startYouTubeWait(pool, KEY, { workspaceId: ws, companyId, userId: u.id }, "refresh-123");
    const raw = await pool.query<{ ciphertext: string }>("select ciphertext from public.studio_youtube_waits where id = $1", [id]);
    expect(raw.rows[0]!.ciphertext).not.toContain("refresh-123");

    let channels: unknown[] = [];
    const f = vi.fn(async (url: string) => (url.includes("oauth2") || url.includes("token") ? json({ access_token: "acc", expires_in: 3600 }) : json({ items: channels })));
    expect(await checkYouTubeWait(pool, KEY, google, { companyId, userId: u.id }, id, f as never)).toEqual({ status: "waiting" });

    // someone else cannot use the wait
    const other = await createVerifiedUser("ytother");
    expect(await checkYouTubeWait(pool, KEY, google, { companyId, userId: other.id }, id, f as never)).toEqual({ status: "expired" });

    channels = [{ id: "UCabcdefghijklmnop123456", snippet: { title: "Cool Air HVAC" } }];
    const r = await checkYouTubeWait(pool, KEY, google, { companyId, userId: u.id }, id, f as never);
    expect(r).toEqual({ status: "connected", count: 1, names: ["Cool Air HVAC"] });
    const acc = await pool.query("select platform, name from public.studio_accounts where company_id = $1", [companyId]);
    expect(acc.rows).toEqual([{ platform: "youtube", name: "Cool Air HVAC" }]);
    expect(await checkYouTubeWait(pool, KEY, google, { companyId, userId: u.id }, id, f as never)).toEqual({ status: "expired" });
  });
});
