import { NextResponse } from "next/server";
import { loadConfig } from "@/server/config";
import { getUser } from "@/server/supabase/server";
import { applyUserPrefs } from "@/server/userPrefs";

// After a sign-in that happens in the browser (passkey, Google One Tap): carry the account's
// theme and language over, then open the app.
export async function GET() {
  const { user } = await getUser();
  const base = loadConfig().appUrl;
  if (!user) return NextResponse.redirect(new URL("/login?error=" + encodeURIComponent("Sign-in failed. Please try again."), base));
  await applyUserPrefs(user);
  return NextResponse.redirect(new URL("/app/companies", base));
}
