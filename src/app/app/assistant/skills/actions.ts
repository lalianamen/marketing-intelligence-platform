"use server";

import { redirect } from "next/navigation";
import { getUser } from "@/server/supabase/server";
import { getPool } from "@/server/db";
import { loadConfig } from "@/server/config";
import { addSkillRepo, deleteOwnSkill, deleteSkillRepo, refreshSkillRepo, saveOwnSkill, setRepoChoice, setSkillEnabled, SkillError, type SyncResult } from "@/server/assistant/skills";
import { type RepoProblem, SkillRepoError } from "@/server/assistant/skillRepo";
import { MAX_REPO_SKILLS, MAX_SKILL_BODY, MAX_SKILL_DESCRIPTION, MAX_SKILL_NAME, parseRepoAddress } from "@/lib/assistant/skills";
import { tk } from "@/lib/i18n";

// The person's own skills. Anyone who can sign in manages only their own.

const PAGE = "/app/assistant/skills";
const back = (q: Record<string, string> = {}) => (Object.keys(q).length ? `${PAGE}?${new URLSearchParams(q).toString()}` : PAGE);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const PROBLEMS: Record<RepoProblem, string> = {
  not_found: tk("There is no such repository, branch or folder, or it is private. For a private one, add an access token."),
  no_access: tk("The access token does not open this repository. Create a new one and try again."),
  too_big: tk("This repository is too big to read. Paste a link to a smaller repository with skills."),
  busy: tk("The site is not answering right now because of too many requests. Try again in a few minutes."),
  unreachable: tk("Could not read the repository. Please try again."),
  no_skills: tk("There are no skills at this address. A skill is a folder with a SKILL.md file."),
};

async function userId(): Promise<string> {
  const { user } = await getUser();
  if (!user) redirect("/login");
  return user.id;
}

/** What to show for an expected problem; anything else is a real error. */
function problem(err: unknown): Record<string, string> {
  if (err instanceof SkillRepoError) return { error: PROBLEMS[err.problem] };
  if (err instanceof SkillError) return { error: err.message, ...(err.n ? { n: String(err.n) } : {}) };
  throw err;
}

const counts = (r: SyncResult) => ({ repo: r.repoId, total: String(r.total), on: String(r.on), new: String(r.added), changed: String(r.changed), gone: String(r.removed) });

export async function addRepoAction(form: FormData): Promise<void> {
  const uid = await userId();
  const raw = String(form.get("address") ?? "").trim();
  const token = String(form.get("token") ?? "").trim();
  const address = parseRepoAddress(raw);
  const keep = { address: raw.slice(0, 600) };
  if (!address) redirect(back({ ...keep, error: tk("Paste a link to a repository on GitHub or GitLab.") }));
  if (token.length > 1000 || /[^\x21-\x7e]/.test(token)) redirect(back({ ...keep, error: tk("This does not look like an access token.") }));
  const cfg = loadConfig();
  if (!cfg.tokenEncryptionKey) redirect(back({ error: "The Assistant is not set up on this server yet." }));
  let q: Record<string, string>;
  try {
    q = { done: "added", ...counts(await addSkillRepo(getPool(), cfg.tokenEncryptionKey, uid, address, token || null)) };
  } catch (err) {
    q = { ...keep, ...problem(err) };
  }
  redirect(back(q));
}

export async function refreshRepoAction(form: FormData): Promise<void> {
  const uid = await userId();
  const id = String(form.get("id") ?? "");
  const cfg = loadConfig();
  if (!UUID_RE.test(id) || !cfg.tokenEncryptionKey) redirect(back());
  let q: Record<string, string>;
  try {
    q = { done: "updated", ...counts(await refreshSkillRepo(getPool(), cfg.tokenEncryptionKey, uid, id)) };
  } catch (err) {
    q = problem(err);
  }
  redirect(back(q));
}

export async function saveRepoChoiceAction(form: FormData): Promise<void> {
  const uid = await userId();
  const id = String(form.get("id") ?? "");
  const on = form.getAll("on").map(String).filter((x) => UUID_RE.test(x)).slice(0, MAX_REPO_SKILLS);
  let q: Record<string, string> = { done: "saved" };
  try {
    if (UUID_RE.test(id)) await setRepoChoice(getPool(), uid, id, on);
  } catch (err) {
    q = { ...problem(err), repo: id };
  }
  redirect(back(q));
}

export async function deleteRepoAction(form: FormData): Promise<void> {
  const uid = await userId();
  const id = String(form.get("id") ?? "");
  if (UUID_RE.test(id)) await deleteSkillRepo(getPool(), uid, id);
  redirect(back({ done: "removed" }));
}

export async function toggleSkillAction(form: FormData): Promise<void> {
  const uid = await userId();
  const id = String(form.get("id") ?? "");
  let q: Record<string, string> = {};
  try {
    if (UUID_RE.test(id)) await setSkillEnabled(getPool(), uid, id, form.get("enabled") === "1");
  } catch (err) {
    q = problem(err);
  }
  redirect(back(q));
}

export async function deleteSkillAction(form: FormData): Promise<void> {
  const uid = await userId();
  const id = String(form.get("id") ?? "");
  if (UUID_RE.test(id)) await deleteOwnSkill(getPool(), uid, id);
  redirect(back({ done: "removed" }));
}

/** Returns the problem instead of redirecting, so the person keeps what they typed. */
export async function saveSkillAction(s: { id: string | null; name: string; description: string; body: string }): Promise<{ error: string; n?: number }> {
  const uid = await userId();
  const text = (v: unknown) => (typeof v === "string" ? v.replace(/\r\n?/g, "\n").replace(/\0/g, "").trim() : "");
  const name = text(s.name).replace(/\s+/g, " ");
  const description = text(s.description).replace(/\s+/g, " ");
  const body = text(s.body);
  const id = typeof s.id === "string" && UUID_RE.test(s.id) ? s.id : null;
  if (s.id && !id) return { error: tk("This skill was not found.") };
  if (!name || !description || !body) return { error: tk("Fill in all three fields.") };
  if (name.length > MAX_SKILL_NAME || description.length > MAX_SKILL_DESCRIPTION || body.length > MAX_SKILL_BODY) return { error: tk("This text is too long.") };
  try {
    await saveOwnSkill(getPool(), uid, id, { name, description, body });
  } catch (err) {
    if (err instanceof SkillError) return { error: err.message, n: err.n };
    throw err;
  }
  redirect(back({ done: "saved" }));
}
