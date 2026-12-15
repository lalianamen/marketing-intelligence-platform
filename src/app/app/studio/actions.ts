"use server";

import { randomUUID } from "node:crypto";
import { redirect } from "next/navigation";
import { getManageContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { loadConfig, studioStorageConfigured } from "@/server/config";
import { redact } from "@/server/crypto";
import { parseTargeting } from "@/lib/studio/targeting";
import { optionsFromForm, optName, variantIndexes, vName, type AdDefaults } from "@/lib/studio/placeForm";
import { checkCampaign, checkPost, insertCampaign, insertPost, PlaceError, uuids, type CampaignPlan, type PlaceContext, type PostPlan } from "@/server/studio/place";
import { objectInfo, removeObjects, signedUploadUrl } from "@/server/studio/storage";
import { listStudioAccounts, markAccountExpired, saveAccountDefaults, usableAccount } from "@/server/studio/accounts";
import { AD_PLATFORMS, PLATFORMS } from "@/lib/studio/platforms";
import { cleanOptions } from "@/lib/studio/postOptions";
import { kickStudio } from "@/server/studio/data";
import { switchCampaign } from "@/server/studio/platformCalls";
import { StudioError } from "@/server/studio/http";
import { checkYouTubeWait, type YouTubeWaitResult } from "@/server/studio/youtubeWait";

// Ad Studio actions. Only people who manage the company (owner / editor) change anything here.
// Every id from the form is checked against the selected company before use.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const go = (path: string, q: Record<string, string>) => redirect(`${path}?${new URLSearchParams(q)}`);
const channelsBack = (q: Record<string, string>) => redirect(`/app/studio/channels?${new URLSearchParams(q)}`);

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
// Place one file: post and/or ads, from the Media library
// ---------------------------------------------------------------------------

/** Where to come back after an action: the library or one file's Place page. */
function backTo(form: FormData): string {
  const b = String(form.get("back") ?? "");
  return /^\/app\/studio\/place\?media=[0-9a-f-]{36}$/i.test(b) ? b : "/app/studio";
}
const goBack = (back: string, q: Record<string, string>) => redirect(`${back}${back.includes("?") ? "&" : "?"}${new URLSearchParams(q)}`);

export async function placeMediaAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("studio");
  const db = getPool();
  const mediaId = String(form.get("media") ?? "");
  if (!UUID.test(mediaId)) go("/app/studio", { error: "Choose a file in the library." });
  const back = `/app/studio/place?media=${mediaId}`;
  const s = (k: string) => String(form.get(k) ?? "");
  const pc: PlaceContext = { company: ctx.company, userId: ctx.userId };
  const postAccounts = uuids(form.getAll("account"));
  const adAccounts = uuids(form.getAll("ad_account"));
  if (postAccounts.length === 0 && adAccounts.length === 0) goBack(back, { error: "Tick at least one place: a page to publish on or an ad account." });
  const caption = s("caption");
  const keys = [...new Set([...form.keys()])];
  let post: PostPlan | null = null;
  const campaigns: CampaignPlan[] = [];
  const adDefaults: { accountId: string; value: AdDefaults }[] = [];
  try {
    const all = await listStudioAccounts(db, ctx.company.id);
    if (postAccounts.length) {
      post = await checkPost(db, pc, {
        mediaIds: [mediaId], accountIds: postAccounts, caption, title: s("title"), when: s("when") === "at" ? s("at") : "now",
        options: Object.fromEntries(postAccounts.map((id) => [id, optionsFromForm(form, keys, id)])),
        saveDefaults: postAccounts.filter((id) => s(optName(id, "save_default")) === "on"),
      }, all);
    }
    for (const accountId of adAccounts) {
      const variants = variantIndexes(keys, accountId);
      if (variants.length === 0) throw new PlaceError("Set the budget for each ticked ad account.");
      const account = all.find((a) => a.id === accountId);
      for (const [n, i] of variants.entries()) {
        const v = (field: string) => s(vName(accountId, i, field));
        const vAll = (field: string) => form.getAll(vName(accountId, i, field)).map(String);
        const label = `${account ? PLATFORMS[account.platform].label : ""}${variants.length > 1 ? ` #${n + 1}` : ""}`;
        const targeting = parseTargeting({
          area: v("area"), places: v("places"), radius: v("radius"), ageMin: v("age_min"), ageMax: v("age_max"), gender: v("gender"),
          languages: vAll("language"), devices: v("devices"), placementMode: v("placement_mode"), placements: vAll("placement"),
          scheduleMode: v("schedule_mode"), days: vAll("day"), fromHour: v("from_hour"), toHour: v("to_hour"),
        });
        if (!targeting.ok) throw new PlaceError(`${label}: ${targeting.error}`);
        const budgetType = v("budget_type") === "total" ? "total" : "daily";
        const baseName = s("name").trim();
        campaigns.push(
          await checkCampaign(db, pc, {
            accountId, mediaId, goal: v("goal"), logoId: s("logo"),
            name: baseName && variants.length > 1 ? `${baseName} · ${n + 1}` : baseName,
            headline: s("headline"),
            // The ad text defaults to the post text, so one text is enough.
            text: s("ad_text").trim() || caption, link: s("link"), phone: s("phone"), budget: v("budget"),
            budgetType, targeting: targeting.value, start: v("start"), end: v("end"),
          }, all),
        );
        if (v("save_default") === "on") {
          adDefaults.push({ accountId, value: { goal: v("goal") as AdDefaults["goal"], budget: v("budget"), budgetType, targeting: targeting.value } });
        }
      }
    }
    if (post) await insertPost(db, pc, post);
    for (const c of campaigns) await insertCampaign(db, pc, c);
    for (const d of adDefaults) await saveAccountDefaults(db, ctx.company.id, d.accountId, "ad", d.value as unknown as Record<string, unknown>);
  } catch (err) {
    if (err instanceof PlaceError) goBack(back, { error: err.message });
    throw err;
  }
  kickStudio();
  const q: Record<string, string> = {};
  if (post) q.posted = post.at.getTime() <= Date.now() + 60_000 ? "now" : "later";
  if (campaigns.length) q.ads = String(campaigns.length);
  goBack(back, q);
}

export async function cancelPostAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("studio");
  const id = String(form.get("post") ?? "");
  if (UUID.test(id)) {
    const db = getPool();
    const r = await db.query(`update public.studio_posts set status = 'cancelled' where id = $1 and company_id = $2 and status = 'scheduled' and scheduled_at > now()`, [id, ctx.company.id]);
    if (r.rowCount) await db.query(`update public.studio_post_targets set status = 'cancelled' where post_id = $1 and status = 'pending'`, [id]);
  }
  goBack(backTo(form), {});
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
  goBack(backTo(form), {});
}

export async function switchCampaignAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("studio");
  const db = getPool();
  const back = backTo(form);
  const id = String(form.get("campaign") ?? "");
  const on = String(form.get("on") ?? "") === "1";
  const c = (await db.query<{ id: string; account_id: string; state: Record<string, unknown>; status: string }>(
    `select id, account_id, state, status from public.studio_campaigns where id = $1 and company_id = $2`,
    [UUID.test(id) ? id : null, ctx.company.id],
  )).rows[0];
  if (!c || !["paused", "active"].includes(c.status)) goBack(back, { error: "This campaign cannot be switched right now." });
  const cfg = loadConfig();
  try {
    const account = await usableAccount(db, cfg, ctx.company.id, c!.account_id);
    await switchCampaign(cfg, { account, state: c!.state, on });
  } catch (err) {
    const msg = err instanceof StudioError ? err.message : "The platform did not answer. Please try again.";
    if (err instanceof StudioError && err.kind === "auth") await markAccountExpired(db, c!.account_id, msg);
    if (!(err instanceof StudioError)) console.error(JSON.stringify({ level: "error", msg: "studio.switch_failed", error: redact(String((err as Error).message)) }));
    goBack(back, { error: msg });
  }
  await db.query(`update public.studio_campaigns set status = $3, error = null, updated_at = now() where id = $1 and company_id = $2`, [c!.id, ctx.company.id, on ? "active" : "paused"]);
  await db.query(
    `insert into public.audit_logs (workspace_id, company_id, actor_user_id, action, target_type, target_id, metadata)
     values ($1, $2, $3, $4, 'studio_campaign', $5, '{}')`,
    [ctx.company.workspace_id, ctx.company.id, ctx.userId, on ? "studio.campaign_on" : "studio.campaign_off", c!.id],
  );
  goBack(back, { switched: on ? "on" : "off" });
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
  goBack(backTo(form), {});
}

export async function deleteCampaignAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("studio");
  const id = String(form.get("campaign") ?? "");
  // Only campaigns that are not running are removed from the list (nothing is deleted on the platform).
  if (UUID.test(id)) await getPool().query(`delete from public.studio_campaigns where id = $1 and company_id = $2 and status in ('failed', 'ended', 'paused')`, [id, ctx.company.id]);
  goBack(backTo(form), {});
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
    if (running.rowCount) channelsBack({ channel_error: "Switch off this account's running campaigns first." });
    await db.query(`delete from public.studio_accounts where id = $1 and company_id = $2`, [id, ctx.company.id]);
  }
  channelsBack({ channel_removed: "1" });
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
  if (!ads || !page) channelsBack({ channel_error: "Choose a Facebook Page." });
  const ig = all.find((a) => a.platform === "instagram" && a.details.page_id === page!.external_id);
  await db.query(
    `update public.studio_accounts set details = details || $3::jsonb, updated_at = now() where id = $1 and company_id = $2`,
    [ads!.id, ctx.company.id, JSON.stringify({ page_id: page!.external_id, page_name: page!.name, instagram_id: ig?.external_id ?? null })],
  );
  channelsBack({ channel_saved: "1" });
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

/** Media library → Connectors → Default settings: saves what Place fills in for one account. */
export async function saveDefaultsAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("studio");
  const db = getPool();
  const accountId = String(form.get("account") ?? "");
  const account = (await listStudioAccounts(db, ctx.company.id)).find((a) => a.id === accountId);
  if (!account) channelsBack({ channel_error: "Not found, or you do not have access." });
  const a = account!;
  const keys = [...new Set([...form.keys()])];
  if ((AD_PLATFORMS as readonly string[]).includes(a.platform)) {
    const v = (field: string) => String(form.get(vName(a.id, 0, field)) ?? "");
    const vAll = (field: string) => form.getAll(vName(a.id, 0, field)).map(String);
    const targeting = parseTargeting({
      area: v("area"), places: v("places"), radius: v("radius"), ageMin: v("age_min"), ageMax: v("age_max"), gender: v("gender"),
      languages: vAll("language"), devices: v("devices"), placementMode: v("placement_mode"), placements: vAll("placement"),
      scheduleMode: v("schedule_mode"), days: vAll("day"), fromHour: v("from_hour"), toHour: v("to_hour"),
    });
    if (!targeting.ok) redirect(`/app/studio/channels/defaults?account=${a.id}&error=${encodeURIComponent(targeting.error)}`);
    const budget = v("budget").replace(",", ".");
    const value: AdDefaults = {
      goal: (v("goal") || "traffic") as AdDefaults["goal"],
      budget: Number(budget) > 0 && Number(budget) <= 100000 ? budget : "",
      budgetType: v("budget_type") === "total" ? "total" : "daily",
      targeting: (targeting as { ok: true; value: AdDefaults["targeting"] }).value,
    };
    await saveAccountDefaults(db, ctx.company.id, a.id, "ad", value as unknown as Record<string, unknown>);
  } else {
    const o: Record<string, unknown> = { ...cleanOptions(a.platform, optionsFromForm(form, keys, a.id)) };
    delete o.caption;
    delete o.title;
    await saveAccountDefaults(db, ctx.company.id, a.id, "post", o);
  }
  channelsBack({ channel_saved: "1" });
}
