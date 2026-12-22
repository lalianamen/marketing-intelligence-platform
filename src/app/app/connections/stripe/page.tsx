import { getManageContext } from "@/server/appContext";
import { Button, Card, EmptyState, Notice } from "@/components/ui";
import { connectStripeAction } from "../../actions";
import { getT } from "@/server/i18n";
import { Rich } from "@/components/Rich";
import { ServiceInfo } from "@/components/ServiceInfo";

// Stripe: the user pastes a restricted key with read-only access to balance
// transactions. Full secret keys are refused. Stored encrypted, never shown again.
export default async function StripeConnectPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getManageContext("connections");
  if (!ctx.company) return <EmptyState title={t("Add a company first")}>{t("Add a company first.")}</EmptyState>;
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <div className="space-y-4 lg:col-span-2">
        <a href="/app/connections/new" className="text-sm text-brand-700 hover:underline">{t("← Add a connector")}</a>
        <h1 className="text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{t("Connect Stripe")}</h1>
        <ServiceInfo id="stripe" t={t} />
        {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
        <Card title={t("Paste your Stripe read-only key")}>
          <form action={connectStripeAction} className="space-y-4 text-sm" data-testid="stripe-form" autoComplete="off">
            <input type="hidden" name="company_id" value={ctx.company.id} />
            <label className="block">
              <span className="font-medium text-gray-800">{t("Restricted key (starts with rk_live_)")}</span>
              <input name="key" type="password" required pattern="rk_(live|test)_[A-Za-z0-9]{10,250}" className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 font-mono" />
              <span className="mt-1 block text-xs text-gray-500">{t("Stored encrypted and never shown again. Delete the key in Stripe at any time to cut access.")}</span>
            </label>
            <Button>{t("Check and connect")}</Button>
          </form>
        </Card>
      </div>
      <Card title={t("How to create the key (1 minute)")}>
        <ol className="list-decimal space-y-2 pl-5 text-sm text-gray-700">
          <li><Rich text={t("Open [Stripe → Developers → API keys](https://dashboard.stripe.com/apikeys).")} /></li>
          <li><Rich text={t("Click **Create restricted key**. When Stripe asks how the key will be used, choose **Powering an integration you built** and click **Continue** (this option shows the list of permissions).")} /></li>
          <li><Rich text={t("Name it e.g. `marketing-platform`. In the list of permissions find **Balance** and set it to **Read**. Leave everything else as **None**.")} /></li>
          <li><Rich text={t("Click **Create key**, then **Copy** and paste it here.")} /></li>
        </ol>
        <div className="mt-4 space-y-1 text-xs text-gray-500">
          <p>{t("A read-only key can only see money movements — it cannot charge, refund or change anything. Please do not use your secret key (sk_…); the platform refuses it.")}</p>
          <p>{t("Stripe keeps full history, so you can load past months too.")}</p>
        </div>
      </Card>
    </div>
  );
}
