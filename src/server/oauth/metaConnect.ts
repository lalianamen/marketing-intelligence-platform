import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Queryable } from "../db";
import { saveDiscoveredAccounts } from "../studio/accounts";
import { linkStudioDataSources } from "../studio/dataLink";
import { META_LEADS_SCOPES } from "../studio/metaLeads";
import { splitByPermission, STUDIO_META_ADS_SCOPE, withAdsPage } from "../studio/meta";
import type { DiscoveredStudioAccount } from "../studio/types";
import { type MetaGrantAccount, metaTokenFor } from "./metaGrant";

// One Facebook sign-in for everything: the accounts the person picked fill the reports and become
// places to post to in the Media library. Nothing is chosen or set up after that.

export const META_PROVIDERS = ["facebook_page", "instagram", "meta_ads"] as const;

/** What the sign-in found, marked with what the person allowed doing with each account. No tokens here. */
export function metaOffers(found: DiscoveredStudioAccount[], granted: Set<string>): MetaGrantAccount[] {
  const { publish, data } = splitByPermission(found, granted);
  // Marked on the account: ads may ask for requests, and the Page's requests are read into the list.
  const leads = [STUDIO_META_ADS_SCOPE, ...META_LEADS_SCOPES].every((p) => granted.has(p));
  return found
    .filter((a) => publish.includes(a) || data.includes(a))
    .map((a) => ({
      id: a.external_id,
      name: a.name,
      group: a.group ?? null,
      provider: a.platform as MetaGrantAccount["provider"],
      signInExpiresAt: a.signInExpiresAt ?? null,
      read: data.includes(a),
      publish: publish.includes(a),
      details: { ...a.details, ...(leads && a.platform !== "instagram" ? { leads: true } : {}) },
    }));
}

/** Which of these accounts other companies of the workspace already use (id → company name). */
export async function usedElsewhere(db: Queryable, workspaceId: string, companyId: string, ids: string[]): Promise<Map<string, string>> {
  const r = await db.query<{ id: string; name: string }>(
    `select cc.external_account_id as id, min(co.name) as name
       from public.company_connections cc join public.companies co on co.id = cc.company_id
      where cc.workspace_id = $1 and cc.company_id <> $2 and cc.provider_id = any($3) and cc.external_account_id = any($4)
        and cc.status <> 'disconnected' and co.status = 'active'
      group by 1`,
    [workspaceId, companyId, META_PROVIDERS, ids],
  );
  return new Map(r.rows.map((x) => [x.id, x.name]));
}

/** Nothing to ask: at most one Page, one Instagram and one ad account, none of them another company's. */
export function nothingToChoose(offers: MetaGrantAccount[], elsewhere: Map<string, string>): boolean {
  return META_PROVIDERS.every((p) => offers.filter((a) => a.provider === p).length <= 1) && !offers.some((a) => elsewhere.has(a.id));
}

export interface MetaConnected {
  /** Accounts connected for reports, for posting or for both. */
  connected: number;
  /** A Page or Instagram was picked, but posting to it was not allowed on Facebook. */
  refused: boolean;
}

export async function connectMetaAccounts(args: {
  db: Queryable;
  supabase: SupabaseClient;
  encryptionKey: string;
  userId: string;
  workspaceId: string;
  companyId: string;
  accounts: MetaGrantAccount[];
  /** Tokens by account id (packMetaTokens). */
  tokens: string;
}): Promise<MetaConnected> {
  const who = { workspaceId: args.workspaceId, companyId: args.companyId, userId: args.userId };
  // Ads show as one of the Pages picked for this company, not of everything the person manages.
  const picked = withAdsPage(
    args.accounts.map((a) => ({
      platform: a.provider,
      external_id: a.id,
      name: a.name,
      group: a.group,
      details: a.details ?? {},
      token: metaTokenFor(args.tokens, a.id),
      signInExpiresAt: a.signInExpiresAt,
    })),
  );
  const publish = picked.filter((_, i) => args.accounts[i]!.publish);
  // Grants saved before reports and posting became one sign-in carry no marks: they were for reports.
  const read = picked.filter((_, i) => args.accounts[i]!.read ?? true);
  await saveDiscoveredAccounts(args.db, args.encryptionKey, who, publish);
  const linked = await linkStudioDataSources({ ...who, db: args.db, supabase: args.supabase, encryptionKey: args.encryptionKey, found: read });
  return {
    connected: linked + publish.filter((a) => !read.includes(a)).length,
    refused: args.accounts.some((a) => a.provider !== "meta_ads" && !a.publish),
  };
}
