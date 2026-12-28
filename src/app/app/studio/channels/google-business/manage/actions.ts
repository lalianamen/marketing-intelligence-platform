"use server";

import { redirect } from "next/navigation";
import { getManageContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { redact } from "@/server/crypto";
import { loadConfigWithKeys } from "@/server/platformKeys";
import { usableAccount } from "@/server/studio/accounts";
import { replyToReview, updateBusinessProfile, type ProfileChange } from "@/server/studio/googleBusiness";
import { StudioError } from "@/server/studio/http";
import { DAYS, MAX_DESCRIPTION, periodsFrom } from "@/lib/studio/profileCheck";

// Google Business Profile management. Only people who manage the company change anything, and only
// what they changed in the form is sent to Google.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function run(form: FormData, ok: string, work: (account: { external_id: string; token: string }) => Promise<void>): Promise<never> {
  const ctx = await getManageContext("studio");
  const id = String(form.get("account") ?? "");
  if (!UUID.test(id)) redirect("/app/studio/channels");
  let error = "";
  try {
    const rl = await getPool().query<{ ok: boolean }>("select private.rate_limit_hit($1, 100, 3600) as ok", [`gbp-manage:${ctx.userId}`]);
    if (!rl.rows[0]?.ok) throw new StudioError("rate", "Too many attempts. Please try again later.");
    const acc = await usableAccount(getPool(), await loadConfigWithKeys(), ctx.company.id, id);
    if (acc.platform !== "google_business") throw new StudioError("invalid", "choose a Business Profile");
    await work(acc);
  } catch (e) {
    error = e instanceof StudioError ? e.message.replace(/^google business: /, "") : "Google did not answer. Please try again.";
    if (!(e instanceof StudioError)) console.error(JSON.stringify({ level: "warn", msg: "studio.google_business_manage_failed", error: redact(String((e as Error).message ?? "")) }));
  }
  redirect(`/app/studio/channels/google-business/manage?${new URLSearchParams({ account: id, ...(error ? { error } : { ok }) })}`);
}

const refuse = (msg: string): never => {
  throw new StudioError("invalid", msg);
};

export async function saveDetailsAction(form: FormData): Promise<void> {
  await run(form, "Saved. Google may check the change before showing it, usually within a day.", async (account) => {
    const v = (k: string) => String(form.get(k) ?? "").trim();
    const changed = (k: string) => v(k) !== v(`was_${k}`);
    const c: ProfileChange = {};
    if (changed("description")) {
      if (v("description").length > MAX_DESCRIPTION) refuse("The description is longer than 750 characters.");
      if (/https?:\/\/|www\./i.test(v("description"))) refuse("Google does not allow links in the description. The website has its own field.");
      c.description = v("description");
    }
    if (changed("website")) {
      const site = v("website") && !/^https?:\/\//i.test(v("website")) ? `https://${v("website")}` : v("website");
      if (site && !(URL.canParse(site) && new URL(site).hostname.includes("."))) refuse("The website address does not look right.");
      c.website = site;
    }
    if (changed("phone")) {
      if (v("phone").replace(/\D/g, "").length < 7) refuse("Write the phone number people should call.");
      c.phone = v("phone");
    }
    if (!(await updateBusinessProfile(fetch, account, c))) refuse("Nothing was changed.");
  });
}

export async function saveHoursAction(form: FormData): Promise<void> {
  await run(form, "Saved. Google may check the change before showing it, usually within a day.", async (account) => {
    const p = periodsFrom(DAYS.map((day) => ({ day, closed: form.get(`open_${day}`) !== "1", open: String(form.get(`from_${day}`) ?? ""), close: String(form.get(`to_${day}`) ?? "") })));
    if (!p.ok) return refuse(p.error);
    await updateBusinessProfile(fetch, account, { periods: p.value });
  });
}

export async function replyReviewAction(form: FormData): Promise<void> {
  await run(form, "Your answer is published.", (account) => replyToReview(fetch, account, String(form.get("review") ?? ""), String(form.get("text") ?? "")));
}
