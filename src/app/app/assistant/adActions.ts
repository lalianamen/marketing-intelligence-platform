"use server";

import { revalidatePath } from "next/cache";
import { getManageContext } from "@/server/appContext";
import { redact } from "@/server/crypto";
import { getPool } from "@/server/db";
import { listStudioAccounts } from "@/server/studio/accounts";
import { loadKit, orderKit, type OrderResult, type SavedKit } from "@/server/studio/audienceKit";
import { kickStudio, listCampaigns, listMedia } from "@/server/studio/data";
import { signedDownloadUrls } from "@/server/studio/storage";
import { switchAd } from "@/server/studio/switchAd";
import { localDate } from "@/lib/dates";
import { KIT_CHANNELS, type Kit, type KitChannel, type KitForm } from "@/lib/studio/audience";
import { readOrder } from "@/lib/studio/audienceOrder";

// The card with prepared ads in the Assistant's chat. Only the person's presses come here: the AI
// has no tool for creating ads or switching them on. Every value is read again.

type Failed = { ok: false; error: string };
const no = (error: string): Failed => ({ ok: false, error });
const AGAIN = "Something went wrong. Please try again.";

export interface CardAccount {
  id: string;
  channel: KitChannel;
  name: string;
  externalId: string;
  currency: string | null;
}
export interface CardAd {
  id: string;
  channel: KitChannel;
  status: string;
  error: string | null;
  budget: number;
  currency: string | null;
}
export interface DraftCard {
  form: KitForm;
  kit: Kit;
  today: string;
  accounts: CardAccount[];
  files: { id: string; name: string; kind: "image" | "video"; url: string | null }[];
  /** Ads already made from this draft. */
  ads: CardAd[];
}

function failed(err: unknown): Failed {
  console.error(JSON.stringify({ level: "error", msg: "assistant.ads_failed", error: redact(String((err as Error)?.message ?? err)) }));
  return no(AGAIN);
}

/** The company of the chat and its draft. The company can be switched, and the draft replaced, in another tab. */
async function open(companyId: string, draft: string) {
  const ctx = await getManageContext("studio");
  if (ctx.company.id !== companyId) return no("Another company is open now. Go back to the company of this chat.");
  const saved = await loadKit(getPool(), ctx.company.id);
  if (!saved || saved.updated_at.toISOString() !== draft) return no("These ads were replaced by newer ones.");
  return { ok: true as const, ctx, saved };
}

async function madeFrom(companyId: string, saved: SavedKit): Promise<CardAd[]> {
  return (await listCampaigns(getPool(), companyId))
    .filter((c) => saved.campaigns.includes(c.id) && new Date(c.created_at) > saved.updated_at)
    .map((c) => ({ id: c.id, channel: c.platform as KitChannel, status: c.status, error: c.error, budget: Number(c.daily_budget), currency: c.currency }));
}

export async function draftCardAction(companyId: string, draft: string): Promise<{ ok: true; card: DraftCard } | Failed> {
  const o = await open(companyId, draft);
  if (!o.ok) return o;
  const db = getPool();
  try {
    const [all, media, ads] = await Promise.all([listStudioAccounts(db, companyId), listMedia(db, companyId), madeFrom(companyId, o.saved)]);
    const files = media.slice(0, 12);
    const urls = files.length ? await signedDownloadUrls(files.map((m) => m.storage_path)).catch(() => new Map<string, string>()) : new Map<string, string>();
    return {
      ok: true,
      card: {
        form: o.saved.form, kit: o.saved.kit, today: localDate(new Date(), o.ctx.company.timezone), ads,
        accounts: all
          .filter((a) => a.status === "connected" && (KIT_CHANNELS as readonly string[]).includes(a.platform))
          .map((a) => ({ id: a.id, channel: a.platform as KitChannel, name: a.name, externalId: a.external_id, currency: typeof a.details.currency === "string" ? a.details.currency : null })),
        files: files.map((m) => ({ id: m.id, name: m.file_name, kind: m.kind, url: urls.get(m.storage_path) ?? null })),
      },
    };
  } catch (err) {
    return failed(err);
  }
}

/** How the ads made from the card are doing: asked while they are being built. */
export async function cardAdsAction(companyId: string, draft: string): Promise<{ ok: true; ads: CardAd[] } | Failed> {
  const o = await open(companyId, draft);
  return o.ok ? { ok: true, ads: await madeFrom(companyId, o.saved) } : o;
}

export interface CardOrder {
  channels: { channel: string; account: string; budget: string }[];
  phone: string;
  end: string;
  mediaId: string;
}

/** Makes the ticked ads, switched off, with the prepared words and texts. */
export async function createCardAdsAction(companyId: string, draft: string, x: CardOrder): Promise<{ ok: true; results: OrderResult[]; ads: CardAd[] } | Failed> {
  const o = await open(companyId, draft);
  if (!o.ok) return o;
  const { ctx, saved } = o;
  try {
    // A second press, or the same chat in two windows, does not make the same ad twice.
    const before = await madeFrom(companyId, saved);
    const order = readOrder({ channels: x?.channels, phone: x?.phone, end: x?.end, search: saved.kit.search, feed: { ...saved.kit.feed, mediaId: x?.mediaId } });
    order.channels = order.channels.filter((c) => !before.some((a) => a.channel === c.channel && a.status !== "failed"));
    if (order.channels.length === 0) return before.length ? { ok: true, results: [], ads: before } : no("Tick at least one channel.");
    const results = await orderKit(getPool(), { userId: ctx.userId, company: ctx.company }, localDate(new Date(), ctx.company.timezone), order);
    if (results.some((r) => r.ok)) {
      kickStudio();
      revalidatePath("/app/audience");
    }
    // Read again: the new ads are added to the saved draft.
    return { ok: true, results, ads: await madeFrom(companyId, (await loadKit(getPool(), companyId)) ?? saved) };
  } catch (err) {
    return failed(err);
  }
}

/** The person confirmed the amount: from here the ad account spends money. */
export async function switchOnCardAdsAction(companyId: string, draft: string, ids: string[]): Promise<{ ok: true; ads: CardAd[]; errors: string[] } | Failed> {
  const o = await open(companyId, draft);
  if (!o.ok) return o;
  const errors: string[] = [];
  try {
    const mine = (await madeFrom(companyId, o.saved)).filter((a) => a.status === "paused" && Array.isArray(ids) && ids.includes(a.id));
    for (const a of mine) {
      const r = await switchAd(getPool(), o.ctx, a.id, true);
      if (!r.ok) errors.push(r.error);
    }
    return { ok: true, ads: await madeFrom(companyId, o.saved), errors };
  } catch (err) {
    return failed(err);
  }
}
