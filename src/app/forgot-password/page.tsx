import { AuthShell } from "@/components/AuthShell";
import { getT } from "@/server/i18n";
import { Button, Field, Notice } from "@/components/ui";
import { forgotPasswordAction } from "../auth-actions";

export default async function Forgot({ searchParams }: { searchParams: Promise<{ sent?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  return (
    <AuthShell title={t("Reset your password")} footer={<a className="text-brand-700" href="/login">{t("Back to log in")}</a>}>
      <form action={forgotPasswordAction} className="space-y-4">
        {sp.sent && <Notice tone="green">{t("If an account exists for that email, we sent a reset link.")}</Notice>}
        <Field label={t("Email")} name="email" type="email" required autoComplete="email" />
        <Button>{t("Send reset link")}</Button>
      </form>
    </AuthShell>
  );
}
