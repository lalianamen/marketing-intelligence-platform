import { AuthShell } from "@/components/AuthShell";
import { getT } from "@/server/i18n";
import { Button, Field, Notice } from "@/components/ui";
import { signInAction } from "../auth-actions";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string; confirmed?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  return (
    <AuthShell title={t("Log in")} footer={<>{t("No account yet?")} <a className="font-medium text-brand-700" href="/signup">{t("Create one")}</a></>}>
      <form action={signInAction} className="space-y-4">
        {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
        {sp.confirmed && <Notice tone="green">{t("Your email is confirmed. Please log in.")}</Notice>}
        <Field label={t("Email")} name="email" type="email" required autoComplete="email" />
        <Field label={t("Password")} name="password" type="password" required autoComplete="current-password" />
        <Button>{t("Log in")}</Button>
        <p className="text-sm"><a className="text-brand-700" href="/forgot-password">{t("Forgot your password?")}</a></p>
      </form>
    </AuthShell>
  );
}
