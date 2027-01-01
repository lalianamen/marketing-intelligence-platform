import { Readable } from "node:stream";
import { gzipSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { findSkills, parseRepoAddress, parseSkillFile, readSkill, repoUrl, type SkillForRun, skillsPrompt, uniqueSkillNames } from "@/lib/assistant/skills";
import { loadRepoSkills, readTar, SkillRepoError } from "@/server/assistant/skillRepo";
import { anthropicExtras } from "@/server/assistant/anthropic";
import { NO_OPTIONS } from "@/server/assistant/chat";

/** One tar entry. */
function entry(name: string, data: string, type = "0"): Buffer {
  const body = Buffer.from(data);
  const h = Buffer.alloc(512);
  h.write(name.slice(0, 100), 0);
  h.write(body.length.toString(8).padStart(11, "0"), 124);
  h.write(type, 156);
  h.write("ustar", 257);
  return Buffer.concat([h, body, Buffer.alloc((512 - (body.length % 512)) % 512)]);
}
const pax = (key: string, value: string) => {
  const rest = ` ${key}=${value}\n`;
  let n = rest.length + 2;
  while (`${n}${rest}`.length !== n) n++;
  return `${n}${rest}`;
};
const skill = (name: string, about: string, body = "Do it well.") => `---\nname: ${name}\ndescription: ${about}\n---\n\n${body}\n`;

describe("repository addresses", () => {
  it("reads what people paste", () => {
    const gh = (repo: string, ref = "", path = "") => ({ host: "github", repo, ref, path });
    expect(parseRepoAddress("https://github.com/a/b")).toEqual(gh("a/b"));
    expect(parseRepoAddress(" github.com/a/b.git ")).toEqual(gh("a/b"));
    expect(parseRepoAddress("a/b")).toEqual(gh("a/b"));
    expect(parseRepoAddress("git@github.com:a/b.git")).toEqual(gh("a/b"));
    expect(parseRepoAddress("https://github.com/a/b/tree/main/plugins/x?tab=readme")).toEqual(gh("a/b", "main", "plugins/x"));
    expect(parseRepoAddress("https://github.com/a/b/blob/main/skills/x/SKILL.md")).toEqual(gh("a/b", "main", "skills/x"));
    expect(parseRepoAddress("https://gitlab.com/g/sub/b/-/tree/dev/skills")).toEqual({ host: "gitlab", repo: "g/sub/b", ref: "dev", path: "skills" });
  });

  it("refuses other sites and tricks with the path", () => {
    for (const bad of ["", "hello", "https://example.com/a/b", "https://github.com.evil.io/a/b", "http://127.0.0.1/a/b", "https://github.com/a", "https://github.com/a/..", "https://github.com/a/b%2f..%2fc", "https://github.com/a/b/tree/main/..%2f..", "file:///etc/passwd"]) {
      expect(parseRepoAddress(bad), bad).toBeNull();
    }
  });

  it("links back to the place in the repository", () => {
    expect(repoUrl({ host: "github", repo: "a/b", ref: "", path: "" })).toBe("https://github.com/a/b");
    expect(repoUrl({ host: "gitlab", repo: "a/b", ref: "dev", path: "x y" })).toBe("https://gitlab.com/a/b/-/tree/dev/x%20y");
  });
});

describe("skill files", () => {
  it("reads the header in the forms skills use", () => {
    expect(parseSkillFile('---\nname: a\ndescription: "Says \\"hi\\": always"\nmetadata:\n  version: 1\n---\nText')).toEqual({ name: "a", description: 'Says "hi": always', body: "Text" });
    expect(parseSkillFile("---\r\nname: 'it''s'\r\ndescription: >-\r\n  one\r\n  two\r\n\r\n---\r\nText").description).toBe("one two");
    expect(parseSkillFile("---\nname: b\ndescription: first\n  second\n---\nText").description).toBe("first second");
    expect(parseSkillFile("Just text")).toEqual({ name: "", description: "", body: "Just text" });
  });

  it("finds skills, their own extra files, plugin commands, and drops copies", () => {
    const files = new Map<string, string | null>([
      ["README.md", "x"],
      ["skills/one/SKILL.md", skill("one", "First")],
      ["skills/one/references/more.md", "More"],
      ["skills/one/scripts/run.py", null],
      ["skills/one/inner/SKILL.md", skill("inner", "Nested")],
      ["skills/one/inner/own.md", "Inner file"],
      [".agents/skills/one/SKILL.md", skill("one", "First")],
      ["plug/.claude-plugin/plugin.json", "{}"],
      ["plug/commands/report.md", "---\ndescription: Makes a report\n---\nMake it"],
      ["docs/commands/other.md", "not a command"],
    ]);
    const found = findSkills(files);
    expect(found.map((s) => s.name).sort()).toEqual(["inner", "one", "report"]);
    expect(findSkills(files, "skills/one").map((s) => s.name)).toEqual(["one", "inner"]);
    const one = findSkills(files, "skills/one")[0]!;
    expect(one.files).toEqual([{ path: "references/more.md", text: "More" }]);
    expect(one.hasPrograms).toBe(true);
    expect(findSkills(files, "skills/on")).toEqual([]);
  });
});

describe("reading a repository", () => {
  const long = `b-main/${"d/".repeat(60)}SKILL.md`;
  const tar = Buffer.concat([
    entry("pax_global_header", pax("comment", "a".repeat(40)), "g"),
    entry("b-main/", "", "5"),
    entry("b-main/skills/one/SKILL.md", skill("one", "First")),
    entry("b-main/skills/one/run.sh", "echo"),
    entry("b-main/skills/link/SKILL.md", "", "2"),
    entry("x", pax("path", long), "x"),
    entry("short", skill("deep", "Long path")),
    entry("b-main/.mcp.json", JSON.stringify({ mcpServers: { Slack: { type: "http", url: "https://mcp.slack.com/mcp" }, local: { command: "node" }, bad: { url: "http://10.0.0.1/mcp" } } })),
    Buffer.alloc(1024),
  ]);

  it("reads the archive the same however it is cut into pieces", async () => {
    const whole = await readTar(Readable.from([tar]));
    for (const size of [1, 7, 511, 513]) {
      const parts: Buffer[] = [];
      for (let i = 0; i < tar.length; i += size) parts.push(tar.subarray(i, i + size));
      expect(await readTar(Readable.from(parts))).toEqual(whole);
    }
    expect(whole.sha).toBe("a".repeat(40));
    expect(whole.files.get("skills/one/run.sh")).toBeNull();
    expect(whole.files.has("skills/link/SKILL.md")).toBe(false);
  });

  const at = { host: "github" as const, repo: "a/b", ref: "", path: "" };
  const reply = (status: number, body: Buffer | null = null) => vi.fn(async () => new Response(body ? new Uint8Array(body) : null, { status })) as unknown as typeof fetch & ReturnType<typeof vi.fn>;

  it("returns skills and public connectors; the token goes only to the site's own API", async () => {
    const open = reply(200, gzipSync(tar));
    const r = await loadRepoSkills(at, null, open);
    expect(r.skills.map((s) => s.name).sort()).toEqual(["deep", "one"]);
    expect(r.connectors).toEqual([{ name: "slack", url: "https://mcp.slack.com/mcp" }]);
    expect(open.mock.calls[0]![0]).toBe("https://codeload.github.com/a/b/tar.gz/HEAD");
    const closed = reply(200, gzipSync(tar));
    await loadRepoSkills(at, "tkn", closed);
    expect(closed.mock.calls[0]![0]).toBe("https://api.github.com/repos/a/b/tarball/HEAD");
    expect(closed.mock.calls[0]![1].headers.authorization).toBe("Bearer tkn");
  });

  it("says what went wrong", async () => {
    const problem = (f: typeof fetch, token: string | null = null) => loadRepoSkills(at, token, f).then(() => null, (e: SkillRepoError) => e.problem);
    expect(await problem(reply(404))).toBe("not_found");
    expect(await problem(reply(401), "t")).toBe("no_access");
    expect(await problem(reply(429))).toBe("busy");
    expect(await problem(reply(200, Buffer.from("not an archive")))).toBe("unreachable");
    expect(await problem(reply(200, gzipSync(Buffer.concat([entry("b/README.md", "hi"), Buffer.alloc(1024)]))))).toBe("no_skills");
  });
});

describe("skills in an AI request", () => {
  const s = (name: string, source = "the person"): SkillForRun => ({ name, source, description: `About ${name}`, body: `Body of ${name}`, files: [{ path: "a.md", text: "A" }] });

  it("keeps names apart and gives the text only on request", () => {
    const list = uniqueSkillNames([s("SEO"), s("seo", "a/b"), s("seo", "a/b")]);
    expect(list.map((x) => x.name)).toEqual(["SEO", "seo (a/b)", "seo (a/b, 2)"]);
    const prompt = skillsPrompt(list);
    expect(prompt).toContain('- "seo (a/b)": About seo');
    expect(prompt).not.toContain("Body of");
    expect(JSON.parse(readSkill(list, { name: "SEO (a/b)" }))).toMatchObject({ from: "a/b", instructions: "Body of seo", more_files: ["a.md"] });
    expect(JSON.parse(readSkill(list, { name: "seo", file: "./a.md" })).text).toBe("A");
    expect(JSON.parse(readSkill(list, { name: "seo", file: "../x" })).error).toBeTruthy();
    expect(JSON.parse(readSkill(list, null)).skills).toHaveLength(3);
  });

  it("goes to Claude as a separate part, and not at all without skills", () => {
    expect(anthropicExtras("claude-opus-5-6", [], { ...NO_OPTIONS, skills: "LIST" }).system.map((x) => x.text)).toContain("LIST");
    expect(anthropicExtras("claude-opus-5-6", [], NO_OPTIONS).system).toHaveLength(1);
  });
});
