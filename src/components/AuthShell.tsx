import type { ReactNode } from "react";
import { LANDING } from "@/lib/landing";
import { getLocale } from "@/server/i18n";
import { Brand } from "./Brand";
import { LanguageSwitcher } from "./LanguageSwitcher";
import { MoneyFlow } from "./landing/MoneyFlow";

/** Sign-in pages: the form, and on wide screens the picture of what the platform shows. */
export async function AuthShell({ title, children, footer }: { title: string; children: ReactNode; footer?: ReactNode }) {
  const { path, copy } = LANDING[await getLocale()];
  return (
    <main className="grid min-h-screen lg:grid-cols-[minmax(28rem,1fr)_1.15fr]">
      <div className="flex flex-col px-5 py-5 sm:px-8">
        <div className="flex items-center justify-between gap-2">
          <a href={path} className="inline-flex min-h-11 items-center text-gray-900"><Brand /></a>
          <LanguageSwitcher className="shrink-0 max-sm:[&>span[aria-hidden]]:hidden" />
        </div>
        <div className="mx-auto my-auto w-full max-w-md py-10">
          <h1 className="mb-6 text-3xl font-extrabold tracking-tight text-gray-900">{title}</h1>
          <div className="rounded-2xl border border-gray-200 bg-white p-6 sm:p-8">{children}</div>
          {footer && <div className="mt-6 text-center text-[15px] text-gray-600">{footer}</div>}
        </div>
      </div>
      <aside className="hidden flex-col justify-center gap-12 bg-ink px-14 py-12 text-on-ink lg:flex">
        <p className="max-w-xl text-balance text-4xl font-extrabold leading-[1.1] tracking-tight xl:text-5xl">{copy.hero.title}</p>
        <MoneyFlow copy={copy.flow} compact />
      </aside>
    </main>
  );
}
