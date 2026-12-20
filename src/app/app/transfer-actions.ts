"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getUser } from "@/server/supabase/server";
import { COMPANY_COOKIE } from "@/server/appContext";
import { loadConfig } from "@/server/config";
import { sendEmail } from "@/server/email/resend";
import { transferEmail } from "@/server/team/transferEmail";
import { normalizeEmail } from "@/server/team/team";
import { tk } from "@/lib/i18n";

// Handing a company over to its business owner. Every check (who may offer, whose email, busy
// company, company limit) is in the database functions; these actions only call them.

const UUID = /^[0-9a-f-]{36}$/i;

async function requireUser() {
  const { supabase, user } = await getUser();
  if (!user) redirect("/login");
  return { supabase, user };
}

function transferError(message: string | undefined): string {
  if (/transfer to yourself/i.test(message ?? "")) return tk("That is your own email. Enter the email of the business owner.");
  if (/transfer within workspace/i.test(message ?? "")) return tk("This person already manages your whole workspace. Hand the company to someone outside it.");
  if (/invalid email/i.test(message ?? "")) return tk("Please enter a valid email address.");
  if (/company limit/i.test(message ?? "")) return tk("Your workspace has reached its company limit.");
  if (/company busy/i.test(message ?? "")) return tk("The company is busy (data is loading right now). Try again in a minute.");
  if (/rate limit/i.test(message ?? "")) return tk("You are doing that too often. Please wait a little and try again.");
  if (/not found/i.test(message ?? "")) return tk("This handover is no longer open. Ask the sender to send it again.");
  return tk("Something went wrong. Please try again.");
}

const settingsBack = (q: string): never => redirect(`/app/settings?${q}#transfer`);

export async function offerTransferAction(form: FormData): Promise<void> {
  const { supabase, user } = await requireUser();
  const companyId = String(form.get("company_id") ?? "");
  const email = normalizeEmail(String(form.get("email") ?? ""));
  if (!UUID.test(companyId)) settingsBack("error=" + encodeURIComponent("Not found, or you do not have access."));
  if (!email) settingsBack("transfer_error=" + encodeURIComponent("Please enter a valid email address."));
  const keep = form.get("keep_access") === "on";
  const r = await supabase.rpc("offer_company_transfer", { p_company_id: companyId, p_email: email, p_keep_access: keep });
  if (r.error) settingsBack("transfer_error=" + encodeURIComponent(transferError(r.error.message)));

  // A letter with the link; the offer also waits on the Companies page after sign-in, so a letter
  // that could not be sent changes nothing.
  const cfg = loadConfig();
  const company = (await supabase.from("companies").select("name").eq("id", companyId).maybeSingle()).data?.name ?? "";
  const sent = await sendEmail(cfg.email, { to: [email!], ...transferEmail(cfg.appUrl, company, user.email ?? "") });
  revalidatePath("/app/settings");
  settingsBack(sent.sent ? "transfer_sent=1" : "transfer_sent=nomail");
}

export async function cancelTransferAction(form: FormData): Promise<void> {
  const { supabase } = await requireUser();
  const id = String(form.get("transfer_id") ?? "");
  if (UUID.test(id)) await supabase.rpc("cancel_company_transfer", { p_transfer_id: id });
  revalidatePath("/app/settings");
  settingsBack("transfer_cancelled=1");
}

export async function acceptTransferAction(form: FormData): Promise<void> {
  const { supabase } = await requireUser();
  const id = String(form.get("transfer_id") ?? "");
  if (!UUID.test(id)) redirect("/app/companies");
  const r = await supabase.rpc("accept_company_transfer", { p_transfer_id: id });
  if (r.error) redirect("/app/companies?error=" + encodeURIComponent(transferError(r.error.message)));
  const store = await cookies();
  store.set(COMPANY_COOKIE, String(r.data), { httpOnly: true, sameSite: "lax", path: "/", secure: process.env.NODE_ENV === "production" });
  revalidatePath("/app", "layout");
  redirect("/app/connections?transferred=1");
}

export async function declineTransferAction(form: FormData): Promise<void> {
  const { supabase } = await requireUser();
  const id = String(form.get("transfer_id") ?? "");
  if (UUID.test(id)) await supabase.rpc("decline_company_transfer", { p_transfer_id: id });
  revalidatePath("/app/companies");
  redirect("/app/companies");
}

export async function dismissTransferHintsAction(form: FormData): Promise<void> {
  const { supabase } = await requireUser();
  const companyId = String(form.get("company_id") ?? "");
  if (UUID.test(companyId)) await supabase.rpc("dismiss_company_transfer_hints", { p_company_id: companyId });
  revalidatePath("/app/connections");
  redirect("/app/connections");
}
