"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { isLocale, LOCALE_COOKIE } from "@/lib/i18n";
import { supabaseServer } from "@/server/supabase/server";

/** Interface language: saved in a cookie for this browser and, when signed in, on the account (follows the user). */
export async function setLanguageAction(lang: string): Promise<void> {
  if (!isLocale(lang)) return;
  (await cookies()).set(LOCALE_COOKIE, lang, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax", secure: process.env.NODE_ENV === "production" });
  try {
    const supabase = await supabaseServer();
    const { data } = await supabase.auth.getUser();
    if (data.user && data.user.user_metadata?.lang !== lang) await supabase.auth.updateUser({ data: { lang } });
  } catch {
    // Not signed in, or the account could not be updated: the cookie alone is enough for this browser.
  }
  revalidatePath("/", "layout");
}
