import "server-only";
import type pg from "pg";
import { withTransaction, type Queryable } from "../db";
import { decryptSecret, encryptSecret } from "../crypto";
import {
  AUTO_ENABLE_UP_TO,
  MAX_ENABLED_SKILLS,
  MAX_OWN_SKILLS,
  MAX_SKILL_REPOS,
  type RepoAddress,
  type RepoHost,
  type SkillFile,
  type SkillForRun,
  uniqueSkillNames,
} from "../../lib/assistant/skills";
import { tk } from "../../lib/i18n";
import type { ToolDef } from "./tools";
import { loadRepoSkills, type RepoContent } from "./skillRepo";

// The person's own skills, kept on the platform and used with any AI. Every query is bound to
// the person: nobody sees or changes another person's skills, not even in the same company.

const aad = (userId: string, repoId: string) => `ai-skill-repo:${userId}:${repoId}`;

/** Shown to the person as is (a text of the interface, with {n}). */
export class SkillError extends Error {
  constructor(message: string, public readonly n?: number) {
    super(message);
  }
}

export interface SkillRow {
  id: string;
  repoId: string | null;
  name: string;
  description: string;
  enabled: boolean;
  hasPrograms: boolean;
}

export interface SkillRepoRow extends RepoAddress {
  id: string;
  hasToken: boolean;
  syncedAt: Date;
  connectors: { name: string; url: string }[];
}

export async function listSkills(db: Queryable, userId: string): Promise<SkillRow[]> {
  const r = await db.query<{ id: string; repo_id: string | null; name: string; description: string; enabled: boolean; has_programs: boolean }>(
    `select id, repo_id, name, description, enabled, has_programs from public.user_ai_skills where user_id = $1 order by lower(name), repo_path`,
    [userId],
  );
  return r.rows.map((x) => ({ id: x.id, repoId: x.repo_id, name: x.name, description: x.description, enabled: x.enabled, hasPrograms: x.has_programs }));
}

interface RepoDbRow {
  id: string;
  host: RepoHost;
  repo: string;
  ref: string;
  path: string;
  ciphertext: string | null;
  synced_at: Date;
  connectors: { name: string; url: string }[];
}

export async function listSkillRepos(db: Queryable, userId: string): Promise<SkillRepoRow[]> {
  const r = await db.query<RepoDbRow>(
    `select id, host, repo, ref, path, ciphertext, synced_at, connectors from public.user_ai_skill_repos where user_id = $1 order by created_at`,
    [userId],
  );
  return r.rows.map((x) => ({ id: x.id, host: x.host, repo: x.repo, ref: x.ref, path: x.path, hasToken: x.ciphertext !== null, syncedAt: x.synced_at, connectors: x.connectors }));
}

export interface SkillDetail extends SkillRow {
  body: string;
  files: SkillFile[];
  repoPath: string;
}

export async function getSkill(db: Queryable, userId: string, id: string): Promise<SkillDetail | null> {
  const r = await db.query<{ id: string; repo_id: string | null; repo_path: string; name: string; description: string; enabled: boolean; has_programs: boolean; body: string; files: SkillFile[] }>(
    `select id, repo_id, repo_path, name, description, enabled, has_programs, body, files from public.user_ai_skills where id = $1 and user_id = $2`,
    [id, userId],
  );
  const x = r.rows[0];
  return x ? { id: x.id, repoId: x.repo_id, repoPath: x.repo_path, name: x.name, description: x.description, enabled: x.enabled, hasPrograms: x.has_programs, body: x.body, files: x.files } : null;
}

/** One change at a time per person, so the limits hold even when two tabs save at once. */
const lock = (c: pg.PoolClient, userId: string) => c.query(`select pg_advisory_xact_lock(hashtextextended('ai-skills:' || $1, 0))`, [userId]);

async function enabledCount(c: Queryable, userId: string): Promise<number> {
  return Number((await c.query<{ n: string }>(`select count(*)::text as n from public.user_ai_skills where user_id = $1 and enabled`, [userId])).rows[0]!.n);
}

async function checkEnabledLimit(c: Queryable, userId: string) {
  if ((await enabledCount(c, userId)) > MAX_ENABLED_SKILLS) throw new SkillError(tk("Up to {n} skills can be on at once. Turn off the ones you do not need."), MAX_ENABLED_SKILLS);
}

/** Adds (id null) or changes the person's own skill. Fields are checked by the caller. */
export async function saveOwnSkill(pool: pg.Pool, userId: string, id: string | null, s: { name: string; description: string; body: string }): Promise<void> {
  await withTransaction(async (c) => {
    await lock(c, userId);
    const same = await c.query(`select 1 from public.user_ai_skills where user_id = $1 and repo_id is null and lower(name) = lower($2) and id is distinct from $3::uuid`, [userId, s.name, id]);
    if (same.rows.length) throw new SkillError(tk("You already have a skill with this name."));
    if (id) {
      const r = await c.query(`update public.user_ai_skills set name = $3, description = $4, body = $5, updated_at = now() where id = $1 and user_id = $2 and repo_id is null`, [id, userId, s.name, s.description, s.body]);
      if (!r.rowCount) throw new SkillError(tk("This skill was not found."));
      return;
    }
    const n = Number((await c.query<{ n: string }>(`select count(*)::text as n from public.user_ai_skills where user_id = $1 and repo_id is null`, [userId])).rows[0]!.n);
    if (n >= MAX_OWN_SKILLS) throw new SkillError(tk("You can keep up to {n} skills of your own."), MAX_OWN_SKILLS);
    await c.query(`insert into public.user_ai_skills (user_id, name, description, body, enabled) values ($1, $2, $3, $4, true)`, [userId, s.name, s.description, s.body]);
    await checkEnabledLimit(c, userId);
  }, pool);
}

export async function setSkillEnabled(pool: pg.Pool, userId: string, id: string, enabled: boolean): Promise<void> {
  await withTransaction(async (c) => {
    await lock(c, userId);
    await c.query(`update public.user_ai_skills set enabled = $3 where id = $1 and user_id = $2`, [id, userId, enabled]);
    if (enabled) await checkEnabledLimit(c, userId);
  }, pool);
}

/** Saves the ticks of one repository: the listed skills are on, its other skills are off. */
export async function setRepoChoice(pool: pg.Pool, userId: string, repoId: string, on: string[]): Promise<void> {
  await withTransaction(async (c) => {
    await lock(c, userId);
    await c.query(`update public.user_ai_skills set enabled = (id = any($3::uuid[])) where repo_id = $1 and user_id = $2`, [repoId, userId, on]);
    if (on.length) await checkEnabledLimit(c, userId);
  }, pool);
}

export async function deleteOwnSkill(db: Queryable, userId: string, id: string): Promise<void> {
  await db.query(`delete from public.user_ai_skills where id = $1 and user_id = $2 and repo_id is null`, [id, userId]);
}

export async function deleteSkillRepo(db: Queryable, userId: string, id: string): Promise<void> {
  await db.query(`delete from public.user_ai_skill_repos where id = $1 and user_id = $2`, [id, userId]);
}

export interface SyncResult {
  repoId: string;
  total: number;
  added: number;
  changed: number;
  removed: number;
  /** Skills of this repository that are on now. */
  on: number;
}

async function store(c: pg.PoolClient, userId: string, repoId: string, content: RepoContent, enableNew: boolean): Promise<SyncResult> {
  const rows = content.skills.map((s) => ({ repo_path: s.repoPath, name: s.name, description: s.description, body: s.body, files: s.files, has_programs: s.hasPrograms }));
  const removed = await c.query(`delete from public.user_ai_skills where repo_id = $1 and user_id = $2 and not (repo_path = any($3::text[]))`, [repoId, userId, rows.map((r) => r.repo_path)]);
  const r = await c.query<{ added: boolean }>(
    `insert into public.user_ai_skills as s (user_id, repo_id, repo_path, name, description, body, files, has_programs, enabled)
     select $1, $2, x.repo_path, x.name, x.description, x.body, x.files, x.has_programs, $4
       from jsonb_to_recordset($3::jsonb) as x(repo_path text, name text, description text, body text, files jsonb, has_programs boolean)
     on conflict (repo_id, repo_path) do update set name = excluded.name, description = excluded.description, body = excluded.body,
       files = excluded.files, has_programs = excluded.has_programs, updated_at = now()
       where (s.name, s.description, s.body, s.files, s.has_programs) is distinct from (excluded.name, excluded.description, excluded.body, excluded.files, excluded.has_programs)
     returning (xmax = 0) as added`,
    [userId, repoId, JSON.stringify(rows), enableNew],
  );
  const on = Number((await c.query<{ n: string }>(`select count(*)::text as n from public.user_ai_skills where repo_id = $1 and enabled`, [repoId])).rows[0]!.n);
  const added = r.rows.filter((x) => x.added).length;
  return { repoId, total: rows.length, added, changed: r.rows.length - added, removed: removed.rowCount ?? 0, on };
}

type Load = typeof loadRepoSkills;

/** Reads a repository and keeps its skills. Adding the same one again updates it. Throws SkillRepoError / SkillError. */
export async function addSkillRepo(pool: pg.Pool, encKey: string, userId: string, a: RepoAddress, token: string | null, load: Load = loadRepoSkills): Promise<SyncResult> {
  const known = await pool.query<{ id: string }>(`select id from public.user_ai_skill_repos where user_id = $1 and host = $2 and lower(repo) = lower($3) and ref = $4 and path = $5`, [userId, a.host, a.repo, a.ref, a.path]);
  if (known.rows[0] && !token) return refreshSkillRepo(pool, encKey, userId, known.rows[0].id, load);
  const count = await pool.query<{ n: string }>(`select count(*)::text as n from public.user_ai_skill_repos where user_id = $1`, [userId]);
  if (!known.rows[0] && Number(count.rows[0]!.n) >= MAX_SKILL_REPOS) throw new SkillError(tk("You can add up to {n} repositories."), MAX_SKILL_REPOS);
  const content = await load(a, token);
  return withTransaction(async (c) => {
    await lock(c, userId);
    const repoId =
      known.rows[0]?.id ??
      (
        await c.query<{ id: string }>(
          `insert into public.user_ai_skill_repos (user_id, host, repo, ref, path) values ($1, $2, $3, $4, $5)
           on conflict (user_id, host, repo, ref, path) do update set synced_at = now() returning id`,
          [userId, a.host, a.repo, a.ref, a.path],
        )
      ).rows[0]!.id;
    await c.query(`update public.user_ai_skill_repos set commit_sha = $3, connectors = $4::jsonb, synced_at = now(), ciphertext = coalesce($5, ciphertext) where id = $1 and user_id = $2`, [
      repoId,
      userId,
      content.sha,
      JSON.stringify(content.connectors),
      token ? encryptSecret(token, encKey, aad(userId, repoId)) : null,
    ]);
    // A small set works at once; from a big one (or when there is no room) the person ticks.
    const fits = content.skills.length <= AUTO_ENABLE_UP_TO && (await enabledCount(c, userId)) + content.skills.length <= MAX_ENABLED_SKILLS;
    return store(c, userId, repoId, content, !known.rows[0] && fits);
  }, pool);
}

/** Takes the newest version. What was on stays on; skills that are new in the repository come switched off. */
export async function refreshSkillRepo(pool: pg.Pool, encKey: string, userId: string, id: string, load: Load = loadRepoSkills): Promise<SyncResult> {
  const row = (
    await pool.query<RepoDbRow>(`select id, host, repo, ref, path, ciphertext, synced_at, connectors from public.user_ai_skill_repos where id = $1 and user_id = $2`, [id, userId])
  ).rows[0];
  if (!row) throw new SkillError(tk("This repository was not found."));
  const token = row.ciphertext ? decryptSecret(row.ciphertext, encKey, aad(userId, id)) : null;
  const content = await load({ host: row.host, repo: row.repo, ref: row.ref, path: row.path }, token);
  return withTransaction(async (c) => {
    await lock(c, userId);
    const still = await c.query(`update public.user_ai_skill_repos set commit_sha = $3, connectors = $4::jsonb, synced_at = now() where id = $1 and user_id = $2`, [id, userId, content.sha, JSON.stringify(content.connectors)]);
    if (!still.rowCount) throw new SkillError(tk("This repository was not found."));
    return store(c, userId, id, content, false);
  }, pool);
}

/** Turned-on skills for one AI request, the person's own first. */
export async function skillsForRun(db: Queryable, userId: string): Promise<SkillForRun[]> {
  const r = await db.query<{ name: string; description: string; body: string; files: SkillFile[]; repo: string | null }>(
    `select s.name, s.description, s.body, s.files, r.repo from public.user_ai_skills s
       left join public.user_ai_skill_repos r on r.id = s.repo_id
      where s.user_id = $1 and s.enabled order by s.repo_id is not null, r.created_at, lower(s.name), s.repo_path limit $2`,
    [userId, MAX_ENABLED_SKILLS],
  );
  return uniqueSkillNames(r.rows.map((x) => ({ name: x.name, description: x.description, body: x.body, files: x.files, source: x.repo ?? "the person" })));
}

/** Given to the AI only when the person has skills turned on. */
export const SKILL_TOOL: ToolDef = {
  name: "use_skill",
  status: "Reading a skill",
  description: "Reads one of the skills the person added (the list is in your instructions). Returns its text and the names of its extra files; call again with `file` to read one of them.",
  input_schema: {
    type: "object",
    properties: {
      name: { type: "string", description: "The skill's name exactly as in the list." },
      file: { type: "string", description: "Optional: one of the skill's extra files." },
    },
    required: ["name"],
    additionalProperties: false,
  },
};
