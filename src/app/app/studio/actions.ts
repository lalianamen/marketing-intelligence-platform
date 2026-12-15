"use server";

import { randomUUID } from "node:crypto";
import { redirect } from "next/navigation";
import { getManageContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { loadConfig, studioStorageConfigured } from "@/server/config";
import { redact } from "@/server/crypto";
import { zonedTimeToUtc } from "@/lib/dates";
import { AD_PLATFORMS, GOALS, isAreaId, mediaProblem, PLATFORMS, PUBLISH_PLATFORMS, type CampaignGoal, type StudioPlatform } from "@/lib/studio/platforms";
import { objectInfo, removeObjects, signedUploadUrl } from "@/server/studio/storage";
import { listStudioAccounts, markAccountExpired, usableAccount } from "@/server/studio/accounts";
import { kickStudio } from "@/server/studio/data";
import { switchCampaign } from "@/server/studio/platformCalls";
import { StudioError } from "@/server/studio/http";
import { checkYouTubeWait, type YouTubeWaitResult } from "@/server/studio/youtubeWait";

// Ad Studio actions. Only people who manage the company (owner / editor) change anything here.
// Every id from the form is checked against the selected company before use.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const go = (path: string, q: Record<string, string>) => redirect(`${path}?${new URLSearchParams(q)}`);

// ---------------------------------------------------------------------------
// Library
// ---------------------------------------------------------------------------

export type UploadTicket = { ok: true; mediaId: string; uploadUrl: string } | { ok: false; error: string };

/** Step 1 of an upload: a library row and a one-time link to put the file straight into storage. */
export async function startUpload(input: { name: string; type: string; size: number }): Promise<UploadTicket> {
  const ctx = await getManageContext("studio");
  const cfg = loadConfig();
  if (!studioStorageConfigured(cfg)) return { ok: false, error: "File storage is not set up on this server yet." };
  const mime = String(input.type || "").toLowerCase();
  const kind = mime.startsWith("image/") ? "image" : mime.startsWith("video/") ? "video" : null;
  if (!kind || !/^(image|video)\/[a-z0-9.+-]{1,40}$/.test(mime)) return { ok: false, error: `${input.name}: only pictures and videos.` };
  if (mime === "image/svg+xml") return { ok: false, error: `${input.name}: SVG pictures are not supported by ad platforms.` };
  const size = Math.floor(Number(input.size));
  if (!(size > 0)) return { ok: false, error: `${input.name}: the file is empty.` };
  if (size > cfg.studio.maxUploadMb * 1024 * 1024) return { ok: false, error: `${input.name}: larger than ${cfg.studio.maxUploadMb} MB.` };
  const db = getPool();
  const rl = await db.query<{ ok: boolean }>("select private.rate_limit_hit($1, 300, 3600) as ok", [`studio-upload:${ctx.userId}`]);
  if (!rl.rows[0]?.ok) return { ok: false, error: "Too many uploads in an hour. Please wait a little." };
  const id = randomUUID();
  const safe = String(input.name).normalize("NFKD").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(-120) || `file.${mime.split("/")[1]}`;
  const path = `${ctx.company.id}/${id}/${safe}`;
  try {
    const uploadUrl = await signedUploadUrl(path);
    await db.query(
      `insert into public.studio_media (id, workspace_id, company_id, kind, storage_path, file_name, mime, size_bytes, created_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [id, ctx.company.workspace_id, ctx.company.id, kind, path, String(input.name).slice(0, 200) || safe, mime, size, ctx.userId],
    );
    return { ok: true, mediaId: id, uploadUrl };
  } catch (err) {
    return { ok: false, error: err instanceof StudioError ? err.message : "Could not prepare the upload. Please try again." };
  }
}

/** Step 2: the file is in storage; check it really is, with the size we were told, and show it. */
export async function finishUpload(input: { mediaId: string; width?: number | null; height?: number | null; duration?: number | null }): Promise<{ ok: boolean; error?: string }> {
  const ctx = await getManageContext("studio");
  if (!UUID.test(input.mediaId)) return { ok: false, error: "Unknown file." };
  const db = getPool();
  const row = (await db.query<{ storage_path: string; size_bytes: number }>(
    `select storage_path, size_bytes from public.studio_media where id = $1 and company_id = $2 and status = 'uploading'`,
    [input.mediaId, ctx.company.id],
  )).rows[0];
  if (!row) return { ok: false, error: "Unknown file." };
  const info = await objectInfo(row.storage_path).catch(() => null);
  if (!info) return { ok: false, error: "The file did not arrive. Please upload it again." };
  const dim = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) > 0 && Number(v) < 100000 ? Math.round(Number(v)) : null);
  const dur = Number.isFinite(Number(input.duration)) && Number(input.duration) >= 0 ? Number(input.duration) : null;
  await db.query(
    `update public.studio_media set status = 'ready', size_bytes = $3, width = $4, height = $5, duration_sec = $6 where id = $1 and company_id = $2`,
    [input.mediaId, ctx.company.id, info.size, dim(input.width), dim(input.height), dur],
  );
  return { ok: true };
}

export async function deleteMediaAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("studio");
  const id = String(form.get("media") ?? "");
  if (!UUID.test(id)) go("/app/studio", {});
  const db = getPool();
  const row = (await db.query<{ storage_path: string }>(`delete from public.studio_media where id = $1 and company_id = $2 returning storage_path`, [id, ctx.company.id])).rows[0];
  if (row) await removeObjects([row.storage_path]).catch(() => undefined);
  go("/app/studio", { removed: "1" });
}

// ---------------------------------------------------------------------------
// Posts
// ---------------------------------------------------------------------------

function whenFromForm(form: FormData, tz: string): Date | "invalid" {
  if (String(form.get("when") ?? "now") === "now") return new Date();
  const local = String(form.get("at") ?? "");
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(local);
  if (!m) return "invalid";
  try {
    return zonedTimeToUtc(m[1]!, m[2]!, tz);
  } catch {
    return "invalid";
  }
}

export async function createPostAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("studio");
  const db = getPool();
  const back = (error: string) => go("/app/studio/publish", { error });
  const mediaIds = [...new Set(form.getAll("media").map(String).filter((x) => UUID.test(x)))];
  const accountIds = [...new Set(form.getAll("account").map(String).filter((x) => UUID.test(x)))];
  const caption = String(form.get("caption") ?? "").trim().slice(0, 5000);
  const title = String(form.get("title") ?? "").trim().slice(0, 100);
  if (mediaIds.length === 0) back("Choose at least one picture or video.");
  if (mediaIds.length > 10) back("At most 10 files in one post.");
  if (accountIds.length === 0) back("Tick where to publish.");
  const media = (await db.query<{ id: string; kind: "image" | "video" }>(
    `select id, kind from public.studio_media where company_id = $1 and id = any($2::uuid[]) and status = 'ready'`,
    [ctx.company.id, mediaIds],
  )).rows;
  if (media.length !== mediaIds.length) back("A chosen file is no longer in the library.");
  const kinds = mediaIds.map((id) => media.find((m) => m.id === id)!.kind);
  const accounts = (await listStudioAccounts(db, ctx.company.id)).filter((a) => accountIds.includes(a.id));
  if (accounts.length !== accountIds.length) back("A chosen account is no longer connected.");
  for (const a of accounts) {
    if (!(PUBLISH_PLATFORMS as readonly string[]).includes(a.platform)) back(`${a.name} is an ad account; create ads on the Ads page.`);
    if (a.status === "expired") back(`${a.name}: the sign-in expired. Connect it again on the Accounts page.`);
    const problem = mediaProblem(a.platform, kinds);
    if (problem) back(problem);
    if (caption.length > PLATFORMS[a.platform].maxCaption) back(`${PLATFORMS[a.platform].label}: the text is longer than ${PLATFORMS[a.platform].maxCaption} characters.`);
    if (a.platform === "youtube" && !title) back("YouTube needs a title.");
  }
  const when = whenFromForm(form, ctx.company.timezone);
  if (when === "invalid") back("Choose the date and time to publish.");
  const at = when as Date;
  if (at.getTime() > Date.now() + 180 * 86400_000) back("Choose a time within the next 6 months.");
  const rl = await db.query<{ ok: boolean }>("select private.rate_limit_hit($1, 200, 86400) as ok", [`studio-post:${ctx.company.id}`]);
  if (!rl.rows[0]?.ok) back("Too many posts today for this company.");
  const post = await db.query<{ id: string }>(
    `insert into public.studio_posts (workspace_id, company_id, media_ids, caption, title, scheduled_at, created_by)
     values ($1, $2, $3, $4, $5, $6, $7) returning id`,
    [ctx.company.workspace_id, ctx.company.id, mediaIds, caption, title, at.toISOString(), ctx.userId],
  );
  for (const a of accounts) {
    await db.query(`insert into public.studio_post_targets (post_id, company_id, account_id, next_attempt_at) values ($1, $2, $3, $4)`, [post.rows[0]!.id, ctx.company.id, a.id, at.toISOString()]);
  }
  if (at.getTime() <= Date.now() + 60_000) kickStudio();
  go("/app/studio/publish", { created: at.getTime() <= Date.now() + 60_000 ? "now" : "later" });
}

export async function cancelPostAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("studio");
  const id = String(form.get("post") ?? "");
  if (UUID.test(id)) {
    const db = getPool();
    const r = await db.query(`update public.studio_posts set status = 'cancelled' where id = $1 and company_id = $2 and status = 'scheduled' and scheduled_at > now()`, [id, ctx.company.id]);
    if (r.rowCount) await db.query(`update public.studio_post_targets set status = 'cancelled' where post_id = $1 and status = 'pending'`, [id]);
  }
  go("/app/studio/publish", {});
}

export async function retryTargetAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("studio");
  const id = String(form.get("target") ?? "");
  if (UUID.test(id)) {
    const db = getPool();
    const r = await db.query<{ post_id: string }>(
      `update public.studio_post_targets set status = 'pending', attempts = 0, error = null, next_attempt_at = now(), lease_until = null
        where id = $1 and company_id = $2 and status = 'failed' returning post_id`,
      [id, ctx.company.id],
    );
    if (r.rows[0]) {
      await db.query(`update public.studio_posts set status = 'publishing' where id = $1`, [r.rows[0].post_id]);
      kickStudio();
    }
  }
  go("/app/studio/publish", {});
}

// ---------------------------------------------------------------------------
// Campaigns
// ---------------------------------------------------------------------------

export async function createCampaignAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("studio");
  const db = getPool();
  const back = (error: string) => go("/app/studio/ads", { error });
  const accountId = String(form.get("account") ?? "");
  const account = (await listStudioAccounts(db, ctx.company.id)).find((a) => a.id === accountId);
  if (!account || !(AD_PLATFORMS as readonly string[]).includes(account.platform)) back("Choose the ad account.");
  const a = account!;
  if (a.status === "expired") back(`${a.name}: the sign-in expired. Connect it again on the Accounts page.`);
  const goal = String(form.get("goal") ?? "") as CampaignGoal;
  if (!(goal in GOALS)) back("Choose what the ad should bring.");
  if (goal === "calls" && a.platform !== "meta_ads") back("Phone-call ads are available on Meta only.");
  const mediaId = String(form.get("media") ?? "");
  const media = (await db.query<{ id: string; kind: "image" | "video"; width: number | null; height: number | null }>(
    `select id, kind, width, height from public.studio_media where company_id = $1 and id = $2 and status = 'ready'`,
    [ctx.company.id, UUID.test(mediaId) ? mediaId : null],
  )).rows[0];
  if (!media) back("Choose the picture or video for the ad.");
  const problem = mediaProblem(a.platform, [media!.kind]);
  if (problem) back(problem);
  const logoId = String(form.get("logo") ?? "");
  if (a.platform === "google_ads" && !UUID.test(logoId)) back("Google Ads needs a square logo picture.");
  const logo = UUID.test(logoId)
    ? (await db.query<{ id: string }>(`select id from public.studio_media where company_id = $1 and id = $2 and kind = 'image' and status = 'ready'`, [ctx.company.id, logoId])).rows[0]
    : undefined;
  if (UUID.test(logoId) && !logo) back("The logo picture is no longer in the library.");

  const name = String(form.get("name") ?? "").trim().slice(0, 150) || `Ad ${new Date().toISOString().slice(0, 10)}`;
  const headline = String(form.get("headline") ?? "").trim().slice(0, 200);
  const text = String(form.get("text") ?? "").trim().slice(0, 2000);
  if (text.length > PLATFORMS[a.platform as StudioPlatform].maxCaption) back(`${PLATFORMS[a.platform as StudioPlatform].label}: the ad text is longer than ${PLATFORMS[a.platform as StudioPlatform].maxCaption} characters.`);
  let link: string | null = String(form.get("link") ?? "").trim() || null;
  if (link && !/^https?:\/\//i.test(link)) link = `https://${link}`;
  if (link) {
    try {
      const u = new URL(link);
      if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error();
      link = u.toString().replace(/^http:/, "https:");
    } catch {
      back("The website address does not look right.");
    }
  }
  if (goal !== "calls" && !link) back("Add the website address the ad opens.");
  const phoneRaw = String(form.get("phone") ?? "").replace(/[^\d+]/g, "");
  const phone = phoneRaw ? (phoneRaw.startsWith("+") ? phoneRaw : `+1${phoneRaw.replace(/^1/, "")}`) : null;
  if (goal === "calls" && !(phone && /^\+[0-9]{8,15}$/.test(phone))) back("Add the phone number people should call, e.g. +1 213 555 0100.");
  const budget = Number(String(form.get("budget") ?? "").replace(",", "."));
  if (!(budget >= 1 && budget <= 100000)) back("Set a daily budget (at least 1).");
  const area = String(form.get("area") ?? "");
  if (!isAreaId(area)) back("Choose where to show the ad.");
  const radius = Math.min(50, Math.max(1, Math.round(Number(form.get("radius") ?? 15) || 15)));

  const date = (k: string) => String(form.get(k) ?? "");
  const startDate = date("start");
  const endDate = date("end");
  const DAY = /^\d{4}-\d{2}-\d{2}$/;
  if (!DAY.test(startDate)) back("Choose the start date.");
  const startAt = zonedTimeToUtc(startDate, "00:00", ctx.company.timezone);
  const start = startAt.getTime() < Date.now() + 5 * 60_000 ? new Date(Date.now() + 10 * 60_000) : startAt;
  let end: Date | null = null;
  if (endDate) {
    if (!DAY.test(endDate)) back("The end date does not look right.");
    end = zonedTimeToUtc(endDate, "23:59", ctx.company.timezone);
    if (end.getTime() <= start.getTime() + 3600_000) back("The end date must be after the start date.");
  }
  const rl = await db.query<{ ok: boolean }>("select private.rate_limit_hit($1, 50, 86400) as ok", [`studio-campaign:${ctx.company.id}`]);
  if (!rl.rows[0]?.ok) back("Too many new campaigns today for this company.");
  await db.query(
    `insert into public.studio_campaigns (workspace_id, company_id, account_id, name, goal, media_ids, logo_media_id, headline, primary_text, link_url, phone,
                                          daily_budget, currency, start_at, end_at, area, created_by)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
    [
      ctx.company.workspace_id, ctx.company.id, a.id, name, goal, [media!.id], logo?.id ?? null, headline, text, link, goal === "calls" ? phone : null,
      Math.round(budget * 100) / 100, typeof a.details.currency === "string" ? a.details.currency : null, start.toISOString(), end?.toISOString() ?? null,
      JSON.stringify({ id: area, radius_miles: radius }), ctx.userId,
    ],
  );
  kickStudio();
  go("/app/studio/ads", { created: "1" });
}

export async function switchCampaignAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("studio");
  const db = getPool();
  const id = String(form.get("campaign") ?? "");
  const on = String(form.get("on") ?? "") === "1";
  const c = (await db.query<{ id: string; account_id: string; state: Record<string, unknown>; status: string }>(
    `select id, account_id, state, status from public.studio_campaigns where id = $1 and company_id = $2`,
    [UUID.test(id) ? id : null, ctx.company.id],
  )).rows[0];
  if (!c || !["paused", "active"].includes(c.status)) go("/app/studio/ads", { error: "This campaign cannot be switched right now." });
  const cfg = loadConfig();
  try {
    const account = await usableAccount(db, cfg, ctx.company.id, c!.account_id);
    await switchCampaign(cfg, { account, state: c!.state, on });
  } catch (err) {
    const msg = err instanceof StudioError ? err.message : "The platform did not answer. Please try again.";
    if (err instanceof StudioError && err.kind === "auth") await markAccountExpired(db, c!.account_id, msg);
    if (!(err instanceof StudioError)) console.error(JSON.stringify({ level: "error", msg: "studio.switch_failed", error: redact(String((err as Error).message)) }));
    go("/app/studio/ads", { error: msg });
  }
  await db.query(`update public.studio_campaigns set status = $3, error = null, updated_at = now() where id = $1 and company_id = $2`, [c!.id, ctx.company.id, on ? "active" : "paused"]);
  await db.query(
    `insert into public.audit_logs (workspace_id, company_id, actor_user_id, action, target_type, target_id, metadata)
     values ($1, $2, $3, $4, 'studio_campaign', $5, '{}')`,
    [ctx.company.workspace_id, ctx.company.id, ctx.userId, on ? "studio.campaign_on" : "studio.campaign_off", c!.id],
  );
  go("/app/studio/ads", { switched: on ? "on" : "off" });
}

export async function retryCampaignAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("studio");
  const id = String(form.get("campaign") ?? "");
  if (UUID.test(id)) {
    const r = await getPool().query(
      `update public.studio_campaigns set status = 'creating', attempts = 0, error = null, next_attempt_at = now(), lease_until = null, updated_at = now()
        where id = $1 and company_id = $2 and status = 'failed'`,
      [id, ctx.company.id],
    );
    if (r.rowCount) kickStudio();
  }
  go("/app/studio/ads", {});
}

export async function deleteCampaignAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("studio");
  const id = String(form.get("campaign") ?? "");
  // Only campaigns that are not running are removed from the list (nothing is deleted on the platform).
  if (UUID.test(id)) await getPool().query(`delete from public.studio_campaigns where id = $1 and company_id = $2 and status in ('failed', 'ended', 'paused')`, [id, ctx.company.id]);
  go("/app/studio/ads", {});
}

// ---------------------------------------------------------------------------
// Accounts
// ---------------------------------------------------------------------------

export async function removeAccountAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("studio");
  const id = String(form.get("account") ?? "");
  if (UUID.test(id)) {
    const db = getPool();
    const running = await db.query(`select 1 from public.studio_campaigns where account_id = $1 and status = 'active'`, [id]);
    if (running.rowCount) go("/app/studio/accounts", { error: "Switch off this account's running campaigns first." });
    await db.query(`delete from public.studio_accounts where id = $1 and company_id = $2`, [id, ctx.company.id]);
  }
  go("/app/studio/accounts", { removed: "1" });
}

/** Which Facebook Page (and its Instagram) Meta ads show as. */
export async function setAdsPageAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("studio");
  const db = getPool();
  const id = String(form.get("account") ?? "");
  const pageAccount = String(form.get("page") ?? "");
  const all = await listStudioAccounts(db, ctx.company.id);
  const ads = all.find((a) => a.id === id && a.platform === "meta_ads");
  const page = all.find((a) => a.id === pageAccount && a.platform === "facebook_page");
  if (!ads || !page) go("/app/studio/accounts", { error: "Choose a Facebook Page." });
  const ig = all.find((a) => a.platform === "instagram" && a.details.page_id === page!.external_id);
  await db.query(
    `update public.studio_accounts set details = details || $3::jsonb, updated_at = now() where id = $1 and company_id = $2`,
    [ads!.id, ctx.company.id, JSON.stringify({ page_id: page!.external_id, page_name: page!.name, instagram_id: ig?.external_id ?? null })],
  );
  go("/app/studio/accounts", { saved: "1" });
}

// ---------------------------------------------------------------------------
// YouTube: wait for a channel created in another window, then connect it
// ---------------------------------------------------------------------------

export async function checkYouTubeWaitAction(waitId: string): Promise<YouTubeWaitResult | { status: "error"; error: string }> {
  const ctx = await getManageContext("studio");
  if (!UUID.test(waitId)) return { status: "expired" };
  const cfg = loadConfig();
  if (!cfg.tokenEncryptionKey || !cfg.google.clientId || !cfg.google.clientSecret) return { status: "error", error: "YouTube is not set up on this server." };
  try {
    return await checkYouTubeWait(getPool(), cfg.tokenEncryptionKey, { clientId: cfg.google.clientId, clientSecret: cfg.google.clientSecret }, { companyId: ctx.company.id, userId: ctx.userId }, waitId);
  } catch (e) {
    // Only the platform's own words reach the page; anything else is a plain "try again".
    return { status: "error", error: e instanceof StudioError ? redact(e.message).slice(0, 200) : "YouTube did not answer this time; still trying." };
  }
}
