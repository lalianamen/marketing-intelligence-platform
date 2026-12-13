import { redirect } from "next/navigation";
import { AuthShell } from "@/components/AuthShell";
import { getT } from "@/server/i18n";
import { Button, Field, Notice } from "@/components/ui";
import { getUser } from "@/server/supabase/server";
import { resetPasswordAction } from "../auth-actions";

export default async function Reset({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const sp = await searchParams;
  const { user } = await getUser();
  if (!user) redirect("/forgot-password");
  const t = await getT();
  return (
    <AuthShell title={t("Choose a new password")}>
      <form action={resetPasswordAction} className="space-y-4">
        {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
        <Field label={t("New password")} name="password" type="password" required autoComplete="new-password" hint={t("At least 10 characters, with letters and numbers.")} />
        <Button>{t("Save new password")}</Button>
      </form>
    </AuthShell>
  );
}
