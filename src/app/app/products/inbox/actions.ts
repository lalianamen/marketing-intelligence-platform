"use server";

import { redirect } from "next/navigation";
import { getManageContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { loadConfigWithKeys } from "@/server/platformKeys";
import { InboxError, refreshCompanyInbox, sendReply } from "@/server/inbox";
import { askAi, listingAiProviders } from "@/server/listingAi";
import { cleanReply, replyLimit, replyPrompt, type InboxKind } from "@/lib/inbox";
import { LISTING_LANGUAGES } from "@/lib/listingAi";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function back(form: FormData, q: Record<string, string>, anchor = ""): never {
  const keep = String(form.get("return") ?? "");
  const params = new URLSearchParams(keep.startsWith("?") ? keep.slice(1) : "");
  params.delete("ok");
  params.delete("error");
  for (const [k, v] of Object.entries(q)) params.set(k, v);
  redirect(`/app/products/inbox?${params}${anchor}`);
}

export async function refreshInboxAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("studio");
  const db = getPool();
  const rl = await db.query<{ ok: boolean }>("select private.rate_limit_hit($1, 10, 3600) as ok", [`inbox-refresh:${ctx.company.id}`]);
  if (!rl.rows[0]?.ok) back(form, { error: "Checked many times this hour. It also checks by itself every 3 hours." });
  await refreshCompanyInbox(db, await loadConfigWithKeys(db), ctx.company.id);
  back(form, { ok: "Checked." });
}

export async function replyAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("studio");
  const id = String(form.get("id") ?? "");
  const text = String(form.get("text") ?? "").trim();
  if (!UUID.test(id)) back(form, {});
  if (text.length < 2) back(form, { error: "Write the reply first." }, `#m-${id}`);
  const db = getPool();
  try {
    await sendReply(db, await loadConfigWithKeys(db), ctx.company.id, id, text);
  } catch (e) {
    back(form, { error: e instanceof InboxError ? e.message : "The reply was not sent. Please try again." }, `#m-${id}`);
  }
  back(form, { ok: "Reply sent." }, `#m-${id}`);
}

/** Marks an item answered (for replies made on the marketplace's own site). */
export async function markDoneAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("studio");
  const id = String(form.get("id") ?? "");
  const done = form.get("done") !== "0";
  if (UUID.test(id)) await getPool().query(`update public.buyer_inbox set needs_reply = $3 where id = $1 and company_id = $2`, [id, ctx.company.id, !done]);
  back(form, {}, `#m-${id}`);
}

export async function draftReplyAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("studio");
  const id = String(form.get("id") ?? "");
  if (!UUID.test(id)) back(form, {});
  const db = getPool();
  const cfg = await loadConfigWithKeys(db);
  if (!cfg.tokenEncryptionKey) back(form, { error: "The server cannot read stored keys." }, `#m-${id}`);
  const providers = await listingAiProviders(db, ctx.userId);
  if (!providers[0]) back(form, { error: "Connect your AI key in the Assistant first (Assistant → Connect)." }, `#m-${id}`);
  const rl = await db.query<{ ok: boolean }>("select private.rate_limit_hit($1, 60, 3600) as ok", [`listing-ai:${ctx.userId}`]);
  if (!rl.rows[0]?.ok) back(form, { error: "Too many AI requests in an hour. Please wait a little." }, `#m-${id}`);
  const x = (await db.query<{ channel: string; kind: InboxKind; body: string; rating: string | null; product_title: string | null; author: string | null }>(
    `select channel, kind, body, rating, product_title, author from public.buyer_inbox where id = $1 and company_id = $2`,
    [id, ctx.company.id],
  )).rows[0];
  if (!x) back(form, {});
  const lang = LISTING_LANGUAGES.find((l) => l.id === form.get("lang"))?.label ?? "English";
  const r = await askAi(db, cfg.tokenEncryptionKey!, ctx.userId, providers[0]!.id, replyPrompt({ ...x!, rating: x!.rating == null ? null : Number(x!.rating), productTitle: x!.product_title }, ctx.company.name, lang));
  if (!r.ok) back(form, { error: r.message }, `#m-${id}`);
  const draft = cleanReply((r as { ok: true; text: string }).text, replyLimit(x!.channel, x!.kind) ?? 2000);
  await db.query(`update public.buyer_inbox set draft = $3 where id = $1 and company_id = $2`, [id, ctx.company.id, draft]);
  back(form, { ok: "Draft written. Check it and send." }, `#m-${id}`);
}
