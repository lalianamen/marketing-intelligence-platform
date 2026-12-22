import { getManageContext } from "@/server/appContext";
import { Button, Card, EmptyState } from "@/components/ui";
import { KeyInput, StoreConnectLayout } from "@/components/StoreConnect";
import { connectShopifyAction } from "../storeActions";
import { getT } from "@/server/i18n";

// Shopify: the store owner's own app from the Dev Dashboard (Client ID + Client secret).
export default async function ShopifyConnectPage({ searchParams }: { searchParams: Promise<{ p?: string; error?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getManageContext("connections");
  if (!ctx.company) return <EmptyState title={t("Add a company first")}>{t("Add a company first.")}</EmptyState>;
  return (
    <StoreConnectLayout
      provider="shopify"
      t={t}
      title={t("Connect Shopify")}
      intro={t("Every order of your Shopify store per day: orders, net sales, refunds, and which products sold (units and money per product).")}
      error={sp.error ? t(sp.error, { platform: (sp.p ?? "").slice(0, 60) }) : undefined}
      steps={[
        t("Open the [Shopify Dev Dashboard](https://dev.shopify.com/dashboard/) with the account that owns the store and press **Create app**. Name it, for example, Marketing Intelligence."),
        t("Open **Versions** → **Create version**. App URL: `https://shopify.dev/apps/default-app-home`. Scopes: `read_orders`, `read_products` (add `read_all_orders` to load orders older than 60 days). To publish products from the catalog, also add `write_products`, `write_inventory`, `read_locations` (and `write_publications`, `read_publications` to show them in your Online Store). Press **Release**."),
        t("Open **Home** → **Install app** and choose your store."),
        t("Open **Settings** and copy the **Client ID** and **Client secret**. Paste them here with your store's address."),
      ]}
      after={t("The app reads your orders. It writes only when you publish a product from the catalog. You can uninstall it in Shopify at any time; the connection stops then.")}
    >
      <Card title={t("Your Shopify store")}>
        <form action={connectShopifyAction} className="space-y-4 text-sm" autoComplete="off">
          <input type="hidden" name="company_id" value={ctx.company.id} />
          <KeyInput name="shop" label={t("Store address")} secret={false} placeholder="my-store.myshopify.com" minLength={3} hint={t("The .myshopify.com address (Shopify admin → Settings → Domains), or the admin link from your browser.")} />
          <KeyInput name="client_id" label={t("Client ID")} secret={false} />
          <KeyInput name="client_secret" label={t("Client secret")} />
          <Button>{t("Check and connect")}</Button>
        </form>
      </Card>
    </StoreConnectLayout>
  );
}
