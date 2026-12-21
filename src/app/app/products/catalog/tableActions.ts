"use server";

import { pushStock } from "@/server/stock";
import { loadConfigWithKeys } from "@/server/platformKeys";
import { redirect } from "next/navigation";
import { getManageContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { importProducts, saveTableRows } from "@/server/catalog";
import { fetchStoreCatalog, storeSources } from "@/server/catalogImport";
import { loadConfig } from "@/server/config";
import { rowToInput, type TableRow } from "@/lib/catalogTable";

// Product table: save edited rows; take products from a connected store.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function saveTableAction(json: string): Promise<{ saved: number; problems: { row: number; message: string }[] }> {
  const ctx = await getManageContext("studio");
  if (json.length > 5_000_000) return { saved: 0, problems: [{ row: 0, message: "Too many changes at once. Save in parts." }] };
  let rows: TableRow[];
  try {
    rows = (JSON.parse(json) as TableRow[]).slice(0, 2000);
  } catch {
    return { saved: 0, problems: [{ row: 0, message: "Could not save. Please try again." }] };
  }
  const ok: { id: string | null; product: import("@/lib/catalog").ProductInput; at: number }[] = [];
  const problems: { row: number; message: string }[] = [];
  rows.forEach((r, i) => {
    const cells = Object.fromEntries(Object.entries(r?.cells ?? {}).filter(([k, v]) => typeof k === "string" && typeof v === "string").slice(0, 200)) as Record<string, string>;
    const { product, problems: p } = rowToInput(cells);
    if (p.length) problems.push({ row: i, message: p.join(" ") });
    else ok.push({ id: typeof r.id === "string" && UUID.test(r.id) ? r.id : null, product, at: i });
  });
  const res = await saveTableRows(getPool(), { workspaceId: ctx.company.workspace_id, companyId: ctx.company.id, userId: ctx.userId }, ok);
  const ids = ok.map((r) => r.id).filter((x): x is string => Boolean(x));
  if (ids.length) await pushStock(getPool(), await loadConfigWithKeys(), ctx.company.id, { productIds: ids, deadline: Date.now() + 15_000 }).catch(() => undefined);
  return { saved: res.saved, problems: [...problems, ...res.problems.map((p) => ({ row: ok[p.row]!.at, message: p.message }))].sort((a, b) => a.row - b.row) };
}

export async function importFromStoreAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("studio");
  const back = (q: Record<string, string>) => redirect(`/app/products/catalog/table?${new URLSearchParams(q)}`);
  const id = String(form.get("connection") ?? "");
  const src = (await storeSources(getPool(), ctx.company.id)).find((s) => s.connectionId === id);
  if (!src) back({ error: "Choose a connected store." });
  let r: Awaited<ReturnType<typeof fetchStoreCatalog>>;
  try {
    r = await fetchStoreCatalog(getPool(), loadConfig(), src!);
  } catch (e) {
    const code = (e as { code?: string }).code;
    back({ error: code === "auth_expired" ? "The store did not accept the keys. Connect it again in Connectors." : code === "permission_denied" ? "The store's app may not read products. Give it the read_products permission and try again." : "The store did not answer. Please try again." });
  }
  if (!r!.products.length) back({ error: "The store has no products to take." });
  const s = await importProducts(getPool(), { workspaceId: ctx.company.workspace_id, companyId: ctx.company.id, userId: ctx.userId }, r!.products, "store");
  await pushStock(getPool(), await loadConfigWithKeys(), ctx.company.id, { deadline: Date.now() + 10_000 }).catch(() => undefined);
  back({ ok: `Taken from the store: ${s.added} new, ${s.updated} updated${r!.skipped ? `, ${r!.skipped} skipped (no title)` : ""}.` });
}
