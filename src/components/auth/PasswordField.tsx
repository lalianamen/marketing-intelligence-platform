"use client";

import { useState } from "react";
import { useT } from "../I18nProvider";

/** Password input with a show/hide toggle. `autoComplete` tells password managers to fill (current-password) or offer a strong one (new-password). */
export function PasswordField({ label, name = "password", autoComplete, hint, passwordRules }: {
  label: string;
  name?: string;
  autoComplete: "current-password" | "new-password";
  hint?: string;
  passwordRules?: string;
}) {
  const [shown, setShown] = useState(false);
  const t = useT();
  return (
    <div>
      <label htmlFor={`f-${name}`} className="text-[15px] font-medium text-gray-800">{label}</label>
      <div className="relative mt-1">
        <input
          id={`f-${name}`}
          name={name}
          type={shown ? "text" : "password"}
          required
          autoComplete={autoComplete}
          minLength={autoComplete === "new-password" ? 10 : undefined}
          // Safari uses this to generate a password that passes our rules.
          {...(passwordRules ? { passwordrules: passwordRules } : {})}
          autoCapitalize="none"
          spellCheck={false}
          className="block w-full min-h-11 rounded-xl border border-gray-300 py-2.5 pl-3.5 pr-20 text-[15px] shadow-sm focus:border-brand-500"
        />
        <button
          type="button"
          onClick={() => setShown((v) => !v)}
          aria-pressed={shown}
          className="absolute inset-y-0 right-0 px-3 text-xs font-medium text-gray-500 hover:text-gray-800"
        >
          {shown ? t("Hide") : t("Show")}
        </button>
      </div>
      {hint && <span className="mt-1 block text-xs text-gray-500">{hint}</span>}
    </div>
  );
}
