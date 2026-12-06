import type { ReactNode } from "react";

/** Public page shell for the privacy policy and terms (no sign-in needed). */
export function LegalPage({ title, updated, children }: { title: string; updated: string; children: ReactNode }) {
  return (
    <main className="mx-auto max-w-3xl px-6 py-12 text-gray-800">
      <a href="/" className="text-sm font-semibold tracking-wide text-brand-700">MARKETING INTELLIGENCE</a>
      <h1 className="mt-4 text-3xl font-semibold text-gray-900">{title}</h1>
      <p className="mt-1 text-sm text-gray-500">Last updated: {updated}</p>
      <div className="mt-8 space-y-6 text-sm leading-6 [&_h2]:mt-8 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-gray-900 [&_li]:ml-5 [&_li]:list-disc">
        {children}
      </div>
      <p className="mt-12 text-xs text-gray-500"><a className="underline" href="/privacy">Privacy policy</a> · <a className="underline" href="/terms">Terms of service</a></p>
    </main>
  );
}

/** Contact address shown on the legal pages (server env SUPPORT_EMAIL). */
export function supportEmail(): string | null {
  const e = (process.env.SUPPORT_EMAIL ?? "").trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : null;
}
