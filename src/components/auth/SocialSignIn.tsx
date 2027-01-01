import type { ReactNode } from "react";
import type { AuthOptions } from "@/server/authOptions";
import { getT } from "@/server/i18n";
import { oauthSignInAction } from "@/app/auth-actions";
import { PasskeySignIn } from "./PasskeySignIn";
import { GoogleOneTap } from "./GoogleOneTap";

function GoogleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden>
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}
function MicrosoftIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 21 21" aria-hidden>
      <path fill="#F25022" d="M1 1h9v9H1z" /><path fill="#7FBA00" d="M11 1h9v9h-9z" /><path fill="#00A4EF" d="M1 11h9v9H1z" /><path fill="#FFB900" d="M11 11h9v9h-9z" />
    </svg>
  );
}
function AppleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M16.37 12.6c-.02-2.3 1.88-3.4 1.96-3.46-1.07-1.56-2.73-1.77-3.32-1.8-1.41-.14-2.76.83-3.47.83-.72 0-1.82-.81-2.99-.79-1.54.02-2.96.9-3.75 2.27-1.6 2.78-.41 6.89 1.15 9.14.76 1.1 1.67 2.34 2.86 2.3 1.15-.05 1.58-.74 2.97-.74 1.38 0 1.77.74 2.98.72 1.24-.02 2.02-1.12 2.77-2.23.87-1.28 1.23-2.52 1.25-2.58-.03-.01-2.39-.92-2.41-3.66zM14.1 5.86c.63-.77 1.06-1.83.94-2.9-.91.04-2.02.61-2.67 1.37-.58.67-1.1 1.76-.96 2.8 1.02.08 2.06-.52 2.69-1.27z" />
    </svg>
  );
}

function ProviderButton({ provider, from, icon, label }: { provider: string; from: string; icon: ReactNode; label: string }) {
  return (
    <form action={oauthSignInAction}>
      <input type="hidden" name="provider" value={provider} />
      <input type="hidden" name="from" value={from} />
      <button className="min-h-11 flex w-full items-center justify-center gap-3 rounded-xl border border-gray-300 bg-white px-4 py-2.5 text-[15px] font-medium text-gray-800 shadow-sm hover:bg-gray-50" data-testid={`oauth-${provider}`}>
        {icon}
        {label}
      </button>
    </form>
  );
}

/** One-click sign-in block above the email form. Shows only the methods switched on in Supabase. */
export async function SocialSignIn({ options, from }: { options: AuthOptions; from: "/login" | "/signup" }) {
  const t = await getT();
  const any = options.google || options.azure || options.apple || (options.passkeys && from === "/login");
  if (!any) return null;
  return (
    <div className="mb-6">
      <div className="space-y-2.5">
        {options.google && <ProviderButton provider="google" from={from} icon={<GoogleIcon />} label={t("Continue with Google")} />}
        {options.azure && <ProviderButton provider="azure" from={from} icon={<MicrosoftIcon />} label={t("Continue with Microsoft")} />}
        {options.apple && <ProviderButton provider="apple" from={from} icon={<AppleIcon />} label={t("Continue with Apple")} />}
        {options.passkeys && from === "/login" && <PasskeySignIn />}
      </div>
      {options.oneTapClientId && <GoogleOneTap clientId={options.oneTapClientId} context={from === "/signup" ? "signup" : "signin"} />}
      <div className="mt-6 flex items-center gap-3 text-xs text-gray-500">
        <span className="h-px flex-1 bg-gray-200" />
        {t("or with email")}
        <span className="h-px flex-1 bg-gray-200" />
      </div>
    </div>
  );
}
