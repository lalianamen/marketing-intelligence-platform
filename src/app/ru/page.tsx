import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Landing } from "@/components/landing/Landing";
import { landingMetadata } from "@/lib/landing/metadata";
import { getUser } from "@/server/supabase/server";

export const metadata: Metadata = landingMetadata("ru");

/** Start page in Russian. */
export default async function HomeRu() {
  const { user } = await getUser();
  if (user) redirect("/app");
  return <Landing locale="ru" />;
}
