import "server-only";
import { cookies } from "next/headers";
import type { User } from "@supabase/supabase-js";
import { isLocale, LOCALE_COOKIE } from "@/lib/i18n";

/** The account's theme and interface language follow the user to every browser they sign in on. */
export async function applyUserPrefs(user: User | null | undefined): Promise<void> {
  if (!user) return;
  const store = await cookies();
  const secure = process.env.NODE_ENV === "production";
  const theme = user.user_metadata?.theme;
  if (theme === "light" || theme === "dark" || theme === "system") {
    store.set("theme", theme, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax", httpOnly: true, secure });
  }
  const lang = user.user_metadata?.lang;
  if (isLocale(lang)) store.set(LOCALE_COOKIE, lang, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax", secure });
}

/** Name and picture from the account (Google/Microsoft/Apple fill these in; email sign-up asks for the name). */
export function profileOf(user: User | null | undefined): { name: string | null; avatarUrl: string | null } {
  const m = (user?.user_metadata ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 120) : null);
  const avatar = str(m.avatar_url) ?? str(m.picture);
  return {
    name: str(m.full_name) ?? str(m.name),
    avatarUrl: avatar && /^https:\/\//.test(avatar) ? avatar : null,
  };
}
