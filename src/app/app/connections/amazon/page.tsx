import { getManageContext } from "@/server/appContext";
import { Button, Card, EmptyState, Notice } from "@/components/ui";
import { KeyInput, StoreConnectLayout } from "@/components/StoreConnect";
import { connectAmazonAction } from "../storeActions";
import { AMAZON_REGIONS } from "@/server/connectors/amazon";
import { getT } from "@/server/i18n";

// Amazon Seller Central: the seller's own SP-API app (private developer): Client ID, Client
// Secret and the refresh token from "Authorize". Several marketplaces: pick one and paste again.
export default async function AmazonConnectPage({ searchParams }: { searchParams: Promise<{ p?: string; error?: string; choose?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getManageContext("connections");
  if (!ctx.company) return <EmptyState title={t("Add a company first")}>{t("Add a company first.")}</EmptyState>;
  let choices: { id: string; name: string }[] = [];
  try {
    const parsed = JSON.parse(sp.choose ?? "[]") as { id?: unknown; name?: unknown }[];
    choices = (Array.isArray(parsed) ? parsed : []).filter((x) => typeof x.id === "string" && /^[A-Z0-9]{8,20}$/.test(x.id) && typeof x.name === "string").slice(0, 30) as { id: string; name: string }[];
  } catch {
    choices = [];
  }
  return (
    <StoreConnectLayout
      provider="amazon_seller"
      t={t}
      title={t("Connect Amazon Seller Central")}
      intro={t("Your Amazon orders per day: orders, sales and which products sold (units and money per SKU). Amazon prepares the order report in the background, so the first numbers appear a few minutes after connecting.")}
      error={sp.error ? t(sp.error, { platform: (sp.p ?? "").slice(0, 60) }) : undefined}
      notice={choices.length > 0 ? <Notice tone="blue">{t("You sell in several Amazon marketplaces. Choose one and paste the keys again; connect the others the same way.")}</Notice> : undefined}
      steps={[
        t("In Seller Central open [Develop Apps](https://sellercentral.amazon.com/sellingpartner/developerconsole) (Apps and Services → Develop Apps) and register as a **Private developer** (your own business only). Role: **Inventory and Order Tracking**. Amazon checks the form, usually within a few days."),
        t("When approved, press **Add new app client**: any name, API type **SP API**, role **Inventory and Order Tracking** → **Save and exit**."),
        t("Next to the app press **View** under LWA credentials and copy the **Client identifier** and **Client secret**."),
        t("Press the arrow next to **Edit App** → **Authorize** → **Authorize app** and copy the **Refresh token** (it starts with Atzr|)."),
      ]}
      after={t("Amazon's order report has no refunds; returns will come with Amazon's finance data in a later step. Amazon Ads (Sponsored Products) is a separate connector, coming next.")}
    >
      <Card title={t("Your Amazon keys")}>
        <form action={connectAmazonAction} className="space-y-4 text-sm" autoComplete="off">
          <input type="hidden" name="company_id" value={ctx.company.id} />
          <label className="block">
            <span className="font-medium text-gray-800">{t("Region")}</span>
            <select name="region" defaultValue="na" className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2.5">
              {Object.entries(AMAZON_REGIONS).map(([id, r]) => <option key={id} value={id}>{t(r.label)}</option>)}
            </select>
          </label>
          {choices.length > 0 && (
            <label className="block">
              <span className="font-medium text-gray-800">{t("Marketplace")}</span>
              <select name="marketplace" required className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2.5">
                {choices.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
          )}
          <KeyInput name="client_id" label={t("Client identifier (Client ID)")} secret={false} placeholder="amzn1.application-oa2-client.…" />
          <KeyInput name="client_secret" label={t("Client secret")} />
          <KeyInput name="refresh_token" label={t("Refresh token")} placeholder="Atzr|…" />
          <Button>{t("Check and connect")}</Button>
        </form>
      </Card>
    </StoreConnectLayout>
  );
}
