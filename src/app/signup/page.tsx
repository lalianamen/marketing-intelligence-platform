import { AuthShell } from "@/components/AuthShell";
import { getT } from "@/server/i18n";
import { Button, Field, Notice } from "@/components/ui";
import { signUpAction } from "../auth-actions";

export default async function SignupPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  return (
    <AuthShell title={t("Create your account")} footer={<>{t("Already have an account?")} <a className="font-medium text-brand-700" href="/login">{t("Log in")}</a></>}>
      <form action={signUpAction} className="space-y-4">
        {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
        <Field label={t("Work email")} name="email" type="email" required autoComplete="email" />
        <Field label={t("Password")} name="password" type="password" required autoComplete="new-password" hint={t("At least 10 characters, with letters and numbers.")} />
        <Button>{t("Create account")}</Button>
        <p className="text-xs text-gray-500">{t("We will send you an email to confirm your address before you can sign in.")}</p>
      </form>
    </AuthShell>
  );
}
