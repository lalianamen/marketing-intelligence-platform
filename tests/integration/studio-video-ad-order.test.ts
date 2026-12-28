import { afterAll, describe, expect, it, vi } from "vitest";
import { cfg as base, createCompany, createVerifiedUser, pool } from "./helpers";

vi.mock("server-only", () => ({}));
vi.mock("@/server/studio/platformCalls", async (orig) => ({
  ...(await orig<typeof import("@/server/studio/platformCalls")>()),
  campaignStep: async (_cfg: unknown, job: { youtubeIds: Record<string, string>; media: { id: string }[] }) => ({ done: true, externalId: job.youtubeIds[job.media[0]!.id] ?? "none", state: {} }),
}));
import { encryptSecret } from "@/server/crypto";
import { listCampaigns } from "@/server/studio/data";
import { checkGoogleVideo, type PlaceContext, type PostPlan } from "@/server/studio/place";
import { runStudioWork } from "@/server/studio/runner";

const cfg = { ...base, google: { ...base.google, clientId: "c", clientSecret: "s" } };

afterAll(async () => {
  vi.unstubAllGlobals();
  await pool.end();
});

describe("a video goes to YouTube first, then becomes a Google ad", () => {
  it("refuses an ad without YouTube, waits for a video on its way, builds the ad once it is there", async () => {
    const u = await createVerifiedUser("vidorder");
    const company = await createCompany(u, "Video Co");
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ access_token: "a", expires_in: 3600 })));
    const q = async (sql: string, v: unknown[]) => (await pool.query<{ id: string }>(sql, v)).rows[0]!.id;
    const media = await q(`insert into public.studio_media (workspace_id, company_id, kind, storage_path, file_name, mime, size_bytes, status) values ($1, $2, 'video', $3, 'a.mp4', 'video/mp4', 10, 'ready') returning id`, [u.workspaceId, company, `${company}/a.mp4`]);
    const account = async (platform: string) => {
      const id = await q(`insert into public.studio_accounts (workspace_id, company_id, platform, external_id, name, ciphertext) values ($1, $2, $3, '123', $3, 'x') returning id`, [u.workspaceId, company, platform]);
      await pool.query(`update public.studio_accounts set ciphertext = $2 where id = $1`, [id, encryptSecret("tok", cfg.tokenEncryptionKey!, id)]);
      return id;
    };
    const yt = await account("youtube");
    const ads = await account("google_ads");
    const ctx = { company: { id: company }, userId: u.id } as unknown as PlaceContext;
    const plan = (privacy: "private" | "public") => ({ accounts: [{ id: yt, platform: "youtube" }], options: { [yt]: { privacy } } }) as unknown as PostPlan;
    await expect(checkGoogleVideo(pool, ctx, media, null)).rejects.toThrow(/Tick YouTube too/);
    await expect(checkGoogleVideo(pool, ctx, media, plan("private"))).rejects.toThrow(/private video/);
    await checkGoogleVideo(pool, ctx, media, plan("public"));

    // Ticked together: the post is scheduled for later, so the ad has to wait.
    const post = await q(`insert into public.studio_posts (workspace_id, company_id, media_ids, title, scheduled_at) values ($1, $2, $3, 'Video', now() + interval '10 minutes') returning id`, [u.workspaceId, company, [media]]);
    await pool.query(`insert into public.studio_post_targets (post_id, company_id, account_id, next_attempt_at) values ($1, $2, $3, now() + interval '10 minutes')`, [post, company, yt]);
    await checkGoogleVideo(pool, ctx, media, null);
    const ad = await q(
      `insert into public.studio_campaigns (workspace_id, company_id, account_id, name, goal, media_ids, daily_budget, start_at, area) values ($1, $2, $3, 'Ad', 'traffic', $4, 5, now(), '{"id":"us"}') returning id`,
      [u.workspaceId, company, ads, [media]],
    );
    await runStudioWork({ budgetMs: 5000, db: pool, cfg });
    const waiting = (await pool.query(`select status, attempts, error, extract(epoch from next_attempt_at - now())::int as secs from public.studio_campaigns where id = $1`, [ad])).rows[0];
    expect(waiting).toMatchObject({ status: "creating", attempts: 0, error: null });
    expect(waiting.secs).toBeGreaterThan(500);
    expect((await listCampaigns(pool, company))[0]!.waits_video).toBe(true);

    await pool.query(`update public.studio_post_targets set status = 'published', external_id = 'yt-video-1', published_at = now() where post_id = $1`, [post]);
    await pool.query(`update public.studio_campaigns set next_attempt_at = now() where id = $1`, [ad]);
    await runStudioWork({ budgetMs: 5000, db: pool, cfg });
    expect((await pool.query(`select status, state->>'external_id' as v, state->>'waiting' as w from public.studio_campaigns where id = $1`, [ad])).rows[0]).toEqual({ status: "paused", v: "yt-video-1", w: null });
    expect((await listCampaigns(pool, company))[0]!.waits_video).toBe(false);
  });
});
