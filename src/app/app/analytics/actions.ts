"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getUser } from "@/server/supabase/server";
import { getPool } from "@/server/db";
import { AccessDeniedError } from "@/server/auth/authz";
import {
  BoardError,
  createBoard,
  deleteBoard,
  moveBoard,
  moveInList,
  renameBoard,
  restoreStandardBoards,
  updateBlocks,
} from "@/server/analytics/boards";
import { type Block, type ChartKind, type Grain, MAX_SERIES, newBlockId, validFormula } from "@/lib/boards";

// Analytics boards: every change is a form post; access (owner / admin / editor) and the
// board's company are re-checked on the server for each one.

function back(companyQs: string, extra: Record<string, string> = {}): string {
  const q = new URLSearchParams(companyQs);
  for (const [k, v] of Object.entries(extra)) q.set(k, v);
  return `/app/analytics?${q.toString()}`;
}

/** Keeps the period and board in the address after a change. */
function keep(form: FormData): string {
  const q = new URLSearchParams();
  for (const k of ["days", "from", "to", "board"]) {
    const v = String(form.get(k) ?? "");
    if (v && /^[0-9a-f-]{1,36}$|^\d{4}-\d{2}-\d{2}$|^\d{1,3}$/i.test(v)) q.set(k, v);
  }
  q.set("edit", "1");
  return q.toString();
}

export async function boardAction(form: FormData): Promise<void> {
  const { user } = await getUser();
  if (!user) redirect("/login");
  const db = getPool();
  const companyId = String(form.get("company_id") ?? "");
  const boardId = String(form.get("board") ?? "");
  const op = String(form.get("op") ?? "");
  const qs = keep(form);
  let target = back(qs);
  try {
    switch (op) {
      case "create": {
        const id = await createBoard(db, user!.id, companyId, { name: String(form.get("name") ?? ""), copyOf: form.get("copy_of") ? String(form.get("copy_of")) : null });
        target = back(qs, { board: id });
        break;
      }
      case "rename":
        await renameBoard(db, user!.id, companyId, boardId, String(form.get("name") ?? ""));
        break;
      case "delete":
        await deleteBoard(db, user!.id, companyId, boardId);
        target = back(qs, { board: "" });
        break;
      case "move_board":
        await moveBoard(db, user!.id, companyId, boardId, form.get("dir") === "-1" ? -1 : 1);
        break;
      case "restore": {
        const n = await restoreStandardBoards(db, user!.id, companyId);
        target = back(qs, { notice: n ? `Restored ${n} standard board${n === 1 ? "" : "s"}.` : "All standard boards are already there." });
        break;
      }
      case "add_block": {
        const block = blockFromForm(form);
        await updateBlocks(db, user!.id, companyId, boardId, (bs) => [...bs, block]);
        break;
      }
      case "remove_block":
        await updateBlocks(db, user!.id, companyId, boardId, (bs) => bs.filter((b) => b.id !== String(form.get("block_id"))));
        break;
      case "move_block":
        await updateBlocks(db, user!.id, companyId, boardId, (bs) => moveInList(bs, bs.findIndex((b) => b.id === String(form.get("block_id"))), form.get("dir") === "-1" ? -1 : 1));
        break;
      case "resize_block":
        await updateBlocks(db, user!.id, companyId, boardId, (bs) => bs.map((b) => (b.id === String(form.get("block_id")) ? { ...b, width: b.width === "full" ? "half" : "full" } : b)));
        break;
      default:
        throw new BoardError("Unknown change.");
    }
  } catch (err) {
    if (err instanceof BoardError) target = back(qs, { error: err.message });
    else if (err instanceof AccessDeniedError) target = back(qs, { error: "Only the owner, admins and editors can change boards." });
    else throw err;
  }
  revalidatePath("/app/analytics");
  redirect(target);
}

/** A block from the "Add a block" form: picked metrics and/or a typed formula. */
function blockFromForm(form: FormData): Block {
  const picked = form.getAll("metric").map(String).filter(Boolean);
  const formula = String(form.get("formula") ?? "").trim();
  const formulaLabel = String(form.get("formula_label") ?? "").trim().slice(0, 60);
  const series: { expr: string; label?: string }[] = [...new Set(picked)].map((expr) => ({ expr }));
  if (formula) {
    if (!validFormula(formula)) throw new BoardError("The formula is not valid. Use metric names from the list, numbers, + − × ÷ and brackets.");
    series.push(formulaLabel ? { expr: formula, label: formulaLabel } : { expr: formula });
  }
  if (series.length === 0) throw new BoardError("Choose at least one metric or write a formula.");
  if (series.length > MAX_SERIES) throw new BoardError(`A block can show at most ${MAX_SERIES} numbers.`);
  const chart = (["number", "line", "bar", "columns", "table"] as ChartKind[]).find((c) => c === form.get("chart")) ?? "line";
  const grain = (["day", "week", "month"] as Grain[]).find((g) => g === form.get("grain")) ?? "day";
  const title = String(form.get("title") ?? "").trim().slice(0, 80) || (series.length === 1 ? (formulaLabel || series[0]!.expr) : "Comparison");
  return { id: newBlockId(), type: "metric", title, series, chart, grain, compare: form.get("compare") === "on", width: chart === "number" ? "half" : "full" };
}
