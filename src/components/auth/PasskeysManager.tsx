"use client";

import { useCallback, useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabaseBrowser";
import { useT } from "../I18nProvider";
import { KeyIcon } from "./PasskeySignIn";

type Item = { id: string; friendly_name?: string; created_at: string; last_used_at?: string };

/** Account settings: add a passkey (Face ID / Touch ID / Windows Hello / phone) and remove old ones. */
export function PasskeysManager() {
  const t = useT();
  const [items, setItems] = useState<Item[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  const load = useCallback(async () => {
    const { data } = await supabaseBrowser().auth.passkey.list();
    setItems(data ?? []);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const add = async () => {
    setBusy(true);
    setMsg(null);
    const { error } = await supabaseBrowser().auth.registerPasskey();
    const e = error as { name?: string; code?: string } | null;
    if (!error) setMsg({ tone: "ok", text: t("Passkey added. Next time, sign in with one touch.") });
    else if (e?.name !== "NotAllowedError" && e?.code !== "ERROR_CEREMONY_ABORTED") setMsg({ tone: "err", text: t("Couldn't add the passkey. Please try again.") });
    await load();
    setBusy(false);
  };

  const remove = async (id: string) => {
    setBusy(true);
    await supabaseBrowser().auth.passkey.delete({ passkeyId: id });
    await load();
    setBusy(false);
  };

  return (
    <div className="space-y-3 text-sm" data-testid="passkeys">
      <p className="text-gray-600">{t("Sign in with Face ID, Touch ID, Windows Hello or your phone instead of a password.")}</p>
      {items && items.length > 0 && (
        <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200">
          {items.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 px-3 py-2">
              <span className="flex items-center gap-2">
                <KeyIcon />
                <span>
                  <span className="block font-medium text-gray-900">{p.friendly_name || t("Passkey")}</span>
                  <span className="block text-xs text-gray-500">{t("Added {date}", { date: new Date(p.created_at).toLocaleDateString() })}</span>
                </span>
              </span>
              <button type="button" disabled={busy} onClick={() => void remove(p.id)} className="text-xs text-red-700 hover:underline disabled:opacity-50">{t("Remove")}</button>
            </li>
          ))}
        </ul>
      )}
      <button type="button" onClick={add} disabled={busy} className="min-h-11 inline-flex items-center gap-2 rounded-xl border border-gray-300 bg-white px-4 py-2 font-medium text-gray-800 shadow-sm hover:bg-gray-50 disabled:opacity-60 text-[15px]">
        <KeyIcon />
        {t("Add a passkey")}
      </button>
      {msg && <p className={msg.tone === "ok" ? "text-green-700" : "text-red-700"}>{msg.text}</p>}
    </div>
  );
}
