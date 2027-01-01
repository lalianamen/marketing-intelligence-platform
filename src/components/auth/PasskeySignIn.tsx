"use client";

import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabaseBrowser";
import { useT } from "../I18nProvider";

function cancelled(err: unknown): boolean {
  const e = err as { name?: string; code?: string; cause?: { name?: string } } | null;
  return !!e && (e.name === "NotAllowedError" || e.name === "AbortError" || e.cause?.name === "NotAllowedError" || e.code === "ERROR_CEREMONY_ABORTED");
}

/**
 * "Sign in with a passkey" (Face ID, Touch ID, Windows Hello, phone).
 * Also offers saved passkeys right in the email field's autofill (Conditional UI) when the browser supports it.
 */
export function PasskeySignIn() {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stop = false;
    const autofill = async () => {
      const PKC = typeof window !== "undefined" ? window.PublicKeyCredential : undefined;
      if (!PKC?.isConditionalMediationAvailable || !(await PKC.isConditionalMediationAvailable())) return;
      while (!stop) {
        const { data, error } = await supabaseBrowser().auth.signInWithPasskey({ options: { mediation: "conditional" } });
        if (data?.session) {
          window.location.assign("/auth/finish");
          return;
        }
        // The autofill offer outlives the 5-minute challenge: start a fresh one. Anything else ends it quietly.
        if ((error as { code?: string } | null)?.code !== "webauthn_challenge_expired") return;
      }
    };
    void autofill().catch(() => undefined);
    return () => {
      stop = true;
    };
  }, []);

  const click = async () => {
    setBusy(true);
    setError(null);
    try {
      const { data, error } = await supabaseBrowser().auth.signInWithPasskey();
      if (data?.session) {
        window.location.assign("/auth/finish");
        return;
      }
      if (error && !cancelled(error)) setError(t("Couldn't sign in with a passkey. Try again, or use another way below."));
    } catch (e) {
      if (!cancelled(e)) setError(t("Couldn't sign in with a passkey. Try again, or use another way below."));
    }
    setBusy(false);
  };

  return (
    <div>
      <button type="button" onClick={click} disabled={busy} className="min-h-11 flex w-full items-center justify-center gap-3 rounded-xl border border-gray-300 bg-white px-4 py-2.5 text-[15px] font-medium text-gray-800 shadow-sm hover:bg-gray-50 disabled:opacity-60" data-testid="passkey-signin">
        <KeyIcon />
        {busy ? t("Waiting for your device…") : t("Sign in with a passkey")}
      </button>
      {error && <p className="mt-2 text-xs text-red-700">{error}</p>}
    </div>
  );
}

export function KeyIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <circle cx="8" cy="15" r="4" />
      <path d="M10.85 12.15 19 4M18 5l2 2M15 8l2 2" />
    </svg>
  );
}
