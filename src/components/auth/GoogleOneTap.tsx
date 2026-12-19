"use client";

import { useEffect } from "react";
import { supabaseBrowser } from "@/lib/supabaseBrowser";

type GoogleId = {
  initialize: (o: Record<string, unknown>) => void;
  prompt: () => void;
  cancel: () => void;
};
declare global {
  interface Window {
    google?: { accounts: { id: GoogleId } };
  }
}

async function sha256Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Google One Tap: the "Continue as …" card in the corner for people already signed in to Google
 * in this browser. One tap signs in (or creates the account) with name, email and photo.
 */
export function GoogleOneTap({ clientId, context }: { clientId: string; context: "signin" | "signup" }) {
  useEffect(() => {
    let gone = false;
    const start = async () => {
      const raw = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(24))));
      const hashed = await sha256Hex(raw);
      if (gone || !window.google) return;
      window.google.accounts.id.initialize({
        client_id: clientId,
        nonce: hashed,
        context,
        ux_mode: "popup",
        itp_support: true,
        use_fedcm_for_prompt: true,
        callback: async (res: { credential?: string }) => {
          if (!res.credential) return;
          const { error } = await supabaseBrowser().auth.signInWithIdToken({ provider: "google", token: res.credential, nonce: raw });
          window.location.assign(error ? "/login?error=" + encodeURIComponent("Sign-in failed. Please try again.") : "/auth/finish");
        },
      });
      window.google.accounts.id.prompt();
    };
    const SRC = "https://accounts.google.com/gsi/client";
    let script = document.querySelector<HTMLScriptElement>(`script[src="${SRC}"]`);
    if (window.google) void start();
    else {
      if (!script) {
        script = document.createElement("script");
        script.src = SRC;
        script.async = true;
        document.head.appendChild(script);
      }
      script.addEventListener("load", () => void start(), { once: true });
    }
    return () => {
      gone = true;
      window.google?.accounts.id.cancel();
    };
  }, [clientId, context]);
  return null;
}
