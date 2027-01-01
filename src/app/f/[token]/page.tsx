import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { getPool } from "@/server/db";
import { publicForm } from "@/server/leads";
import { formPlace, PUBLIC_TEXT, publicLang, withCompany, type PublicLang } from "@/lib/leads";

// The company's own request page, for its customers: opened from a link in Instagram, Google Maps or
// Yelp, from a code on a flyer, or shown inside the company's website. No sign-in, no platform menu.

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ token: string }>; searchParams: Promise<{ lang?: string; from?: string; ok?: string; problem?: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const f = await publicForm(getPool(), (await params).token);
  return { title: f?.company ?? "", description: "", robots: { index: false, follow: false } };
}

const input = "mt-1.5 block min-h-12 w-full rounded-xl border border-gray-300 bg-white px-4 py-3 text-base text-gray-900";

export default async function RequestPage({ params, searchParams }: Props) {
  const { token } = await params;
  const sp = await searchParams;
  const f = await publicForm(getPool(), token);
  if (!f) notFound();
  const lang = publicLang(sp.lang, (await headers()).get("accept-language"));
  const x = PUBLIC_TEXT[lang];
  const say = (text: string) => withCompany(text, f.company);
  const place = formPlace(sp.from);
  const link = (l: PublicLang) => `/f/${token}?${new URLSearchParams({ lang: l, ...(place ? { from: place } : {}) })}`;
  return (
    <main lang={lang} className="mx-auto max-w-md px-4 py-8">
      <nav aria-label="Language" className="mb-6 flex flex-wrap gap-1 text-sm">
        {(Object.keys(PUBLIC_TEXT) as PublicLang[]).map((l) => (
          <a key={l} href={link(l)} lang={l} aria-current={l === lang ? "true" : undefined} className={`flex min-h-10 items-center rounded-lg px-3 ${l === lang ? "bg-brand-600 font-semibold text-white" : "text-gray-600 hover:bg-gray-100"}`}>{PUBLIC_TEXT[l].lang}</a>
        ))}
      </nav>
      <p className="text-lg font-semibold text-gray-700">{f.company}</p>
      {sp.ok ? (
        <div role="status" className="mt-4 rounded-2xl border border-green-200 bg-green-50 p-6" data-testid="request-sent">
          <h1 className="text-2xl font-bold text-green-900">{x.thanks}</h1>
          <p className="mt-2 text-base text-green-900">{say(x.thanksText)}</p>
        </div>
      ) : !f.on ? (
        <p className="mt-4 text-base text-gray-700">{x.closed}</p>
      ) : (
        <>
          <h1 className="mt-1 text-3xl font-extrabold tracking-tight text-gray-900">{x.title}</h1>
          <p className="mt-2 text-base text-gray-600">{x.lead}</p>
          {sp.problem && <p role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-base text-red-900">{sp.problem === "phone" ? x.badPhone : x.busy}</p>}
          <form method="post" action={`/api/leads/form/${token}`} className="mt-6 space-y-4" data-testid="request-form">
            <input type="hidden" name="lang" value={lang} />
            {place && <input type="hidden" name="from" value={place} />}
            <div aria-hidden className="absolute -left-[9999px] h-px w-px overflow-hidden"><input name="company_site" tabIndex={-1} autoComplete="off" /></div>
            <label className="block text-base font-medium text-gray-800">{x.name}<input name="name" maxLength={200} autoComplete="name" className={input} /></label>
            <label className="block text-base font-medium text-gray-800">{x.phone}<input name="phone" type="tel" inputMode="tel" required maxLength={40} autoComplete="tel" placeholder="(213) 555-0100" className={input} /></label>
            <label className="block text-base font-medium text-gray-800">{x.need}<textarea name="need" rows={3} maxLength={2000} className={input} /></label>
            <button className="min-h-12 w-full rounded-xl bg-brand-600 px-5 py-3 text-lg font-semibold text-white hover:bg-brand-700">{x.send}</button>
            <p className="text-sm text-gray-500">{say(x.consent)} <a href={`/f/${token}/privacy?lang=${lang}`} className="underline">{x.privacy}</a></p>
          </form>
        </>
      )}
    </main>
  );
}
