import { AuthShell } from "@/components/AuthShell";
import { getT } from "@/server/i18n";
import { Button, Field, Notice } from "@/components/ui";
import { SocialSignIn } from "@/components/auth/SocialSignIn";
import { PasswordField } from "@/components/auth/PasswordField";
import { getAuthOptions } from "@/server/authOptions";
import { signUpAction } from "../auth-actions";

export default async function SignupPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const options = await getAuthOptions();
  return (
    <AuthShell title={t("Create your account")} footer={<>{t("Already have an account?")} <a className="font-medium text-brand-700" href="/login">{t("Log in")}</a></>}>
      {sp.error && <div className="mb-4"><Notice tone="red">{t(sp.error)}</Notice></div>}
      <SocialSignIn options={options} from="/signup" />
      <form action={signUpAction} className="space-y-4">
        <Field label={t("Your name")} name="name" autoComplete="name" />
        <Field label={t("Work email")} name="email" type="email" required autoComplete="username" />
        <PasswordField
          label={t("Password")}
          autoComplete="new-password"
          passwordRules="minlength: 12; required: lower; required: upper; required: digit;"
          hint={t("At least 10 characters, with letters and numbers. Your browser can suggest a strong one and save it.")}
        />
        <Button>{t("Create account")}</Button>
        <p className="text-xs text-gray-500">{t("We will send you an email to confirm your address before you can sign in.")}</p>
      </form>
    </AuthShell>
  );
}
