import type { ReactNode } from "react";
import { getAppContext } from "@/server/appContext";
import { AppNav } from "@/components/AppNav";
import { AccountMenu } from "@/components/AccountMenu";
import { getPool } from "@/server/db";
import { isPlatformAdmin } from "@/server/platformKeys";
import { getT } from "@/server/i18n";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { InstallAppButton } from "@/components/InstallApp";
import { stopPreviewAction } from "./access/actions";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const ctx = await getAppContext();
  const platformAdmin = await isPlatformAdmin(getPool(), ctx.userId);
  const t = await getT();
  return (
    <div className="min-h-screen">
      <header className="border-b border-gray-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-4">
            <a href="/app/companies" className="text-sm font-semibold tracking-wide text-brand-700">MARKETING INTELLIGENCE</a>
            <span className="hidden text-xs text-gray-500 sm:inline" title={t("Workspace")}>{ctx.workspace.name}</span>
          </div>
          <div className="flex items-center gap-4">
            {platformAdmin && <a href="/app/platform" className="text-sm text-gray-600 hover:text-gray-900">{t("Platform setup")}</a>}
            <a href="/app/companies" className="text-sm text-gray-600 hover:text-gray-900">{t("Companies")}</a>
            <LanguageSwitcher />
            <AccountMenu email={ctx.email} name={ctx.profile.name} avatarUrl={ctx.profile.avatarUrl} workspace={ctx.workspace.name} />
          </div>
        </div>
        <div className="mx-auto max-w-7xl px-4 empty:hidden [&:has(>*)]:pb-2">
          <AppNav company={ctx.company ? { name: ctx.company.name } : null} tabs={ctx.tabs} />
        </div>
      </header>
      {ctx.preview && (
        <div className="border-b border-amber-200 bg-amber-50" data-testid="preview-banner">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm text-amber-900">
            <span>{t("You are viewing this company as your client sees it (view only).")}</span>
            <form action={stopPreviewAction}>
              <button className="rounded-lg bg-white px-3 py-1.5 font-medium ring-1 ring-amber-300 hover:bg-amber-100">{t("Back to my view")}</button>
            </form>
          </div>
        </div>
      )}
      <main className="mx-auto max-w-7xl px-4 py-6">{children}</main>
      <footer className="mx-auto flex max-w-7xl flex-wrap gap-x-3 px-4 pb-8 text-xs text-gray-400">
        <span>{t("Phase 1 · early access")}</span>
        <InstallAppButton />
      </footer>
    </div>
  );
}
