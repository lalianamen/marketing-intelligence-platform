import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { addSkillRepo, deleteSkillRepo, getSkill, listSkillRepos, listSkills, refreshSkillRepo, saveOwnSkill, setRepoChoice, setSkillEnabled, SkillError, skillsForRun } from "@/server/assistant/skills";
import type { RepoContent } from "@/server/assistant/skillRepo";
import { cfg, createVerifiedUser, pool, type TestUser } from "./helpers";

let me: TestUser;
let other: TestUser;
const key = cfg.tokenEncryptionKey!;
const at = { host: "github" as const, repo: "a/b", ref: "", path: "" };
const content = (list: [string, string][]): RepoContent => ({
  sha: "abc1234",
  connectors: [],
  skills: list.map(([name, body]) => ({ repoPath: `skills/${name}`, name, description: `About ${name}`, body, files: [], hasPrograms: false })),
});

beforeAll(async () => {
  me = await createVerifiedUser("skills");
  other = await createVerifiedUser("skillsother");
});
afterAll(async () => {
  await pool.end();
});

describe("skills (kept per person)", () => {
  it("own skills: add, change, switch off; another person neither sees nor changes them", async () => {
    await saveOwnSkill(pool, me.id, null, { name: "Отзывы", description: "Ответить на отзыв", body: "Коротко" });
    await expect(saveOwnSkill(pool, me.id, null, { name: "отзывы", description: "x", body: "x" })).rejects.toBeInstanceOf(SkillError);
    const [s] = await listSkills(pool, me.id);
    expect(s).toMatchObject({ name: "Отзывы", enabled: true, repoId: null });
    expect(await listSkills(pool, other.id)).toEqual([]);
    expect(await getSkill(pool, other.id, s!.id)).toBeNull();
    await expect(saveOwnSkill(pool, other.id, s!.id, { name: "x", description: "x", body: "x" })).rejects.toBeInstanceOf(SkillError);
    await setSkillEnabled(pool, other.id, s!.id, false);
    expect(await skillsForRun(pool, me.id)).toMatchObject([{ name: "Отзывы", source: "the person", body: "Коротко" }]);
  });

  it("repository: a small one is on at once, an update keeps the choice, new skills come off", async () => {
    const load = vi.fn(async () => content([["one", "v1"], ["two", "v1"]]));
    const token = "repo-token-" + "c".repeat(20);
    const r = await addSkillRepo(pool, key, me.id, at, token, load);
    expect(r).toMatchObject({ total: 2, added: 2, on: 2 });
    const raw = await pool.query<{ ciphertext: string }>(`select ciphertext from public.user_ai_skill_repos where id = $1`, [r.repoId]);
    expect(raw.rows[0]!.ciphertext).not.toContain(token);
    const two = (await listSkills(pool, me.id)).find((s) => s.name === "two")!;
    await setRepoChoice(pool, me.id, r.repoId, [two.id]);

    load.mockResolvedValue(content([["two", "v2"], ["three", "v1"]]));
    expect(await refreshSkillRepo(pool, key, me.id, r.repoId, load)).toMatchObject({ added: 1, changed: 1, removed: 1, on: 1 });
    expect(load).toHaveBeenLastCalledWith(at, token);
    expect((await skillsForRun(pool, me.id)).map((s) => [s.name, s.body, s.source])).toEqual([["Отзывы", "Коротко", "the person"], ["two", "v2", "a/b"]]);
    // The same address again is an update, not a second copy.
    expect(await addSkillRepo(pool, key, me.id, at, null, load)).toMatchObject({ repoId: r.repoId, added: 0, changed: 0, removed: 0 });
    expect(await listSkillRepos(pool, me.id)).toHaveLength(1);

    await expect(refreshSkillRepo(pool, key, other.id, r.repoId, load)).rejects.toBeInstanceOf(SkillError);
    await deleteSkillRepo(pool, other.id, r.repoId);
    expect(await listSkillRepos(pool, me.id)).toHaveLength(1);
  });

  it("a big repository comes off, and the limit of turned-on skills holds", async () => {
    const r = await addSkillRepo(pool, key, me.id, { ...at, path: "big" }, null, async () => content(Array.from({ length: 45 }, (_, i) => [`s${i}`, "x"])));
    expect(r).toMatchObject({ total: 45, on: 0 });
    const ids = (await listSkills(pool, me.id)).filter((s) => s.repoId === r.repoId).map((s) => s.id);
    await expect(setRepoChoice(pool, me.id, r.repoId, ids)).rejects.toBeInstanceOf(SkillError);
    expect((await listSkills(pool, me.id)).filter((s) => s.enabled)).toHaveLength(2);
    await deleteSkillRepo(pool, me.id, r.repoId);
    expect((await listSkills(pool, me.id)).some((s) => s.repoId === r.repoId)).toBe(false);
  });

  it("the browser roles cannot read the tables", async () => {
    for (const t of ["user_ai_skills", "user_ai_skill_repos"]) {
      const r = await pool.query(`select has_table_privilege('authenticated', $1, 'select') as a, has_table_privilege('anon', $1, 'select') as b`, [`public.${t}`]);
      expect(r.rows[0]).toEqual({ a: false, b: false });
    }
  });
});
