import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/site";

/** Search engines read the public pages only. */
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: "*", allow: "/", disallow: ["/app/", "/api/", "/auth/"] }, sitemap: `${siteUrl()}/sitemap.xml` };
}
