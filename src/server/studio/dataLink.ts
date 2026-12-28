import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { withTransaction, type Queryable } from "../db";
import { createLiveConnection, type LiveProvider } from "../oauth/connect";
import { updateSchedule } from "../connections/manage";
import { redact } from "../crypto";
import { META_REPORT_SCOPES } from "../connectors/meta";
import { GBP_SCOPE } from "../connectors/businessProfile";
import { GOOGLE_ADS_SCOPE } from "../connectors/google";
import { MS_SCOPES } from "./microsoftApi";
import { historyWindow } from "@/lib/studio/history";
import type { DiscoveredStudioAccount } from "./types";

// One sign-in, two uses: an ad account, Facebook Page or Instagram connected in the Media library also
// becomes a data connector (spend, clicks, results, followers → Analytics and the Dashboard),
// with the same sign-in. New ones start loading at once: daily updates on, last 90 days.

/** Which studio accounts also feed Analytics, and as which data connector. */
export const DATA_PROVIDER: Partial<Record<DiscoveredStudioAccount["platform"], { provider: LiveProvider; scopes: string[] }>> = {
  meta_ads: { provider: "meta_ads", scopes: META_REPORT_SCOPES },
  facebook_page: { provider: "facebook_page", scopes: META_REPORT_SCOPES },
  instagram: { provider: "instagram", scopes: META_REPORT_SCOPES },
  x_twitter: { provider: "x_twitter", scopes: ["tweet.read", "users.read"] },
  google_business: { provider: "google_business_profile", scopes: [GBP_SCOPE] },
  microsoft_ads: { provider: "microsoft_ads", scopes: MS_SCOPES },
  google_ads: { provider: "google_ads", scopes: [GOOGLE_ADS_SCOPE] },
};

/** A connector that needs no choices: daily updates on, last 90 days loading. Already loading: nothing to do. */
export async function startLoading(db: Queryable, supabase: SupabaseClient, userId: string, connectionId: string): Promise<void> {
  const conn = (await db.query<{ activated_at: string | null; timezone: string }>(
    `select cc.activated_at, co.timezone from public.company_connections cc join public.companies co on co.id = cc.company_id where cc.id = $1`,
    [connectionId],
  )).rows[0];
  if (!conn || conn.activated_at) return;
  await updateSchedule(db, userId, connectionId, { frequency: "daily", localTime: "06:00" });
  const w = historyWindow(new Date(), conn.timezone);
  const r = await supabase.rpc("request_history", { p_connection_id: connectionId, p_from: w.from, p_to: w.to });
  if (r.error) throw new Error(r.error.message);
  await db.query(`update public.company_connections set activated_at = coalesce(activated_at, now()), updated_at = now() where id = $1`, [connectionId]);
}

export async function linkStudioDataSources(args: {
  db: Queryable;
  supabase: SupabaseClient;
  encryptionKey: string;
  userId: string;
  workspaceId: string;
  companyId: string;
  found: DiscoveredStudioAccount[];
}): Promise<number> {
  let linked = 0;
  for (const a of args.found) {
    const map = DATA_PROVIDER[a.platform];
    if (!map) continue;
    try {
      const id = await withTransaction((c) =>
        createLiveConnection(c, {
          workspaceId: args.workspaceId,
          companyId: args.companyId,
          userId: args.userId,
          provider: map.provider,
          account: { id: a.external_id, name: a.name, group: a.group ?? null, ...(a.signInExpiresAt ? { signInExpiresAt: a.signInExpiresAt } : {}) },
          // X replaces its refresh token on every use, so the sign-in stays only with the library's account.
          refreshToken: a.platform === "x_twitter" ? "studio" : a.token,
          scopes: map.scopes,
          encryptionKey: args.encryptionKey,
        }),
      );
      linked++;
      await startLoading(args.db, args.supabase, args.userId, id);
    } catch (err) {
      // Publishing still works; the person can finish the data side in Connectors.
      console.error(JSON.stringify({ level: "warn", msg: "studio.data_link_failed", platform: a.platform, error: redact(String((err as Error).message)) }));
    }
  }
  return linked;
}
