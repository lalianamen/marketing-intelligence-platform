"use client";

import { useRef, useState } from "react";
import { useT } from "./I18nProvider";
import type { Ga4Group } from "@/lib/ga4Catalog";
import { columnCatalog } from "@/lib/columnCatalog";
import { SubmitButton } from "./SubmitButton";

/**
 * Choose a connector's columns (GA4, Search Console…) as a draft — a whole group with its switch or single fields
 * with their boxes; nothing changes until Save.
 * After the first load, Save asks for confirmation, because a real change
 * deletes the connector's data and loads the last 30 days again.
 */
export function Ga4GroupPicker({
  action,
  connectionId,
  groups,
  saved,
  canManage,
  reloadOnSave,
  unlimited = false,
  provider = "ga4",
}: {
  action: (form: FormData) => Promise<void>;
  connectionId: string;
  groups: Ga4Group[];
  saved: string[];
  canManage: boolean;
  reloadOnSave: boolean;
  /** Full data (GA4 BigQuery export) is on: no GA4 Data API limit on columns. */
  unlimited?: boolean;
  /** Which column catalog (see lib/columnCatalog). */
  provider?: string;
}) {
  const cat = columnCatalog(provider)!;
  const sanitize = cat.sanitize;
  const t = useT();
  const problemOf = (sel: string[]) => {
    const p = unlimited ? null : cat.problem(sel);
    return p ? t(p) : null;
  };
  const [draft, setDraft] = useState<string[]>(saved);
  const dialog = useRef<HTMLDialogElement>(null);
  const added = draft.filter((g) => !saved.includes(g));
  const removed = saved.filter((g) => !draft.includes(g));
  const dirty = added.length + removed.length > 0;
  const fields = cat.fields(draft);
  const toggleField = (name: string) => setDraft((d) => sanitize(d.includes(name) ? d.filter((x) => x !== name) : [...d, name]));
  const groupNames = (g: Ga4Group) => [...g.dimensions, ...g.metrics].map((f) => f.name);
  const toggleGroup = (g: Ga4Group, allOn: boolean) =>
    setDraft((d) => sanitize(allOn ? d.filter((x) => !groupNames(g).includes(x)) : [...d, ...groupNames(g)]));

  return (
    <form action={action} data-testid="ga4-picker">
      <input type="hidden" name="connection_id" value={connectionId} />
      {draft.map((f) => <input key={f} type="hidden" name="field" value={f} />)}

      <div className="mt-4 grid gap-4 md:grid-cols-2">
        {groups.map((g) => {
          const names = groupNames(g);
          const onCount = g.core ? names.length : names.filter((n) => draft.includes(n)).length;
          const allOn = onCount === names.length;
          const missing = names.filter((n) => !draft.includes(n));
          const groupBlocked = !g.core && !allOn ? problemOf([...draft, ...missing]) : null;
          const pending = names.some((n) => added.includes(n) || removed.includes(n));
          return (
            <section key={g.id} className={`rounded-lg border p-3 ${onCount > 0 ? "border-green-200 bg-green-50/40" : "border-gray-100"} ${pending ? "ring-2 ring-amber-300" : ""}`} data-testid={`ga4-report-${g.id}`}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-gray-900">{t(g.title)}</h3>
                  <p className="text-xs text-gray-600">{t(g.summary)}</p>
                </div>
                {g.core ? (
                  <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-800">{t("always on")}</span>
                ) : canManage ? (
                  <div className="flex shrink-0 items-center gap-2">
                    {onCount > 0 && !allOn && <span className="text-xs text-gray-600">{t("{n} of {total}", { n: onCount, total: names.length })}</span>}
                    <button
                      type="button"
                      role="switch"
                      aria-checked={allOn}
                      aria-label={t(g.title)}
                      title={groupBlocked ?? (allOn ? t("Remove the whole group") : t("Add the whole group"))}
                      disabled={Boolean(groupBlocked)}
                      onClick={() => toggleGroup(g, allOn)}
                      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition disabled:opacity-40 ${allOn ? "bg-green-600" : onCount > 0 ? "bg-green-300" : "bg-gray-300"}`}
                    >
                      <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition ${allOn ? "translate-x-5" : onCount > 0 ? "translate-x-3" : "translate-x-0.5"}`} />
                    </button>
                  </div>
                ) : (
                  <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-700">{t("{n} of {total}", { n: onCount, total: names.length })}</span>
                )}
              </div>
              {g.note && <p className="mt-1 text-xs text-amber-800">{t(g.note)}</p>}
              <ul className="mt-2 space-y-1 text-xs">
                {[...g.dimensions, ...g.metrics].map((f) => {
                  const on = Boolean(g.core) || draft.includes(f.name);
                  const blocked = !on ? problemOf([...draft, f.name]) : null;
                  const change = added.includes(f.name) ? t("will be added") : removed.includes(f.name) ? t("will be removed") : null;
                  return (
                    <li key={f.name}>
                      <label className={`flex items-start gap-2 ${g.core || !canManage || blocked ? "" : "cursor-pointer"}`} title={blocked ?? undefined}>
                        <input
                          type="checkbox"
                          className="mt-0.5"
                          checked={on}
                          disabled={Boolean(g.core) || !canManage || Boolean(blocked)}
                          onChange={() => toggleField(f.name)}
                          aria-label={f.name}
                        />
                        <code className={`shrink-0 font-mono ${on ? "text-gray-900" : "text-gray-500"}`}>{f.name}</code>
                        <span className="text-gray-600">
                          {t(f.description)}
                          {change && <span className="ml-1 font-medium text-amber-800">({change})</span>}
                          {blocked && <span className="ml-1 text-gray-500">{t("(limit reached)")}</span>}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>

      {canManage && (
        <div className="sticky bottom-16 mt-4 lg:bottom-0 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-200 bg-white/95 p-3 text-sm shadow-sm" data-testid="ga4-picker-bar">
          <p className="text-gray-700">
            {cat.maxBreakdowns !== undefined
              ? t("{n} of {max} breakdowns", { n: fields.dimensions.length - 1, max: cat.maxBreakdowns })
              : unlimited || cat.maxDimensions === null
              ? t("{d} breakdowns · {m} numbers", { d: fields.dimensions.length, m: fields.metrics.length }) + (unlimited ? ` ${t("(no limit with full data)")}` : "")
              : t("{d} of {dmax} breakdowns · {m} of {mmax} numbers", { d: fields.dimensions.length, dmax: cat.maxDimensions, m: fields.metrics.length, mmax: cat.maxMetrics ?? "" })}
            {dirty ? (
              <span className="ml-2 font-medium text-amber-800">
                {t("Unsaved changes")}{added.length ? ` · ${t("add:")} ${added.join(", ")}` : ""}{removed.length ? ` · ${t("remove:")} ${removed.join(", ")}` : ""}
              </span>
            ) : (
              <span className="ml-2 text-gray-500">{t("No changes")}</span>
            )}
          </p>
          <div className="flex gap-2">
            <button type="button" disabled={!dirty} onClick={() => setDraft(saved)} className="rounded-lg px-3.5 py-2 font-medium text-gray-700 ring-1 ring-gray-300 hover:bg-gray-50 disabled:opacity-40">
              {t("Undo changes")}
            </button>
            {reloadOnSave ? (
              <button type="button" disabled={!dirty} onClick={() => dialog.current?.showModal()} className="rounded-lg bg-gray-900 px-3.5 py-2 font-medium text-white hover:bg-gray-800 disabled:opacity-40">
                {t("Save and reload…")}
              </button>
            ) : (
              <SubmitButton pendingText={t("Saving…")} disabled={!dirty}>{t("Save")}</SubmitButton>
            )}
          </div>
        </div>
      )}

      {reloadOnSave && (
        <dialog ref={dialog} className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-xl p-0 shadow-xl backdrop:bg-black/40">
          <div className="space-y-4 p-6">
            <h2 className="text-lg font-semibold text-gray-900">{t("Save the new set of data and reload?")}</h2>
            <div className="space-y-1 rounded-lg border border-gray-200 bg-gray-50 p-3 text-sm text-gray-800">
              {added.length > 0 && <p>{t("Add:")} {added.join(", ")}</p>}
              {removed.length > 0 && <p>{t("Remove:")} {removed.join(", ")}</p>}
            </div>
            <div className="space-y-1 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">
              <p>{t("The whole current table of this connector will be deleted — from the database and from the table, including the dashboard numbers.")}</p>
              <p>{t("A new load then starts from scratch with the new set of columns, for the last 30 days only.")}</p>
              <p>{t("Loading the new table takes time. Until it finishes, the table and the dashboard show only the days loaded so far. Older days can be added afterwards with Load history.")}</p>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => dialog.current?.close()} className="rounded-lg px-3.5 py-2 text-sm font-medium text-gray-700 ring-1 ring-gray-300 hover:bg-gray-50">
                {t("Cancel")}
              </button>
              <SubmitButton pendingText={t("Restarting…")} variant="danger">{t("Delete table and reload")}</SubmitButton>
            </div>
          </div>
        </dialog>
      )}
    </form>
  );
}
