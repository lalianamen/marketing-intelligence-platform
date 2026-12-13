import { AuthShell } from "@/components/AuthShell";
import { getT } from "@/server/i18n";
import { Button, Notice } from "@/components/ui";
import { resendConfirmationAction } from "../auth-actions";

export default async function CheckEmail({ searchParams }: { searchParams: Promise<{ email?: string; resent?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  return (
    <AuthShell title={t("Check your email")}>
      <div className="space-y-4 text-sm text-gray-700">
        <p>{t("We sent a confirmation link")}{sp.email ? <> {t("to")} <strong>{sp.email}</strong></> : null}. {t("Open it to activate your account.")}</p>
        {/127\.0\.0\.1|localhost/.test(process.env.APP_URL ?? "") ? (
          <p className="text-gray-500">{t("Local development: emails are captured by Mailpit at http://127.0.0.1:54324 (nothing is actually sent).")}</p>
        ) : (
          <p className="text-gray-500">{t("Didn't get it? Check your Spam or Promotions folder. Open the link in this same browser.")}</p>
        )}
        {sp.resent && <Notice tone="green">{t("If the address is registered, a new link is on its way.")}</Notice>}
        {sp.email && (
          <form action={resendConfirmationAction}>
            <input type="hidden" name="email" value={sp.email} />
            <Button variant="secondary">{t("Send the link again")}</Button>
          </form>
        )}
      </div>
    </AuthShell>
  );
}
