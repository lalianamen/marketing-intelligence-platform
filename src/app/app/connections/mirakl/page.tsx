import { getManageContext } from "@/server/appContext";
import { Button, Card, EmptyState } from "@/components/ui";
import { KeyInput, StoreConnectLayout } from "@/components/StoreConnect";
import { connectMiraklAction } from "../storeActions";
import { MIRAKL_MARKETPLACES } from "@/server/connectors/mirakl";
import { getT } from "@/server/i18n";

// Retailer marketplaces on Mirakl (Lowe's, Best Buy, Macy's, Kroger, Home Depot suppliers…):
// the seller portal's address and its API key. One connection per marketplace.
export default async function MiraklConnectPage({ searchParams }: { searchParams: Promise<{ p?: string; error?: string; m?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getManageContext("connections");
  if (!ctx.company) return <EmptyState title={t("Add a company first")}>{t("Add a company first.")}</EmptyState>;
  const pre = MIRAKL_MARKETPLACES.find((m) => m.id === sp.m)?.id ?? "lowes";
  return (
    <StoreConnectLayout
      provider="mirakl"
      t={t}
      title={t("Connect Home Depot, Lowe's, Best Buy and other marketplaces")}
      intro={t("Many big retailers run their online marketplace on Mirakl. One key from your seller portal gives orders, net sales, refunds and products per day. Connect each marketplace you sell on.")}
      error={sp.error ? t(sp.error, { platform: (sp.p ?? "").slice(0, 60) }) : undefined}
      steps={[
        t("Sign in to the marketplace's seller portal (for Lowe's: [lowesus-prod.mirakl.net](https://lowesus-prod.mirakl.net/))."),
        t("Click your name (top right) → **API Key** → **Generate new key** (or **Copy** if you already have one)."),
        t("Copy the portal's address from the browser's address bar, for example `https://lowesus-prod.mirakl.net`, and paste both here."),
      ]}
      after={t("The Home Depot has no open marketplace: it invites drop-ship suppliers, whose portal is on Mirakl too. If your retailer works through Rithum or CommerceHub instead, upload a CSV for now.")}
    >
      <Card title={t("Your marketplace")}>
        <form action={connectMiraklAction} className="space-y-4 text-sm" autoComplete="off">
          <input type="hidden" name="company_id" value={ctx.company.id} />
          <label className="block">
            <span className="font-medium text-gray-800">{t("Marketplace")}</span>
            <select name="marketplace" defaultValue={pre} className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2.5">
              {MIRAKL_MARKETPLACES.map((m) => <option key={m.id} value={m.id}>{t(m.label)}{m.hint ? ` (${t(m.hint)})` : ""}</option>)}
            </select>
          </label>
          <KeyInput name="marketplace_name" label={t("Name of the marketplace (only for “Another”)")} secret={false} optional />
          <KeyInput name="url" label={t("Seller portal address")} secret={false} placeholder="https://lowesus-prod.mirakl.net" minLength={8} />
          <KeyInput name="key" label={t("API key")} />
          <Button>{t("Check and connect")}</Button>
        </form>
      </Card>
    </StoreConnectLayout>
  );
}
