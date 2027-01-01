import type { ReactNode } from "react";
import { getAppContext } from "@/server/appContext";
import { AppLink } from "@/components/AppLink";
import { BrandMark } from "@/components/Brand";
import { AppNav } from "@/components/AppNav";
import { AccountMenu } from "@/components/AccountMenu";
import { getPool } from "@/server/db";
import { isPlatformAdmin } from "@/server/platformKeys";
import { getT } from "@/server/i18n";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { InstallAppButton } from "@/components/InstallApp";
import { cookies } from "next/headers";
import { anyLeads } from "@/server/leads";
import { waitingCount } from "@/server/today";
import { MENU_COOKIE, sellsOnline } from "@/lib/tabs";
import { stopPreviewAction } from "./access/actions";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const ctx = await getAppContext();
  const platformAdmin = await isPlatformAdmin(getPool(), ctx.userId);
  const leads = !ctx.company || !sellsOnline(ctx.company.business_type) || (await anyLeads(getPool(), ctx.company.id));
  const waiting = ctx.company && ctx.access === "manage" && ctx.tabs.includes("leads") ? await waitingCount(getPool(), ctx.company.id) : 0;
  const fullMenu = (await cookies()).get(MENU_COOKIE)?.value === "full";
  const t = await getT();
  return (
    <div className="app-shell min-h-screen">
      <header className="border-b border-gray-200 bg-white">
        <div className="mx-auto flex max-w-[90rem] items-center justify-between gap-3 px-4 py-3">
          <AppLink href="/app/companies" className="flex items-center gap-2.5" title={`${t("Workspace")}: ${ctx.workspace.name}`}>
            <BrandMark />
            <span className="hidden text-[17px] font-bold tracking-tight text-gray-900 sm:inline">Marketing Intelligence</span>
          </AppLink>
          <div className="flex items-center gap-2 sm:gap-3">
            {platformAdmin && <AppLink href="/app/platform" className="hidden rounded-xl px-3 py-2 text-sm font-medium text-gray-600 hover:bg-gray-100 hover:text-gray-900 sm:inline-flex">{t("Platform setup")}</AppLink>}
            <AppLink href="/app/guide" className="hidden rounded-xl px-3 py-2 text-sm font-medium text-gray-600 hover:bg-gray-100 hover:text-gray-900 sm:inline-flex">{t("Guide and prices")}</AppLink>
            <AppLink href="/app/companies" className="hidden rounded-xl px-3 py-2 text-sm font-medium text-gray-600 hover:bg-gray-100 hover:text-gray-900 sm:inline-flex">{t("All companies")}</AppLink>
            <LanguageSwitcher />
            <AccountMenu email={ctx.email} name={ctx.profile.name} avatarUrl={ctx.profile.avatarUrl} workspace={ctx.workspace.name} platformAdmin={platformAdmin} />
          </div>
        </div>
      </header>
      {ctx.preview && (
        <div className="border-b border-amber-200 bg-amber-50" data-testid="preview-banner">
          <div className="mx-auto flex max-w-[90rem] flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm text-amber-900">
            <span>{t("You are viewing this company as your client sees it (view only).")}</span>
            <form action={stopPreviewAction}>
              <button className="inline-flex items-center justify-center min-h-11 rounded-xl bg-white px-4 py-2 font-medium ring-1 ring-amber-300 hover:bg-amber-100 text-[15px]">{t("Back to my view")}</button>
            </form>
          </div>
        </div>
      )}
      <div className="mx-auto flex max-w-[90rem] flex-col px-4 lg:flex-row lg:gap-8 lg:py-6">
        <AppNav company={ctx.company ? { name: ctx.company.name } : null} tabs={ctx.tabs} products={ctx.company?.business_type === "ecommerce"} leads={leads} manage={ctx.access === "manage"} waiting={waiting} full={fullMenu} />
        <div className="min-w-0 flex-1">
          <main className="pb-6 pt-2 lg:pt-0">{children}</main>
          <footer className="flex flex-wrap gap-x-3 pb-28 lg:pb-8 text-xs text-gray-400">
            <span>{t("Phase 1 · early access")}</span>
            <InstallAppButton />
          </footer>
        </div>
      </div>
    </div>
  );
}
