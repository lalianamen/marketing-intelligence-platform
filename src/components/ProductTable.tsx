"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useT } from "./I18nProvider";
import { ATTR, BASE_LABEL, tableCsv, type BaseColumn, type TableRow } from "@/lib/catalogTable";
import { CSV_COLUMNS } from "@/lib/catalog";

// The product table: edit any cell, add rows and columns, save all changes at once, download as
// CSV. Column headers say which marketplaces take the column; a red cell is a value a marketplace
// needs before it can publish that product.

type SaveResult = { saved: number; problems: { row: number; message: string }[] };

const WIDE = new Set(["title", "description", "images"]);

export function ProductTable(props: {
  rows: TableRow[];
  attrs: string[];
  suggested: string[];
  usedBy: Record<string, string[]>;
  missing: Record<string, string[]>;
  canEdit: boolean;
  save: (json: string) => Promise<SaveResult>;
}) {
  const t = useT();
  const router = useRouter();
  const [rows, setRows] = useState<TableRow[]>(props.rows);
  const [attrs, setAttrs] = useState<string[]>(props.attrs);
  const [dirty, setDirty] = useState<Set<number>>(new Set());
  const [message, setMessage] = useState<{ tone: "green" | "red"; text: string } | null>(null);
  const [pending, start] = useTransition();
  const [newCol, setNewCol] = useState("");

  const columns = useMemo(() => [...CSV_COLUMNS.map((c) => ({ key: c as string, label: t(BASE_LABEL[c as BaseColumn]) })), ...attrs.map((a) => ({ key: ATTR + a, label: a }))], [attrs, t]);

  const setCell = (i: number, key: string, v: string) => {
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, cells: { ...r.cells, [key]: v } } : r)));
    setDirty((d) => new Set(d).add(i));
  };

  const addColumn = (name: string) => {
    const n = name.trim().slice(0, 100);
    if (!n || attrs.some((a) => a.toLowerCase() === n.toLowerCase())) return;
    setAttrs((a) => [...a, n]);
    setNewCol("");
  };

  const addRow = () => {
    setRows((rs) => [...rs, { id: "", cells: { condition: "new", currency: "USD", quantity: "0" } }]);
    setDirty((d) => new Set(d).add(rows.length));
  };

  const download = () => {
    const blob = new Blob([tableCsv(rows, attrs)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "products.csv";
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const onSave = () => {
    const idx = [...dirty].sort((a, b) => a - b);
    const payload = idx.map((i) => rows[i]!).filter((r) => r.id || Object.values(r.cells).some((v) => v.trim() && !["new", "USD", "0"].includes(v)));
    if (!payload.length) return;
    start(async () => {
      const r = await props.save(JSON.stringify(payload));
      if (r.problems.length) {
        const list = r.problems.slice(0, 5).map((p) => `${payload[p.row]?.cells.sku || t("new row")}: ${t(p.message)}`).join(" · ");
        setMessage({ tone: "red", text: `${t("Saved {n}. Not saved:", { n: r.saved })} ${list}` });
        const bad = new Set(r.problems.map((p) => idx[p.row]!));
        setDirty(bad);
      } else {
        setMessage({ tone: "green", text: t("Saved {n}.", { n: r.saved }) });
        setDirty(new Set());
      }
      router.refresh();
    });
  };

  const missingCount = Object.keys(props.missing).length;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {props.canEdit && (
          <>
            <button type="button" onClick={onSave} disabled={pending || dirty.size === 0} className="inline-flex items-center justify-center min-h-11 rounded-xl bg-brand-600 px-4 text-[15px] font-semibold text-white hover:bg-brand-700 disabled:opacity-50">
              {pending ? t("Saving…") : dirty.size ? t("Save changes ({n})", { n: dirty.size }) : t("No changes")}
            </button>
            <button type="button" onClick={addRow} className="inline-flex items-center justify-center min-h-11 rounded-xl border border-gray-300 bg-white px-4 text-[15px] font-medium text-gray-800 hover:bg-gray-50">{t("+ Product")}</button>
            <form
              className="flex gap-1"
              onSubmit={(e) => {
                e.preventDefault();
                addColumn(newCol);
              }}
            >
              <input value={newCol} onChange={(e) => setNewCol(e.target.value)} placeholder={t("New column, e.g. Color")} maxLength={100} className="min-h-10 w-48 rounded-lg border border-gray-300 px-3 text-sm" />
              <button className="inline-flex items-center justify-center min-h-11 rounded-xl border border-gray-300 bg-white px-4 text-[15px] font-medium text-gray-800 hover:bg-gray-50">{t("+ Column")}</button>
            </form>
          </>
        )}
        <button type="button" onClick={download} className="inline-flex items-center justify-center min-h-11 rounded-xl border border-gray-300 bg-white px-4 text-[15px] font-medium text-gray-800 hover:bg-gray-50">{t("Download CSV")}</button>
      </div>
      {message && <p className={`rounded-lg px-3 py-2 text-sm ${message.tone === "green" ? "bg-green-50 text-green-800" : "bg-red-50 text-red-800"}`}>{message.text}</p>}
      {props.suggested.filter((s) => !attrs.some((a) => a.toLowerCase() === s.toLowerCase())).length > 0 && props.canEdit && (
        <div className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {t("Marketplaces ask for these fields. Add them as columns:")}{" "}
          {props.suggested
            .filter((s) => !attrs.some((a) => a.toLowerCase() === s.toLowerCase()))
            .map((s) => (
              <button key={s} type="button" onClick={() => addColumn(s)} className="mr-1 mt-1 rounded-full border border-amber-300 bg-white px-2 py-0.5 text-xs font-medium hover:bg-amber-100">+ {s}</button>
            ))}
        </div>
      )}
      {missingCount > 0 && <p className="text-sm text-red-700">{t("Red cells: a marketplace needs this value before it can publish the product ({n}).", { n: missingCount })}</p>}
      <div className="max-h-[70vh] overflow-auto rounded-xl border border-gray-200 bg-white">
        <table className="border-collapse text-sm" data-testid="product-table">
          <thead className="sticky top-0 z-10 bg-gray-50 text-left text-xs text-gray-600">
            <tr>
              {columns.map((c, ci) => (
                <th key={c.key} className={`border-b border-r border-gray-200 px-2 py-1.5 align-bottom font-semibold ${ci === 0 ? "sticky left-0 z-20 bg-gray-50" : ""}`}>
                  <span className="block whitespace-nowrap">{c.label}</span>
                  {props.usedBy[c.key]?.length ? <span className="block whitespace-nowrap font-normal text-brand-700">{props.usedBy[c.key]!.join(", ")}</span> : null}
                </th>
              ))}
              <th className="border-b border-gray-200 px-2 py-1.5" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.id || `new-${i}`} className={dirty.has(i) ? "bg-amber-50/40" : ""}>
                {columns.map((c, ci) => {
                  const miss = r.id ? props.missing[`${r.id}|${c.key}`] : undefined;
                  const v = r.cells[c.key] ?? "";
                  return (
                    <td key={c.key} className={`border-b border-r border-gray-100 p-0 ${ci === 0 ? "sticky left-0 bg-white" : ""} ${miss && !v.trim() ? "bg-red-50" : ""}`} title={miss && !v.trim() ? t("Needed by {list}", { list: miss.join(", ") }) : undefined}>
                      {c.key === "condition" ? (
                        <select value={v || "new"} disabled={!props.canEdit} onChange={(e) => setCell(i, c.key, e.target.value)} aria-label={c.label} className="h-9 w-32 bg-transparent px-2 text-sm">
                          <option value="new">{t("New")}</option>
                          <option value="used">{t("Used")}</option>
                          <option value="refurbished">{t("Refurbished")}</option>
                        </select>
                      ) : (
                        <input
                          value={v}
                          readOnly={!props.canEdit}
                          onChange={(e) => setCell(i, c.key, e.target.value)}
                          aria-label={`${c.label} ${r.cells.sku ?? ""}`}
                          className={`h-9 bg-transparent px-2 text-sm outline-none focus:bg-white focus:ring-2 focus:ring-brand-500 ${WIDE.has(c.key) ? "w-72" : ci === 0 ? "w-36 font-mono" : "w-32"}`}
                        />
                      )}
                    </td>
                  );
                })}
                <td className="border-b border-gray-100 px-2 text-xs">{r.id && <a href={`/app/products/catalog/${r.id}`} className="whitespace-nowrap text-brand-700 hover:underline">{t("Open")}</a>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-gray-500">{t("Several pictures: links separated by |. An empty extra-field cell removes that field from the product.")}</p>
    </div>
  );
}
