import type { MetadataRoute } from "next";
import { LANDING } from "@/lib/landing";
import { siteUrl } from "@/lib/site";

/** Public pages for search engines, each start page with its other languages. */
export default function sitemap(): MetadataRoute.Sitemap {
  const base = siteUrl();
  const languages = Object.fromEntries(Object.entries(LANDING).map(([code, l]) => [code, `${base}${l.path}`]));
  return [
    ...Object.values(LANDING).map((l) => ({ url: `${base}${l.path}`, alternates: { languages } })),
    { url: `${base}/privacy` },
    { url: `${base}/terms` },
  ];
}
