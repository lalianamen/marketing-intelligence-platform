import { getManageContext } from "@/server/appContext";
import { Button, Card, EmptyState } from "@/components/ui";
import { KeyInput, StoreConnectLayout } from "@/components/StoreConnect";
import { connectWalmartAction } from "../storeActions";
import { getT } from "@/server/i18n";

// Walmart Marketplace: the seller's own Client ID and Client Secret from Seller Center.
export default async function WalmartConnectPage({ searchParams }: { searchParams: Promise<{ p?: string; error?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getManageContext("connections");
  if (!ctx.company) return <EmptyState title={t("Add a company first")}>{t("Add a company first.")}</EmptyState>;
  return (
    <StoreConnectLayout
      provider="walmart_seller"
      t={t}
      title={t("Connect Walmart Marketplace")}
      intro={t("Your Walmart.com orders per day: orders, net sales, refunds and which products sold. Walmart keeps orders in its API for 180 days.")}
      error={sp.error ? t(sp.error, { platform: (sp.p ?? "").slice(0, 60) }) : undefined}
      steps={[
        t("Sign in to [Seller Center](https://seller.walmart.com/) as the account admin."),
        t("Open [API Key Management](https://seller.walmart.com/api-key). It opens the Walmart Developer Portal."),
        t("Under **Production Keys**, copy the **Client ID** and **Client Secret** (press the lock to show the secret). Paste them here."),
      ]}
      after={t("Safer: in the Developer Portal you can add a separate key with **Orders: View only** and paste that one instead.")}
    >
      <Card title={t("Your Walmart keys")}>
        <form action={connectWalmartAction} className="space-y-4 text-sm" autoComplete="off">
          <input type="hidden" name="company_id" value={ctx.company.id} />
          <KeyInput name="client_id" label={t("Client ID")} secret={false} />
          <KeyInput name="client_secret" label={t("Client Secret")} />
          <Button>{t("Check and connect")}</Button>
        </form>
      </Card>
    </StoreConnectLayout>
  );
}
