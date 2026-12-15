"use server";

import { redirect } from "next/navigation";
import { getManageContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { redact } from "@/server/crypto";
import { zonedTimeToUtc } from "@/lib/dates";
import { tk } from "@/lib/i18n";
import { loadConfigWithKeys } from "@/server/platformKeys";
import { usableAccount } from "@/server/studio/accounts";
import { downloadBytes } from "@/server/studio/storage";
import { StudioError } from "@/server/studio/http";
import {
  addToPlaylist,
  createPlaylist,
  hideComment,
  removeWatermark,
  replyToComment,
  setChannelBanner,
  setThumbnail,
  setWatermark,
  updateChannelLook,
  updateVideo,
} from "@/server/studio/youtubeManage";

// YouTube channel management. Only people who manage the company change anything; the channel
// and every library picture are checked against the selected company first.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VIDEO = /^[A-Za-z0-9_-]{6,20}$/;
const PRIVACY = ["public", "unlisted", "private"] as const;
type Privacy = (typeof PRIVACY)[number];

function back(account: string, view: string, q: Record<string, string>): never {
  redirect(`/app/connections/channels/youtube/manage?${new URLSearchParams({ ch: account, view, ...q })}`);
}

async function channelFrom(form: FormData) {
  const ctx = await getManageContext("connections");
  const accountId = String(form.get("account") ?? "");
  const view = String(form.get("view") ?? "look");
  if (!UUID.test(accountId)) redirect("/app/connections/channels/youtube/manage");
  const cfg = await loadConfigWithKeys();
  return { ctx, accountId, view, cfg };
}

/** Runs one change on the channel and returns to the page with a plain answer. */
async function run(form: FormData, ok: string, work: (a: { token: string; channelId: string; companyId: string; tz: string }) => Promise<void>): Promise<never> {
  const { ctx, accountId, view, cfg } = await channelFrom(form);
  let error = "";
  try {
    const acc = await usableAccount(getPool(), cfg, ctx.company.id, accountId);
    if (acc.platform !== "youtube") throw new StudioError("invalid", "choose a YouTube channel");
    await work({ token: acc.token, channelId: acc.external_id, companyId: ctx.company.id, tz: ctx.company.timezone });
  } catch (e) {
    error = e instanceof StudioError ? e.message : "YouTube did not answer. Please try again.";
    if (!(e instanceof StudioError)) console.error(JSON.stringify({ level: "warn", msg: "studio.youtube_manage_failed", error: redact(String((e as Error).message ?? "")) }));
  }
  back(accountId, view, error ? { error: error.replace(/^youtube: /, "") } : { ok });
}

async function libraryImage(companyId: string, mediaId: string): Promise<{ bytes: Buffer; mime: string; width: number | null; height: number | null }> {
  if (!UUID.test(mediaId)) throw new StudioError("invalid", "choose a picture from the library");
  const r = await getPool().query<{ storage_path: string; mime: string; kind: string; width: number | null; height: number | null }>(
    "select storage_path, mime, kind, width, height from public.studio_media where id = $1 and company_id = $2 and status = 'ready'",
    [mediaId, companyId],
  );
  const m = r.rows[0];
  if (!m || m.kind !== "image") throw new StudioError("invalid", "choose a picture from the library");
  return { bytes: await downloadBytes(m.storage_path), mime: m.mime, width: m.width, height: m.height };
}

const text = (form: FormData, name: string) => String(form.get(name) ?? "");

export async function saveChannelLookAction(form: FormData): Promise<void> {
  await run(form, tk("Channel details saved on YouTube."), ({ token, channelId }) =>
    updateChannelLook(fetch, token, channelId, {
      description: text(form, "description"),
      keywords: text(form, "keywords"),
      country: text(form, "country").trim().toUpperCase(),
      trailer: text(form, "trailer"),
    }),
  );
}

export async function setBannerAction(form: FormData): Promise<void> {
  await run(form, tk("The banner is on your channel. YouTube may take a few minutes to show it."), async ({ token, channelId, companyId }) =>
    setChannelBanner(fetch, token, channelId, await libraryImage(companyId, text(form, "media"))),
  );
}

export async function setWatermarkAction(form: FormData): Promise<void> {
  await run(form, tk("The watermark is on your videos."), async ({ token, channelId, companyId }) => setWatermark(fetch, token, channelId, await libraryImage(companyId, text(form, "media"))));
}

export async function removeWatermarkAction(form: FormData): Promise<void> {
  await run(form, tk("The watermark was removed."), ({ token, channelId }) => removeWatermark(fetch, token, channelId));
}

export async function updateVideoAction(form: FormData): Promise<void> {
  await run(form, tk("The video was updated on YouTube."), async ({ token, tz }) => {
    const id = text(form, "video");
    if (!VIDEO.test(id)) throw new StudioError("invalid", "choose a video");
    const privacy = (PRIVACY as readonly string[]).includes(text(form, "privacy")) ? (text(form, "privacy") as Privacy) : "private";
    let publishAt: string | null = null;
    const at = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(text(form, "publish_at"));
    if (at) {
      try {
        publishAt = zonedTimeToUtc(at[1]!, at[2]!, tz).toISOString();
      } catch {
        throw new StudioError("invalid", "the release time is not valid");
      }
    }
    await updateVideo(fetch, token, id, {
      title: text(form, "title"),
      description: text(form, "description"),
      tags: text(form, "tags").split(",").map((t) => t.trim()).filter(Boolean).slice(0, 30),
      privacy,
      publishAt,
    });
  });
}

export async function setThumbnailAction(form: FormData): Promise<void> {
  await run(form, tk("The thumbnail is set. YouTube may take a few minutes to show it."), async ({ token, companyId }) => {
    const id = text(form, "video");
    if (!VIDEO.test(id)) throw new StudioError("invalid", "choose a video");
    const img = await libraryImage(companyId, text(form, "media"));
    await setThumbnail(fetch, token, id, img);
  });
}

export async function createPlaylistAction(form: FormData): Promise<void> {
  await run(form, tk("The playlist was created."), async ({ token }) => {
    const privacy = (PRIVACY as readonly string[]).includes(text(form, "privacy")) ? (text(form, "privacy") as Privacy) : "public";
    await createPlaylist(fetch, token, text(form, "title"), privacy);
  });
}

export async function addToPlaylistAction(form: FormData): Promise<void> {
  await run(form, tk("The video was added to the playlist."), async ({ token }) => {
    const video = text(form, "video"), playlist = text(form, "playlist");
    if (!VIDEO.test(video) || !/^[A-Za-z0-9_-]{10,64}$/.test(playlist)) throw new StudioError("invalid", "choose a video and a playlist");
    await addToPlaylist(fetch, token, playlist, video);
  });
}

export async function replyCommentAction(form: FormData): Promise<void> {
  await run(form, tk("Your reply is posted."), async ({ token }) => {
    const parent = text(form, "comment");
    if (!/^[A-Za-z0-9_.-]{6,100}$/.test(parent)) throw new StudioError("invalid", "choose a comment");
    await replyToComment(fetch, token, parent, text(form, "text"));
  });
}

export async function hideCommentAction(form: FormData): Promise<void> {
  await run(form, tk("The comment is hidden (held for review in YouTube Studio)."), async ({ token }) => {
    const id = text(form, "comment");
    if (!/^[A-Za-z0-9_.-]{6,100}$/.test(id)) throw new StudioError("invalid", "choose a comment");
    await hideComment(fetch, token, id);
  });
}
