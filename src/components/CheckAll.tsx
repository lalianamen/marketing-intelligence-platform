"use client";

import { useT } from "./I18nProvider";

/** One box that ticks or unticks every checkbox with this name in the same form. */
export function CheckAll({ name }: { name: string }) {
  const t = useT();
  return (
    <input
      type="checkbox"
      aria-label={t("Tick all")}
      className="h-4 w-4"
      onChange={(e) => {
        const form = e.currentTarget.form;
        if (!form) return;
        for (const el of Array.from(form.querySelectorAll<HTMLInputElement>(`input[type=checkbox][name="${name}"]`))) el.checked = e.currentTarget.checked;
      }}
    />
  );
}
