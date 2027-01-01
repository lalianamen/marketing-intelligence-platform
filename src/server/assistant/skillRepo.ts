import "server-only";
import { get } from "node:https";
import { Readable } from "node:stream";
import { createGunzip } from "node:zlib";
import { connectorName, connectorUrl } from "../../lib/assistant/settings";
import { findSkills, type ParsedSkill, type RepoAddress } from "../../lib/assistant/skills";

// Reads skills from a repository on GitHub or GitLab: downloads its archive in one request and
// keeps only the text files that matter, in memory. Nothing is written to disk and nothing from
// the repository is ever run. Only these two sites are called, never an address from the person.

const MAX_DOWNLOAD = 80_000_000;
const MAX_UNPACKED = 400_000_000;
const MAX_TEXT = 200_000;
const MAX_KEPT = 60_000_000;
const MAX_ENTRIES = 60_000;
const TIMEOUT_MS = 45_000;

export type RepoProblem = "not_found" | "no_access" | "too_big" | "busy" | "unreachable" | "no_skills";

export class SkillRepoError extends Error {
  constructor(public readonly problem: RepoProblem) {
    super(problem);
  }
}

export interface RepoContent {
  sha: string | null;
  skills: ParsedSkill[];
  connectors: { name: string; url: string }[];
}

const wanted = (p: string) => /\.(md|txt|csv)$/i.test(p) || p.endsWith(".claude-plugin/plugin.json") || /(^|\/)\.mcp\.json$/.test(p);

const cstr = (b: Buffer, from: number, len: number) => {
  const s = b.subarray(from, from + len);
  const end = s.indexOf(0);
  return s.subarray(0, end < 0 ? len : end).toString("utf8");
};

/** Reads a tar stream: path → text for the files we need, path → null for the others. */
export async function readTar(source: AsyncIterable<Buffer>): Promise<{ files: Map<string, string | null>; sha: string | null }> {
  const files = new Map<string, string | null>();
  let sha: string | null = null;
  let buf: Buffer = Buffer.alloc(0);
  let unpacked = 0;
  let kept = 0;
  let longName: string | null = null;
  // The entry being read: its contents are collected (sink) or skipped.
  let left = 0;
  let padding = 0;
  let sink: Buffer[] | null = null;
  let finish: ((data: Buffer) => void) | null = null;

  for await (const chunk of source) {
    unpacked += chunk.length;
    if (unpacked > MAX_UNPACKED) throw new SkillRepoError("too_big");
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    for (;;) {
      if (left > 0) {
        const part = buf.subarray(0, left);
        if (!part.length) break;
        sink?.push(part);
        buf = buf.subarray(part.length);
        left -= part.length;
        if (left > 0) break;
      }
      if (finish) {
        finish(Buffer.concat(sink ?? []));
        finish = null;
        sink = null;
      }
      if (padding > 0) {
        const n = Math.min(padding, buf.length);
        buf = buf.subarray(n);
        padding -= n;
        if (padding > 0) break;
      }
      if (buf.length < 512) break;
      const h = buf.subarray(0, 512);
      buf = buf.subarray(512);
      if (h[0] === 0) continue; // empty block at the end
      const size = parseInt(cstr(h, 124, 12).trim() || "0", 8);
      if (!Number.isFinite(size) || size < 0) throw new SkillRepoError("unreachable");
      left = size;
      padding = (512 - (size % 512)) % 512;
      const type = String.fromCharCode(h[156]!);
      if (type === "g" || type === "x" || type === "L") {
        if (size > 1_000_000) throw new SkillRepoError("too_big");
        sink = [];
        finish = (data) => {
          if (type === "L") longName = cstr(data, 0, data.length);
          else {
            const text = data.toString("utf8");
            if (type === "g") sha = /(?:^|\n)\d+ comment=([0-9a-f]{7,64})\n/.exec(text)?.[1] ?? sha;
            else longName = /(?:^|\n)\d+ path=([^\n]+)\n/.exec(text)?.[1] ?? longName;
          }
        };
        continue;
      }
      const prefix = cstr(h, 257, 5) === "ustar" ? cstr(h, 345, 155) : "";
      const full: string = longName ?? (prefix ? `${prefix}/${cstr(h, 0, 100)}` : cstr(h, 0, 100));
      longName = null;
      // The archive puts everything into one folder "name-branch/".
      const path = full.slice(full.indexOf("/") + 1);
      if ((type !== "0" && type !== "\0") || !path || path.includes("\0")) continue;
      if (files.size >= MAX_ENTRIES) throw new SkillRepoError("too_big");
      files.set(path, null);
      if (wanted(path) && size <= MAX_TEXT) {
        kept += size;
        if (kept > MAX_KEPT) throw new SkillRepoError("too_big");
        sink = [];
        finish = (data) => files.set(path, data.toString("utf8"));
      }
    }
  }
  return { files, sha };
}

/** Public connectors that the plugins describe in .mcp.json. */
export function pluginConnectors(files: Map<string, string | null>, path: string): { name: string; url: string }[] {
  const out = new Map<string, { name: string; url: string }>();
  for (const [p, text] of files) {
    if (!/(^|\/)\.mcp\.json$/.test(p) || !text || (path && !p.startsWith(`${path}/`))) continue;
    try {
      const json = JSON.parse(text) as { mcpServers?: unknown };
      const servers = (json.mcpServers ?? json) as Record<string, unknown>;
      for (const [key, v] of Object.entries(servers ?? {})) {
        const raw = v && typeof v === "object" ? (v as { url?: unknown }).url : null;
        const name = connectorName(key);
        const url = typeof raw === "string" ? connectorUrl(raw) : null;
        if (name && url && !out.has(url)) out.set(url, { name, url });
      }
    } catch {
      // Not valid JSON: the skills still work.
    }
  }
  return [...out.values()].slice(0, 20);
}

function archiveRequest(a: RepoAddress, token: string | null): { url: string; headers: Record<string, string> } {
  const ref = encodeURIComponent(a.ref || "HEAD");
  const headers: Record<string, string> = { "user-agent": "skills-import" };
  if (a.host === "github") {
    if (!token) return { url: `https://codeload.github.com/${a.repo}/tar.gz/${ref}`, headers };
    return { url: `https://api.github.com/repos/${a.repo}/tarball/${ref}`, headers: { ...headers, authorization: `Bearer ${token}`, accept: "application/vnd.github+json" } };
  }
  const url = `https://gitlab.com/api/v4/projects/${encodeURIComponent(a.repo)}/repository/archive.tar.gz?sha=${ref}`;
  return { url, headers: token ? { ...headers, "private-token": token } : headers };
}

async function* limited(body: ReadableStream<Uint8Array>): AsyncGenerator<Buffer> {
  let n = 0;
  for await (const part of body as unknown as AsyncIterable<Uint8Array>) {
    n += part.length;
    if (n > MAX_DOWNLOAD) throw new SkillRepoError("too_big");
    yield Buffer.from(part);
  }
}

/**
 * GitLab answers 406 to the built-in fetch: it marks every request "sec-fetch-mode: cors", which
 * GitLab takes for a file embedded in someone's page. A plain server request has no such mark.
 */
const plainGet = ((url: string, init: { headers: Record<string, string>; signal: AbortSignal }) =>
  new Promise<Response>((resolve, reject) => {
    get(url, { headers: init.headers, signal: init.signal }, (res) => {
      const status = res.statusCode ?? 500;
      const ok = status >= 200 && status < 300;
      if (!ok) res.resume();
      resolve(new Response(ok ? (Readable.toWeb(res) as ReadableStream<Uint8Array>) : null, { status: status < 200 ? 500 : status }));
    }).on("error", reject);
  })) as typeof fetch;

export async function loadRepoSkills(a: RepoAddress, token: string | null, fetchFn: typeof fetch = a.host === "gitlab" ? plainGet : fetch): Promise<RepoContent> {
  const { url, headers } = archiveRequest(a, token);
  try {
    const res = await fetchFn(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
    if (!res.ok || !res.body) {
      await res.body?.cancel().catch(() => undefined);
      if (res.status === 401 || (res.status === 403 && token)) throw new SkillRepoError("no_access");
      if (res.status === 403 || res.status === 429) throw new SkillRepoError("busy");
      if (res.status === 404 || res.status === 400 || res.status === 422) throw new SkillRepoError("not_found");
      throw new SkillRepoError("unreachable");
    }
    const source = Readable.from(limited(res.body));
    const gunzip = createGunzip();
    source.on("error", (e) => gunzip.destroy(e));
    const { files, sha } = await readTar(source.pipe(gunzip));
    const skills = findSkills(files, a.path);
    if (!skills.length) throw new SkillRepoError("no_skills");
    return { sha, skills, connectors: pluginConnectors(files, a.path) };
  } catch (err) {
    if (err instanceof SkillRepoError) throw err;
    throw new SkillRepoError("unreachable");
  }
}
