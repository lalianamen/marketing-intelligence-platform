import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { getPool } from "@/server/db";
import { publicForm } from "@/server/leads";
import { PUBLIC_TEXT, publicLang, withCompany } from "@/lib/leads";

// What the company does with a customer's data: linked from the request page and from the forms in
// Facebook and Instagram (Meta asks for such a page). Stays open when the request page is off.

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Privacy", description: "", robots: { index: false, follow: false } };

export default async function RequestPrivacyPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ lang?: string }> }) {
  const f = await publicForm(getPool(), (await params).token);
  if (!f) notFound();
  const lang = publicLang((await searchParams).lang, (await headers()).get("accept-language"));
  const x = PUBLIC_TEXT[lang];
  return (
    <main lang={lang} className="mx-auto max-w-xl space-y-4 px-4 py-8">
      <h1 className="text-2xl font-bold text-gray-900">{withCompany(x.privacyTitle, f.company)}</h1>
      {x.privacyText.map((p) => <p key={p} className="text-base text-gray-700">{withCompany(p, f.company)}</p>)}
    </main>
  );
}
