"use server";

import { randomUUID } from "node:crypto";
import { redirect } from "next/navigation";
import { getManageContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { getLocale } from "@/server/i18n";
import { eraseLead, leadSettings, saveLeads, saveLeadSettings, updateLead } from "@/server/leads";
import { runLeadWork } from "@/server/leadSources";
import { loadConfigWithKeys } from "@/server/platformKeys";
import { isEmail, isLeadStatus, phoneKey } from "@/lib/leads";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function back(form: FormData, q: Record<string, string>, anchor = ""): never {
  const show = String(form.get("show") ?? "");
  redirect(`/app/leads?${new URLSearchParams({ ...(show ? { show } : {}), ...q })}${anchor}`);
}

export async function saveLeadAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("leads");
  const id = String(form.get("id") ?? "");
  const status = form.get("status");
  if (!UUID.test(id) || !isLeadStatus(status)) back(form, {});
  const typed = String(form.get("amount") ?? "").replace(/[$\s,]/g, "");
  const amount = typed ? Number(typed) : null;
  if (amount !== null && !(amount >= 0 && amount <= 10_000_000)) back(form, { error: "The amount does not look right." }, `#l-${id}`);
  const ok = await updateLead(getPool(), ctx.company.id, id, { status: status as never, amount: amount === null ? null : Math.round(amount * 100) / 100, note: String(form.get("note") ?? "") });
  back(form, ok ? { ok: "Saved." } : { error: "This request is no longer in the list." });
}

export async function eraseLeadAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("leads");
  const id = String(form.get("id") ?? "");
  if (UUID.test(id)) await eraseLead(getPool(), ctx.company.id, { id });
  back(form, { ok: "Erased." });
}

export async function addLeadAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("leads");
  const s = (k: string) => String(form.get(k) ?? "").trim();
  if (!phoneKey(s("phone")) && !isEmail(s("email"))) back(form, { error: "Write a phone number or an e-mail, so you can answer this person." }, "#add");
  const db = getPool();
  await saveLeads(db, { companyId: ctx.company.id, workspaceId: ctx.company.workspace_id }, [{
    source: "manual", externalId: randomUUID(), kind: s("kind") === "call" ? "call" : s("kind") === "message" ? "message" : "form", channel: s("channel") || null,
    name: s("name"), phone: s("phone"), email: isEmail(s("email")) ? s("email") : null, message: s("message"), receivedAt: new Date().toISOString(),
  }]);
  // The person who typed it in knows about it already.
  await db.query(`update public.leads set alerted_at = now() where company_id = $1 and source = 'manual' and alerted_at is null`, [ctx.company.id]);
  back(form, { ok: "Added." });
}

export async function checkLeadsAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("leads");
  const db = getPool();
  const rl = await db.query<{ ok: boolean }>("select private.rate_limit_hit($1, 10, 3600) as ok", [`leads-check:${ctx.company.id}`]);
  if (!rl.rows[0]?.ok) back(form, { error: "Checked many times this hour. New requests also come by themselves." });
  await runLeadWork(db, await loadConfigWithKeys(db), { deadline: Date.now() + 45_000, companyId: ctx.company.id });
  back(form, { ok: "Checked." });
}

export async function leadSettingsAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("leads");
  const db = getPool();
  const lang = await getLocale();
  await leadSettings(db, { companyId: ctx.company.id, workspaceId: ctx.company.workspace_id }, lang);
  const flag = (k: string) => (form.has(k) ? form.get(k) === "1" : undefined);
  await saveLeadSettings(db, ctx.company.id, { formOn: flag("form_on"), alerts: flag("alerts") }, lang);
  back(form, { ok: "Saved." }, "#sources");
}
