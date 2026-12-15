import { AuthShell } from "@/components/AuthShell";
import { getT } from "@/server/i18n";
import { Button, Field, Notice } from "@/components/ui";
import { SocialSignIn } from "@/components/auth/SocialSignIn";
import { PasswordField } from "@/components/auth/PasswordField";
import { getAuthOptions } from "@/server/authOptions";
import { signInAction } from "../auth-actions";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string; confirmed?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const options = await getAuthOptions();
  return (
    <AuthShell title={t("Log in")} footer={<>{t("No account yet?")} <a className="font-medium text-brand-700" href="/signup">{t("Create one")}</a></>}>
      {sp.error && <div className="mb-4"><Notice tone="red">{t(sp.error)}</Notice></div>}
      {sp.confirmed && <div className="mb-4"><Notice tone="green">{t("Your email is confirmed. Please log in.")}</Notice></div>}
      <SocialSignIn options={options} from="/login" />
      <form action={signInAction} className="space-y-4">
        {/* "username webauthn": password managers fill the saved login, and saved passkeys appear in the same list. */}
        <Field label={t("Email")} name="email" type="email" required autoComplete={options.passkeys ? "username webauthn" : "username"} />
        <PasswordField label={t("Password")} autoComplete="current-password" />
        <Button>{t("Log in")}</Button>
        <p className="text-sm"><a className="text-brand-700" href="/forgot-password">{t("Forgot your password?")}</a></p>
      </form>
    </AuthShell>
  );
}
