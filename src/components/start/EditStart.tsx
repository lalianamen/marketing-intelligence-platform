"use client";

import { useState, type ReactNode } from "react";
import { useT } from "@/components/I18nProvider";
import type { StartFacts } from "@/lib/start/facts";
import { StartForm } from "./StartForm";

/** What is known about the business, with a way to correct it; the rest of the page waits meanwhile. */
export function EditStart({ facts, hasAi, summary, children, open = false }: { facts: StartFacts; hasAi: boolean; summary: ReactNode; children: ReactNode; open?: boolean }) {
  const t = useT();
  const [edit, setEdit] = useState(open);
  if (edit) return <StartForm saved={facts} hasAi={hasAi} onDone={() => setEdit(false)} />;
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm" data-testid="start-summary">
        <div className="min-w-0 flex-1">{summary}</div>
        <button type="button" onClick={() => setEdit(true)} className="min-h-11 rounded-xl px-4 text-[15px] font-semibold text-gray-800 ring-1 ring-gray-300 hover:bg-gray-50" data-testid="start-edit">{t("Correct")}</button>
      </div>
      {children}
    </>
  );
}
