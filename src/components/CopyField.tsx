"use client";

import { useState } from "react";
import { useT } from "./I18nProvider";

/** A value to paste somewhere else, with a Copy button. */
export function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  const t = useT();
  return (
    <div className="mt-1.5">
      <span className="block text-xs text-gray-500">{label}</span>
      <div className="mt-0.5 flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-md bg-gray-100 px-2 py-1 text-xs text-gray-900" title={value} data-testid="copy-value">
          {value}
        </code>
        <button
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(value);
            } catch {
              const el = document.createElement("textarea");
              el.value = value;
              document.body.appendChild(el);
              el.select();
              document.execCommand("copy");
              el.remove();
            }
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
          className="shrink-0 rounded-md px-2 py-1 text-xs font-medium text-brand-700 ring-1 ring-gray-300 hover:bg-gray-50"
        >
          {copied ? t("Copied ✓") : t("Copy")}
        </button>
      </div>
    </div>
  );
}
