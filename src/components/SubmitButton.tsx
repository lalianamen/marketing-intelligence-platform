"use client";

import type { ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { useT } from "./I18nProvider";

/** Submit button that disables itself while its form is being sent, so a double click cannot submit twice. */
export function SubmitButton({ children, pendingText, variant = "primary", disabled = false, className }: { children: ReactNode; className?: string; pendingText?: string; variant?: "primary" | "secondary" | "danger"; disabled?: boolean }) {
  const { pending } = useFormStatus();
  const t = useT();
  return (
    <button
      type="submit"
      disabled={pending || disabled}
      aria-busy={pending}
      className={className ?? `inline-flex min-h-11 items-center justify-center rounded-xl px-5 py-2.5 text-[15px] font-semibold disabled:opacity-50 ${
        variant === "danger" ? "bg-red-600 text-white hover:bg-red-700" : variant === "secondary" ? "bg-white text-gray-800 ring-1 ring-gray-300 hover:bg-gray-50" : "bg-brand-600 text-white hover:bg-brand-700"
      }`}
    >
      {pending ? (pendingText ?? t("Working…")) : children}
    </button>
  );
}
