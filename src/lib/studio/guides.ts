// Ad Studio setup guides: what is still missing after a sign-in, so the person lands on the right step.

/** The library file a sign-in was started from (its id), so the person returns to it. */
export const BACK_COOKIE = "mip_studio_back";
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type MetaMissing = "page" | "instagram" | null;

/** After a Facebook sign-in: no Page at all → "page"; Pages but no linked Instagram → "instagram". */
export function metaMissing(found: { platform: string }[]): MetaMissing {
  if (!found.some((a) => a.platform === "facebook_page")) return "page";
  if (!found.some((a) => a.platform === "instagram")) return "instagram";
  return null;
}

/** Only known values reach the guide page. */
export function parseMissing(v: string | undefined): MetaMissing {
  return v === "page" || v === "instagram" ? v : null;
}
