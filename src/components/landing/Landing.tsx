import type { ReactNode } from "react";
import { Brand } from "@/components/Brand";
import type { Locale } from "@/lib/i18n";
import { LANDING } from "@/lib/landing";
import { SITE_NAME, siteUrl } from "@/lib/site";
import { LanguageLinks } from "./LanguageLinks";
import { MoneyFlow } from "./MoneyFlow";

/** Sources that connect today without anything left to set up on the platform's side. */
const SOURCES_NOW = ["Google Analytics", "Google Search Console", "Microsoft Clarity", "Bing Webmaster Tools", "Stripe", "Yelp", "CallRail", "Shopify", "WooCommerce", "Amazon", "Walmart", "Home Depot, Lowe's, Best Buy", "Supabase"];

const WRAP = "mx-auto w-full max-w-[74rem] px-5 sm:px-8";
const H2 = "text-balance text-3xl font-bold leading-[1.12] tracking-tight text-gray-900 sm:text-[2.6rem]";
const LEAD = "mt-4 text-pretty text-lg leading-relaxed text-gray-600";

function Cta({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} className="inline-flex min-h-13 items-center justify-center rounded-2xl bg-sun px-7 py-3.5 text-[17px] font-bold text-ink transition hover:bg-sun-dark focus-visible:outline-white">
      {children}
    </a>
  );
}

/** Data for search engines: who publishes the site and what the product is. Same facts as on the page. */
function structuredData(locale: Locale) {
  const { copy, path } = LANDING[locale];
  const base = siteUrl();
  const page = `${base}${path}`;
  return {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "Organization", "@id": `${base}/#organization`, name: SITE_NAME, url: `${base}/`, logo: `${base}/icons/icon-512.png`, description: copy.description },
      { "@type": "WebSite", "@id": `${base}/#website`, name: SITE_NAME, url: `${base}/`, inLanguage: Object.keys(LANDING), publisher: { "@id": `${base}/#organization` } },
      {
        "@type": "SoftwareApplication",
        name: SITE_NAME,
        url: page,
        inLanguage: locale,
        applicationCategory: "BusinessApplication",
        operatingSystem: "Web",
        description: copy.description,
        featureList: copy.what.points.map((p) => p.title),
        offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
        publisher: { "@id": `${base}/#organization` },
      },
      { "@type": "FAQPage", "@id": `${page}#faq`, inLanguage: locale, mainEntity: copy.faq.items.map((i) => ({ "@type": "Question", name: i.q, acceptedAnswer: { "@type": "Answer", text: i.a } })) },
    ],
  };
}

/** Public start page: what the platform is, why it exists, who it is for and who makes it. */
export function Landing({ locale }: { locale: Locale }) {
  const { copy: c } = LANDING[locale];
  const paths = Object.fromEntries(Object.entries(LANDING).map(([k, v]) => [k, v.path])) as Record<Locale, string>;
  const json = JSON.stringify(structuredData(locale)).replace(/</g, "\\u003c");
  return (
    <div className="landing bg-white text-gray-700">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: json }} />

      <header className="bg-ink text-white">
        <div className={`${WRAP} flex items-center justify-between gap-2 py-4`}>
          <a href={paths[locale]} className="inline-flex min-h-11 items-center"><Brand /></a>
          <nav aria-label={c.nav.menu} className="hidden gap-1 lg:flex">
            {([["why", c.nav.why], ["who", c.nav.who], ["how", c.nav.how], ["faq", c.nav.faq]] as const).map(([id, label]) => (
              <a key={id} href={`#${id}`} className="inline-flex min-h-11 items-center rounded-xl px-3 text-[15px] font-medium text-white/80 hover:bg-white/10 hover:text-white">{label}</a>
            ))}
          </nav>
          <div className="-mr-3 flex shrink-0 items-center">
            <LanguageLinks current={locale} paths={paths} short className="text-white/80" />
            <a href="/login" className="inline-flex min-h-11 items-center rounded-xl px-2 text-[15px] font-semibold hover:bg-white/10 sm:px-3">{c.nav.login}</a>
          </div>
        </div>
      </header>

      <main>
        <section className="bg-ink text-white">
          <div className={`${WRAP} pb-14 pt-8 sm:pb-20 sm:pt-14`}>
            <h1 className="max-w-[60rem] text-balance text-[2.6rem] font-extrabold leading-[1.04] tracking-[-0.03em] sm:text-6xl lg:text-[4.75rem]">{c.hero.title}</h1>
            <div className="mt-6 grid gap-x-14 gap-y-7 lg:mt-8 lg:grid-cols-[1fr_auto]">
              <p className="max-w-2xl text-pretty text-lg leading-relaxed text-white/85 sm:text-xl sm:leading-relaxed">{c.hero.text}</p>
              <div>
                <div className="flex flex-wrap items-center gap-3">
                  <Cta href="/signup">{c.hero.cta}</Cta>
                  <a href="#how" className="inline-flex min-h-13 items-center rounded-2xl px-5 text-[17px] font-semibold ring-1 ring-inset ring-white/30 hover:bg-white/10">{c.hero.secondary}</a>
                </div>
                <p className="mt-3 text-[15px] text-white/70">{c.hero.note}</p>
              </div>
            </div>
            <div className="mt-12 sm:mt-16"><MoneyFlow copy={c.flow} /></div>
          </div>
        </section>

      <section id="what" className="scroll-mt-4 py-16 sm:py-24">
        <div className={WRAP}>
          <div className="max-w-3xl">
            <h2 className={H2}>{c.what.title}</h2>
            <p className={LEAD}>{c.what.text}</p>
          </div>
          <div className="mt-10 grid gap-10 lg:grid-cols-[1.45fr_1fr] lg:gap-14">
            <figure className="m-0">
              <img
                src={`/landing/dashboard-${locale}.webp`}
                alt={c.what.shotAlt}
                width={1600}
                height={1100}
                loading="lazy"
                decoding="async"
                className="h-auto w-full rounded-2xl ring-1 ring-gray-200"
              />
              <figcaption className="mt-3 text-sm text-gray-500">{c.what.shotCaption}</figcaption>
            </figure>
            <dl className="space-y-7">
              {c.what.points.map((p) => (
                <div key={p.title}>
                  <dt className="text-xl font-bold leading-snug text-gray-900">{p.title}</dt>
                  <dd className="mt-1.5 text-[17px] leading-relaxed">{p.text}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      </section>

      <section id="why" className="scroll-mt-4 bg-sun-soft py-16 text-ink sm:py-24">
        <div className={`${WRAP} grid gap-6 lg:grid-cols-[1fr_1.45fr] lg:gap-14`}>
          <h2 className="text-balance text-3xl font-bold leading-[1.12] tracking-tight sm:text-[2.6rem]">{c.why.title}</h2>
          <div className="space-y-5 text-pretty text-xl leading-relaxed sm:text-2xl sm:leading-[1.5]">
            {c.why.text.map((p) => <p key={p}>{p}</p>)}
          </div>
        </div>
      </section>

      <section id="who" className="scroll-mt-4 py-16 sm:py-24">
        <div className={WRAP}>
          <div className="max-w-3xl">
            <h2 className={H2}>{c.who.title}</h2>
            <p className={LEAD}>{c.who.text}</p>
          </div>
          <div className="mt-10 grid gap-y-10 lg:grid-cols-3 lg:divide-x lg:divide-gray-200">
            {c.who.groups.map((g) => (
              <div key={g.title} className="lg:px-8 lg:first:pl-0 lg:last:pr-0">
                <h3 className="text-2xl font-bold tracking-tight text-gray-900">{g.title}</h3>
                <p className="mt-1.5 text-[15px] text-gray-500">{g.examples}</p>
                <p className="mt-4 text-[17px] leading-relaxed">{g.text}</p>
                <ul className="mt-5 space-y-2.5">
                  {g.numbers.map((n) => (
                    <li key={n} className="flex items-center gap-3 font-medium text-gray-900">
                      <span className="h-5 w-1.5 rounded-full bg-brand-600" aria-hidden />{n}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <p className="mt-12 max-w-3xl border-t border-gray-200 pt-6 text-[17px] leading-relaxed">{c.who.agency}</p>
        </div>
      </section>

      <section id="how" className="scroll-mt-4 bg-brand-50 py-16 sm:py-24">
        <div className={WRAP}>
          <h2 className={H2}>{c.how.title}</h2>
          <ol className="mt-10 grid gap-8 md:grid-cols-3 md:gap-10">
            {c.how.steps.map((s, i) => (
              <li key={s.title}>
                <span className="text-6xl font-extrabold leading-none tracking-tighter text-brand-600" aria-hidden>{i + 1}</span>
                <h3 className="mt-4 text-xl font-bold text-gray-900">{s.title}</h3>
                <p className="mt-1.5 text-[17px] leading-relaxed">{s.text}</p>
              </li>
            ))}
          </ol>

          <div className="mt-16 grid gap-8 border-t border-brand-200 pt-10 lg:grid-cols-[1fr_1.9fr] lg:gap-14">
            <div>
              <h2 className="text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{c.sources.title}</h2>
              <p className="mt-3 text-[17px] leading-relaxed">{c.sources.text}</p>
            </div>
            <div className="space-y-7">
              <div>
                <h3 className="font-semibold text-gray-900">{c.sources.now}</h3>
                <ul className="mt-3 flex flex-wrap gap-2">
                  {[...SOURCES_NOW, c.sources.own].map((s) => <li key={s} className="rounded-xl bg-white px-4 py-2.5 font-medium text-gray-900">{s}</li>)}
                </ul>
              </div>
              <div>
                <h3 className="font-semibold text-gray-900">{c.sources.soon}</h3>
                <ul className="mt-3 flex flex-wrap gap-2">
                  {c.sources.soonList.map((s) => <li key={s} className="rounded-xl px-4 py-2.5 text-gray-700 ring-1 ring-inset ring-brand-300">{s}</li>)}
                </ul>
                <p className="mt-3 text-[15px] text-gray-600">{c.sources.soonNote}</p>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section id="about" className="scroll-mt-4 py-16 sm:py-24">
        <div className={`${WRAP} grid gap-14 lg:grid-cols-2 lg:gap-20`}>
          <div>
            <h2 className={H2}>{c.about.title}</h2>
            <div className="mt-5 space-y-4 text-pretty text-lg leading-relaxed">
              {c.about.text.map((p) => <p key={p}>{p}</p>)}
            </div>
          </div>
          <div>
            <h2 className={H2}>{c.safe.title}</h2>
            <dl className="mt-5 divide-y divide-gray-200">
              {c.safe.points.map((p) => (
                <div key={p.title} className="py-4 first:pt-1">
                  <dt className="text-lg font-semibold text-gray-900">{p.title}</dt>
                  <dd className="mt-0.5 text-[17px] leading-relaxed">{p.text}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      </section>

      <section id="faq" className="scroll-mt-4 border-t border-gray-200 py-16 sm:py-24">
        <div className={`${WRAP} grid gap-8 lg:grid-cols-[1fr_1.9fr] lg:gap-14`}>
          <h2 className={H2}>{c.faq.title}</h2>
          <div className="divide-y divide-gray-200 border-y border-gray-200">
            {c.faq.items.map((i, n) => (
              <details key={i.q} open={n === 0} className="group">
                <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 py-4 text-lg font-semibold text-gray-900 [&::-webkit-details-marker]:hidden">
                  {i.q}
                  <svg viewBox="0 0 20 20" className="h-5 w-5 shrink-0 text-brand-600 transition-transform group-open:rotate-180" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 7.5l6 6 6-6" /></svg>
                </summary>
                <p className="max-w-2xl pb-5 text-[17px] leading-relaxed">{i.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <section className="bg-brand-700 py-16 text-white sm:py-20">
        <div className={`${WRAP} flex flex-wrap items-center justify-between gap-8`}>
          <div className="max-w-2xl">
            <h2 className="text-balance text-3xl font-bold leading-[1.12] tracking-tight sm:text-[2.6rem]">{c.final.title}</h2>
            <p className="mt-3 text-lg text-white/85">{c.final.text}</p>
          </div>
          <Cta href="/signup">{c.final.cta}</Cta>
        </div>
      </section>

      </main>

      <footer className="bg-ink text-white">
        <div className={`${WRAP} flex flex-wrap items-center justify-between gap-x-8 gap-y-4 py-10`}>
          <div>
            <Brand />
            <p className="mt-2 text-[15px] text-white/70">{c.footer.tagline}</p>
          </div>
          <div className="-mx-3 flex flex-wrap items-center text-white/80">
            <a className="inline-flex min-h-11 items-center px-3 text-[15px] hover:underline" href="/privacy">{c.footer.privacy}</a>
            <a className="inline-flex min-h-11 items-center px-3 text-[15px] hover:underline" href="/terms">{c.footer.terms}</a>
            <LanguageLinks current={locale} paths={paths} />
          </div>
        </div>
      </footer>
    </div>
  );
}
