import type { DiscoveredAccount } from "../connectors/google";

// One Facebook sign-in offers three kinds of accounts, each with its own token: ad accounts use the
// person's token, Pages and Instagram the Page's own. While the person chooses, the tokens wait
// encrypted in the pending grant, by account id; the page only ever sees names and ids.

export interface MetaGrantAccount extends DiscoveredAccount {
  provider: "meta_ads" | "facebook_page" | "instagram";
  /** What the person allowed on Facebook: reading its numbers, posting to it (or running ads). */
  read?: boolean;
  publish?: boolean;
  details?: Record<string, unknown>;
}

export function packMetaTokens(accounts: { id: string }[], tokens: Record<string, string>): string {
  return JSON.stringify(Object.fromEntries(accounts.map((a) => [a.id, tokens[a.id]])));
}

export function metaTokenFor(packed: string, accountId: string): string {
  const token = (JSON.parse(packed) as Record<string, string>)[accountId];
  if (!token) throw new Error("no sign-in stored for this account");
  return token;
}
