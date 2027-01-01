"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getManageContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { markAnswered } from "@/server/leads";

/** "Already answered" on Today: the request moves to "in progress" and the next thing takes its place. */
export async function answeredAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("leads");
  const id = String(form.get("id") ?? "");
  if (/^[0-9a-f-]{36}$/i.test(id)) await markAnswered(getPool(), ctx.company.id, id);
  revalidatePath("/app", "layout");
  redirect("/app");
}
