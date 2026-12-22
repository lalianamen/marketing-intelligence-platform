import type { ReactNode } from "react";
import { Card, Notice } from "@/components/ui";
import { Rich } from "@/components/Rich";
import { ServiceInfo } from "@/components/ServiceInfo";

// Shared layout of the store and marketplace connect pages: what you get, the form, and the
// steps to get the keys (each with a direct link). Texts arrive already translated.
export function StoreConnectLayout({ provider, title, intro, error, notice, children, steps, after, t }: {
  /** Connector id: its explanation and price are shown under the title. */
  provider: string;
  title: string;
  intro: string;
  error?: string;
  notice?: ReactNode;
  children: ReactNode;
  steps: string[];
  after?: string;
  t: (s: string) => string;
}) {
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <div className="space-y-4 lg:col-span-2">
        <a href="/app/connections/new" className="text-sm text-brand-700 hover:underline">{t("← Add a connector")}</a>
        <h1 className="text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{title}</h1>
        <p className="text-sm text-gray-600">{intro}</p>
        <ServiceInfo id={provider} t={t} />
        {error && <Notice tone="red">{error}</Notice>}
        {notice}
        {children}
        <p className="text-xs text-gray-500">{t("We read orders and products only: never your buyers' names, addresses, emails or phones. Keys are stored encrypted and never shown again.")}</p>
      </div>
      <Card title={t("How to get the keys (once)")}>
        <ol className="list-decimal space-y-2 pl-5 text-sm text-gray-700">
          {steps.map((s, i) => <li key={i}><Rich text={s} /></li>)}
        </ol>
        {after && <p className="mt-4 text-xs text-gray-500"><Rich text={after} /></p>}
      </Card>
    </div>
  );
}

export function KeyInput({ name, label, hint, secret = true, placeholder, minLength = 10, optional = false }: { name: string; label: string; hint?: string; secret?: boolean; placeholder?: string; minLength?: number; optional?: boolean }) {
  return (
    <label className="block">
      <span className="font-medium text-gray-800">{label}</span>
      <input name={name} type={secret ? "password" : "text"} required={!optional} minLength={optional ? undefined : minLength} placeholder={placeholder} autoComplete="off" spellCheck={false} className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2.5 font-mono" />
      {hint && <span className="mt-1 block text-xs text-gray-500">{hint}</span>}
    </label>
  );
}
