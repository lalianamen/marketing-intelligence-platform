// Ad Studio setup guides: what is still missing after a sign-in, so the person lands on the right step.

/** The library file a sign-in was started from (its id), so the person returns to it. */
export const BACK_COOKIE = "mip_studio_back";
/** In the same cookie: the sign-in was started from the launch of a new business (/app/start). */
export const BACK_TO_START = "start";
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

/** The one page where Facebook and Instagram are connected. */
export const META_CONNECT = "/app/connections/meta";

/** Facebook's own window where the person allows request forms (together with ads). */
export const metaLeadsUrl = (companyId: string) => `/api/oauth/meta/start?company=${companyId}&ads=1&leads=1`;

/** Where the person goes after connecting: back to the file being placed, or to the connected list with what is missing. */
export function afterMetaConnect(r: { accounts: { provider: string; publish?: boolean }[]; refused: boolean; media: string | null; offered?: { provider: string }[] }): string {
  if (r.media && r.accounts.some((a) => a.publish && a.provider !== "meta_ads")) return `/app/studio/place?${new URLSearchParams({ media: r.media, connected: "1" })}`;
  // Judged by what Facebook shared, not by what was ticked: leaving Instagram out on purpose is not a problem.
  const missing = metaMissing((r.offered ?? r.accounts).map((a) => ({ platform: a.provider })));
  return `${META_CONNECT}?${new URLSearchParams({
    ...(!missing && !r.refused ? { connected: "1" } : {}),
    ...(missing ? { missing } : {}),
    ...(r.refused ? { refused: "1" } : {}),
    ...(r.media ? { media: r.media } : {}),
  })}`;
}

export interface MetaAccountState {
  provider: "facebook_page" | "instagram" | "meta_ads";
  id: string;
  name: string;
  reports: boolean;
  posting: boolean;
  expired: boolean;
}

/** One line per Facebook Page, Instagram and ad account: what works for it (reports, posting, both). */
export function metaAccountStates(
  connections: { provider_id: string; mode: string; status: string; external_account_id: string | null; external_account_name: string | null }[],
  channels: { platform: string; external_id: string; name: string; status: string }[],
): MetaAccountState[] {
  const kinds = ["facebook_page", "instagram", "meta_ads"] as const;
  return kinds.flatMap((provider) => {
    const conns = connections.filter((c) => c.provider_id === provider && c.mode === "live" && c.status !== "disconnected" && c.external_account_id);
    const chans = channels.filter((c) => c.platform === provider);
    const ids = [...new Set([...conns.map((c) => c.external_account_id!), ...chans.filter((c) => c.status === "connected").map((c) => c.external_id)])];
    return ids.map((id) => {
      const conn = conns.find((c) => c.external_account_id === id);
      const chan = chans.find((c) => c.external_id === id);
      return {
        provider,
        id,
        name: chan?.name ?? conn?.external_account_name ?? id,
        reports: Boolean(conn) && conn!.status !== "expired",
        posting: chan?.status === "connected",
        expired: conn?.status === "expired" || chan?.status === "expired",
      };
    });
  });
}
