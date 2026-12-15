import { requireCompanyAccess } from "../auth/authz";
import type { Queryable } from "../db";
import { BOARD_TEMPLATES, type Block, MAX_BLOCKS, MAX_BOARDS, newBlockId, sanitizeBlocks, templateBlocks } from "../../lib/boards";

// Analytics boards of a company. Everyone with read access sees them; owners, admins and
// editors ("manage") change them. The standard boards are created on first use and can be
// deleted and restored. Every write re-checks access and that the board belongs to the company.

export interface Board {
  id: string;
  name: string;
  position: number;
  templateKey: string | null;
  blocks: Block[];
  updatedAt: string;
}

export class BoardError extends Error {}

function toBoard(r: { id: string; name: string; position: number; template_key: string | null; blocks: unknown; updated_at: Date | string }): Board {
  return { id: r.id, name: r.name, position: r.position, templateKey: r.template_key, blocks: sanitizeBlocks(r.blocks), updatedAt: new Date(r.updated_at).toISOString() };
}

async function insertTemplates(db: Queryable, workspaceId: string, companyId: string, userId: string, keys: string[]): Promise<void> {
  const start = Number((await db.query<{ n: number }>(`select coalesce(max(position), -1)::int + 1 as n from public.analytics_boards where company_id = $1 and kind = 'board'`, [companyId])).rows[0]?.n ?? 0);
  let pos = start;
  for (const t of BOARD_TEMPLATES.filter((x) => keys.includes(x.key))) {
    await db.query(
      `insert into public.analytics_boards (workspace_id, company_id, name, position, template_key, blocks, created_by, updated_by)
       values ($1, $2, $3, $4, $5, $6, $7, $7)`,
      [workspaceId, companyId, t.name, pos++, t.key, JSON.stringify(templateBlocks(t.key)), userId],
    );
  }
}

/** The company's boards; the standard ones are created the first time anyone opens Analytics. */
export async function listBoards(db: Queryable, userId: string, companyId: string): Promise<{ boards: Board[]; access: "read" | "manage" }> {
  const { access, workspaceId } = await requireCompanyAccess(db, userId, companyId, "read");
  const seeded = await db.query(
    `insert into public.analytics_board_seeds (company_id) values ($1) on conflict (company_id) do nothing returning company_id`,
    [companyId],
  );
  if (seeded.rows.length) await insertTemplates(db, workspaceId, companyId, userId, BOARD_TEMPLATES.map((t) => t.key));
  const rows = await db.query(
    `select id, name, position, template_key, blocks, updated_at from public.analytics_boards where company_id = $1 and kind = 'board' order by position, created_at`,
    [companyId],
  );
  return { boards: rows.rows.map(toBoard), access };
}

async function manage(db: Queryable, userId: string, companyId: string): Promise<string> {
  return (await requireCompanyAccess(db, userId, companyId, "manage")).workspaceId;
}

async function boardOf(db: Queryable, companyId: string, boardId: string): Promise<Board> {
  if (!/^[0-9a-f-]{36}$/i.test(boardId)) throw new BoardError("Board not found.");
  const r = await db.query(`select id, name, position, template_key, blocks, updated_at from public.analytics_boards where id = $1 and company_id = $2 and kind = 'board'`, [boardId, companyId]);
  if (!r.rows[0]) throw new BoardError("Board not found.");
  return toBoard(r.rows[0]);
}

function cleanName(name: string): string {
  const n = name.trim().replace(/\s+/g, " ").slice(0, 80);
  if (!n) throw new BoardError("Please give the board a name.");
  return n;
}

/** New board: empty, or a copy of another board of the same company. */
export async function createBoard(db: Queryable, userId: string, companyId: string, args: { name: string; copyOf?: string | null }): Promise<string> {
  const workspaceId = await manage(db, userId, companyId);
  const count = Number((await db.query<{ n: string }>(`select count(*) n from public.analytics_boards where company_id = $1 and kind = 'board'`, [companyId])).rows[0]?.n ?? 0);
  if (count >= MAX_BOARDS) throw new BoardError(`A company can have at most ${MAX_BOARDS} boards.`);
  const blocks = args.copyOf ? (await boardOf(db, companyId, args.copyOf)).blocks.map((b) => ({ ...b, id: newBlockId() })) : [];
  const r = await db.query<{ id: string }>(
    `insert into public.analytics_boards (workspace_id, company_id, name, position, blocks, created_by, updated_by)
     values ($1, $2, $3, (select coalesce(max(position), -1) + 1 from public.analytics_boards where company_id = $2 and kind = 'board'), $4, $5, $5) returning id`,
    [workspaceId, companyId, cleanName(args.name), JSON.stringify(blocks), userId],
  );
  return r.rows[0]!.id;
}

export async function renameBoard(db: Queryable, userId: string, companyId: string, boardId: string, name: string): Promise<void> {
  await manage(db, userId, companyId);
  await boardOf(db, companyId, boardId);
  await db.query(`update public.analytics_boards set name = $3, updated_by = $4, updated_at = now() where id = $1 and company_id = $2`, [boardId, companyId, cleanName(name), userId]);
}

export async function deleteBoard(db: Queryable, userId: string, companyId: string, boardId: string): Promise<void> {
  await manage(db, userId, companyId);
  await boardOf(db, companyId, boardId);
  await db.query(`delete from public.analytics_boards where id = $1 and company_id = $2`, [boardId, companyId]);
}

/** Moves a board one place left (-1) or right (+1). */
export async function moveBoard(db: Queryable, userId: string, companyId: string, boardId: string, dir: -1 | 1): Promise<void> {
  await manage(db, userId, companyId);
  const ids = (await db.query<{ id: string }>(`select id from public.analytics_boards where company_id = $1 and kind = 'board' order by position, created_at`, [companyId])).rows.map((r) => r.id);
  const i = ids.indexOf(boardId);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= ids.length) return;
  [ids[i], ids[j]] = [ids[j]!, ids[i]!];
  for (const [pos, id] of ids.entries()) await db.query(`update public.analytics_boards set position = $2 where id = $1`, [id, pos]);
}

/** Adds back the standard boards that are missing (deleted ones), at the end. */
export async function restoreStandardBoards(db: Queryable, userId: string, companyId: string): Promise<number> {
  const workspaceId = await manage(db, userId, companyId);
  const have = new Set((await db.query<{ k: string | null }>(`select template_key k from public.analytics_boards where company_id = $1`, [companyId])).rows.map((r) => r.k));
  const missing = BOARD_TEMPLATES.map((t) => t.key).filter((k) => !have.has(k));
  await insertTemplates(db, workspaceId, companyId, userId, missing);
  return missing.length;
}

/** Applies a change to a board's blocks (always re-cleaned before saving). */
export async function updateBlocks(db: Queryable, userId: string, companyId: string, boardId: string, change: (blocks: Block[]) => Block[]): Promise<Block[]> {
  await manage(db, userId, companyId);
  const board = await boardOf(db, companyId, boardId);
  const next = sanitizeBlocks(change(board.blocks.map((b) => ({ ...b, series: b.series.map((s) => ({ ...s })) }))));
  if (next.length > MAX_BLOCKS) throw new BoardError(`A board can have at most ${MAX_BLOCKS} blocks.`);
  await db.query(`update public.analytics_boards set blocks = $3, updated_by = $4, updated_at = now() where id = $1 and company_id = $2`, [boardId, companyId, JSON.stringify(next), userId]);
  return next;
}

export function moveInList<T>(list: T[], index: number, dir: -1 | 1): T[] {
  const j = index + dir;
  if (index < 0 || j < 0 || j >= list.length) return list;
  const out = [...list];
  [out[index], out[j]] = [out[j]!, out[index]!];
  return out;
}
