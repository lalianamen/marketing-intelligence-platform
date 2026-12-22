import { redirect } from "next/navigation";
import { getManageContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { Button, Card, EmptyState, Notice } from "@/components/ui";
import { KeyInput, StoreConnectLayout } from "@/components/StoreConnect";
import { connectWooKeysAction, startWooAuthAction } from "../storeActions";
import { getT } from "@/server/i18n";

// WooCommerce: one button. The shop shows its own "Approve" page, then sends us a read-only key
// and brings the owner back here (?success=1&site=host). The other way: paste a key made by hand.
export default async function WooConnectPage({ searchParams }: { searchParams: Promise<{ p?: string; error?: string; success?: string; site?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getManageContext("connections");
  if (!ctx.company) return <EmptyState title={t("Add a company first")}>{t("Add a company first.")}</EmptyState>;
  let notice: React.ReactNode = undefined;
  if (sp.success === "1" && sp.site) {
    const row = (
      await getPool().query<{ id: string }>(
        `select id from public.company_connections where company_id = $1 and provider_id = 'woocommerce' and mode = 'live' and status <> 'disconnected' and external_account_id = $2 order by updated_at desc limit 1`,
        [ctx.company.id, sp.site.slice(0, 253).toLowerCase()],
      )
    ).rows[0];
    if (row) redirect(`/app/connections/${row.id}?setup=1`);
    notice = <Notice tone="amber">{t("Your shop approved the key, but it did not reach us. Please press the button again, or paste a key by hand below.")}</Notice>;
  } else if (sp.success === "0") {
    notice = <Notice tone="amber">{t("The shop did not give access. Press the button again and choose Approve.")}</Notice>;
  }
  return (
    <StoreConnectLayout
      provider="woocommerce"
      t={t}
      title={t("Connect WooCommerce")}
      intro={t("Every paid order of your WordPress shop per day: orders, net sales, refunds and which products sold.")}
      error={sp.error ? t(sp.error, { platform: (sp.p ?? "").slice(0, 60) }) : undefined}
      notice={notice}
      steps={[
        t("Enter your shop's address and press **Connect**."),
        t("Your shop opens its own page: sign in to WordPress as an administrator if asked, then press **Approve**."),
        t("You come back here and the data starts loading. Nothing to copy."),
      ]}
      after={t("The key reads your orders. It writes only when you publish a product from the catalog. You can delete it in WooCommerce → Settings → Advanced → REST API.")}
    >
      <Card title={t("Your shop")}>
        <form action={startWooAuthAction} className="space-y-4 text-sm" autoComplete="off">
          <input type="hidden" name="company_id" value={ctx.company.id} />
          <KeyInput name="url" label={t("Shop address")} secret={false} placeholder="https://myshop.com" minLength={4} />
          <Button>{t("Connect")}</Button>
        </form>
      </Card>
      <details className="rounded-2xl border border-gray-200 bg-white p-4 text-sm">
        <summary className="cursor-pointer font-medium text-gray-800">{t("The button did not work? Paste a key by hand")}</summary>
        <p className="mt-2 text-gray-600">{t("In WordPress: WooCommerce → Settings → Advanced → REST API → Add key. Permissions: Read/Write (Read is enough for numbers only). Copy the Consumer key and Consumer secret.")}</p>
        <form action={connectWooKeysAction} className="mt-4 space-y-4" autoComplete="off">
          <input type="hidden" name="company_id" value={ctx.company.id} />
          <KeyInput name="url" label={t("Shop address")} secret={false} placeholder="https://myshop.com" minLength={4} />
          <KeyInput name="key" label={t("Consumer key")} placeholder="ck_…" />
          <KeyInput name="secret" label={t("Consumer secret")} placeholder="cs_…" />
          <Button>{t("Check and connect")}</Button>
        </form>
      </details>
    </StoreConnectLayout>
  );
}
