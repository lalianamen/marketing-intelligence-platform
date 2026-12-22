import type { Metadata } from "next";
import { INTL_TAG, LOCALES, type Locale } from "@/lib/i18n";
import { SITE_NAME, siteUrl } from "@/lib/site";
import { LANDING } from "./index";

/** Title, description, language versions and link preview of the start page. */
export function landingMetadata(locale: Locale): Metadata {
  const { copy, path } = LANDING[locale];
  const image = { url: `/landing/share-${locale}.png`, width: 1200, height: 630, alt: copy.hero.title };
  return {
    metadataBase: new URL(siteUrl()),
    title: copy.title,
    description: copy.description,
    robots: { index: true, follow: true },
    alternates: { canonical: path, languages: { ...Object.fromEntries(LOCALES.map((l) => [l.code, LANDING[l.code].path])), "x-default": LANDING.en.path } },
    openGraph: {
      type: "website",
      url: path,
      siteName: SITE_NAME,
      title: copy.hero.title,
      description: copy.description,
      locale: INTL_TAG[locale].replace("-", "_"),
      images: [image],
    },
    twitter: { card: "summary_large_image", title: copy.hero.title, description: copy.description, images: [image] },
  };
}
