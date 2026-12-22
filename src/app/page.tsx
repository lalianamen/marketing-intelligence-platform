import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Landing } from "@/components/landing/Landing";
import { LANDING } from "@/lib/landing";
import { landingMetadata } from "@/lib/landing/metadata";
import { getLocale } from "@/server/i18n";
import { getUser } from "@/server/supabase/server";

export const metadata: Metadata = landingMetadata("en");

/** Start page in English. People whose language has its own page go there; search engines send no language and stay. */
export default async function Home() {
  const { user } = await getUser();
  if (user) redirect("/app");
  const { path } = LANDING[await getLocale()];
  if (path !== "/") redirect(path);
  return <Landing locale="en" />;
}
