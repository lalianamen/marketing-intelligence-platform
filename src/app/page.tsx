import { redirect } from "next/navigation";
import { getUser } from "@/server/supabase/server";
import { LinkButton } from "@/components/ui";
import { getT } from "@/server/i18n";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";

export default async function Home() {
  const { user } = await getUser();
  if (user) redirect("/app");
  const t = await getT();
  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center px-6">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-semibold tracking-wide text-brand-700">MARKETING INTELLIGENCE</p>
        <LanguageSwitcher />
      </div>
      <h1 className="mt-3 text-4xl font-semibold text-gray-900">{t("All your marketing numbers in one clear dashboard.")}</h1>
      <p className="mt-4 text-lg text-gray-600">
        {t("Add your companies, connect your data sources or upload a spreadsheet, and see spend, clicks, leads and results side by side, with each number labelled by source.")}
      </p>
      <div className="mt-8 flex gap-3">
        <LinkButton href="/signup">{t("Create an account")}</LinkButton>
        <LinkButton href="/login" variant="secondary">{t("Log in")}</LinkButton>
      </div>
      <p className="mt-10 text-xs text-gray-500">{t("Phase 1 · early access")} · <a className="underline" href="/privacy">{t("Privacy policy")}</a> · <a className="underline" href="/terms">{t("Terms of service")}</a></p>
    </main>
  );
}
