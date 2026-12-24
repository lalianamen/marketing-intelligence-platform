import { redirect } from "next/navigation";
import { getManageContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import type { DiscoveredAccount } from "@/server/connectors/google";
import type { MetaGrantAccount } from "@/server/oauth/metaGrant";
import { META_PROVIDERS, usedElsewhere } from "@/server/oauth/metaConnect";
import { Card, Notice } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";
import { chooseGoogleAccountsAction } from "../../actions";
import { getT } from "@/server/i18n";

// Shown after Google sign-in when the Google user can read several GA4
// properties / Google Ads accounts. Reads the pending grant with the server
// pool, scoped to the signed-in user; the token itself never reaches the page.
export default async function ChooseAccountsPage({ searchParams }: { searchParams: Promise<{ grant?: string; error?: string; media?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getManageContext("connections");
  const grantId = sp.grant ?? "";
  const row = /^[0-9a-f-]{36}$/i.test(grantId)
    ? (
        await getPool().query<{ provider_id: string; accounts: DiscoveredAccount[]; company_id: string }>(
          `select provider_id, accounts, company_id from public.oauth_pending_grants where id = $1 and user_id = $2 and expires_at > now()`,
          [grantId, ctx.userId],
        )
      ).rows[0]
    : undefined;
  if (!row || row.company_id !== ctx.company.id) redirect("/app/connections?oauth=" + encodeURIComponent("This connection attempt expired. Please try again."));
  const isGa4 = row.provider_id === "ga4";
  const isGsc = row.provider_id === "google_search_console";
  const isBing = row.provider_id === "bing_webmaster";
  const isMeta = row.provider_id === "meta_ads";
  const isGbp = row.provider_id === "google_business_profile";
  // Facebook lists everything the person manages: tick what this company already uses, otherwise the first of
  // each kind that no other company has.
  const ids = row.accounts.map((a) => a.id);
  const elsewhere = isMeta ? await usedElsewhere(getPool(), ctx.company.workspace_id, ctx.company.id, ids) : new Map<string, string>();
  const mine = new Set(
    isMeta
      ? (await getPool().query<{ id: string }>(
          `select external_account_id as id from public.company_connections where company_id = $1 and provider_id = any($2) and status <> 'disconnected' and external_account_id = any($3)`,
          [ctx.company.id, META_PROVIDERS, ids],
        )).rows.map((x) => x.id)
      : [],
  );
  const ticked = (a: DiscoveredAccount, i: number, items: DiscoveredAccount[]) =>
    items.some((x) => mine.has(x.id)) ? mine.has(a.id) : i === items.findIndex((x) => !elsewhere.has(x.id));
  const sitesWord = isBing ? t("Bing sites") : t("Search Console sites");
  const groups = new Map<string, DiscoveredAccount[]>();
  for (const a of row.accounts) {
    const kind = isMeta ? (a as MetaGrantAccount).provider : null;
    const k = kind === "facebook_page" ? t("Facebook Page") : kind === "instagram" ? "Instagram" : kind ? t("Ad accounts") : (a.group ?? "");
    groups.set(k, [...(groups.get(k) ?? []), a]);
  }

  return (
    <div className="max-w-2xl space-y-4">
      <div>
        <a href="/app/connections" className="text-sm text-brand-700 hover:underline">{t("← Connectors")}</a>
        <h1 className="mt-1 text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{isMeta ? t("Choose what to connect from Facebook") : <>{t("Choose")} {isGbp ? t("Business Profile locations") : isGa4 ? t("Google Analytics properties") : isGsc || isBing ? sitesWord : t("Google Ads accounts")}</>}</h1>
        <p className="text-sm text-gray-600">
          {t("Your {platform} account has access to {n} {what}.", { platform: isMeta ? "Facebook" : isBing ? "Bing" : "Google", n: row.accounts.length, what: isGbp ? t("locations") : isMeta ? t("accounts") : isGa4 ? t("properties") : isGsc || isBing ? t("sites") : t("accounts") })} {t("Pick the ones that belong to")} <strong>{ctx.company.name}</strong>.
        </p>
      </div>
      {sp.error && <Notice tone="red">{t("Please choose at least one.")}</Notice>}
      <Card>
        <form action={chooseGoogleAccountsAction} className="space-y-4">
          <input type="hidden" name="grant" value={grantId} />
          {sp.media && <input type="hidden" name="media" value={sp.media} />}
          {[...groups.entries()].map(([group, items]) => (
            <fieldset key={group} className="space-y-1.5">
              {group && <legend className="mb-1 text-xs font-semibold uppercase text-gray-500">{group}</legend>}
              {items.map((a, i) => (
                <label key={a.id} className="flex cursor-pointer items-center gap-3 rounded-lg border border-gray-200 p-3 text-sm hover:bg-gray-50">
                  <input type="checkbox" name="account" value={a.id} defaultChecked={isMeta ? ticked(a, i, items) : row.accounts.length <= 3 || (i === 0 && groups.size === 1)} />
                  <span className="flex-1">
                    <span className="font-medium text-gray-900">{a.name}</span>
                    <span className="block text-xs text-gray-500">{isGbp ? t("Google Business Profile") : isMeta ? elsewhere.has(a.id) ? t("Already used by {name}", { name: elsewhere.get(a.id)! }) : (a.group ?? "") : isBing ? t("Bing site") : isGsc ? t("Search Console site") : isGa4 ? `${t("Property ID")} ${a.id}` : `${t("Customer ID")} ${a.id.replace(/(\d{3})(\d{3})(\d{4})/, "$1-$2-$3")}`}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          ))}
          <SubmitButton pendingText={t("Connecting…")}>{t("Connect selected")}</SubmitButton>
        </form>
      </Card>
      {(isGa4 || isGsc) && (
        <p className="text-sm text-gray-600">
          {t("The right one is not in the list?")}{" "}
          <a href={`/app/connections/create?provider=${row.provider_id}`} className="font-medium text-brand-700 hover:underline">
            {isGa4 ? t("Create new Google Analytics for {name}", { name: ctx.company.name }) : t("Add a new site to Search Console")}
          </a>
        </p>
      )}
    </div>
  );
}
