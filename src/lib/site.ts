/** Public address of the platform, for canonical links, the sitemap and link previews. */
export function siteUrl(): string {
  const url = (process.env.APP_URL ?? "").trim().replace(/\/+$/, "");
  return /^https?:\/\//.test(url) ? url : "https://marketing-intelligence-platform-phi.vercel.app";
}

export const SITE_NAME = "Marketing Intelligence";
