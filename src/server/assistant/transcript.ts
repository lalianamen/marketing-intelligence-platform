import type { TranscriptEntry } from "./chat";

// Turns the shared conversation into one AI's own message format. The AI sees what the person
// wrote, its own earlier answers as its own, the other AIs' answers marked with their names,
// and every piece of platform data fetched so far (so switching AI loses nothing).

export const MAX_ENTRIES = 400;
const MAX_RESULT_IN_HISTORY = 20_000;

function dataBlock(e: TranscriptEntry): string {
  if (!e.tools?.length) return "";
  const lines = e.tools.map((t) => {
    const result = t.result.length > MAX_RESULT_IN_HISTORY ? `${t.result.slice(0, MAX_RESULT_IN_HISTORY)}… (cut)` : t.result;
    return `- ${t.name} ${JSON.stringify(t.input ?? {})}\n  → ${result}`;
  });
  return `\n\n[Platform data fetched for this answer]\n${lines.join("\n")}`;
}

/** Plain role/text messages; consecutive ones of the same role are joined. Always ends with the person's side. */
export function transcriptMessages(entries: TranscriptEntry[], selfLabel: string, firstFacts: (question: string) => string): { role: "user" | "assistant"; content: string }[] {
  const out: { role: "user" | "assistant"; content: string }[] = [];
  let firstUserSeen = false;
  for (const e of entries.slice(-MAX_ENTRIES)) {
    let role: "user" | "assistant";
    let content: string;
    if (e.role === "user") {
      role = "user";
      content = firstUserSeen ? `[The person]: ${e.text}` : firstFacts(e.text);
      firstUserSeen = true;
    } else if (e.label === selfLabel) {
      role = "assistant";
      content = `${e.text}${dataBlock(e)}`;
    } else {
      role = "user";
      content = `[${e.label ?? "Another AI"}]: ${e.text}${dataBlock(e)}`;
    }
    if (!content.trim()) continue;
    const last = out[out.length - 1];
    if (last && last.role === role) last.content += `\n\n${content}`;
    else out.push({ role, content });
  }
  if (out[0]?.role !== "user") out.unshift({ role: "user", content: firstFacts("(continue the conversation below)") });
  if (out[out.length - 1]?.role !== "user") out.push({ role: "user", content: "[The person]: Continue." });
  return out;
}

/** Checks the shape of a transcript sent by the page; anything odd is dropped. */
export function parseTranscript(v: unknown): TranscriptEntry[] {
  if (!Array.isArray(v)) return [];
  const out: TranscriptEntry[] = [];
  for (const raw of v.slice(-MAX_ENTRIES)) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    if ((r.role !== "user" && r.role !== "ai") || typeof r.text !== "string") continue;
    const e: TranscriptEntry = { role: r.role, text: r.text.slice(0, 200_000) };
    if (typeof r.label === "string") e.label = r.label.slice(0, 120);
    if (Array.isArray(r.tools)) {
      e.tools = r.tools
        .filter((t): t is Record<string, unknown> => !!t && typeof t === "object" && typeof (t as Record<string, unknown>).name === "string")
        .slice(0, 100)
        .map((t) => ({ name: String(t.name).slice(0, 60), input: t.input ?? {}, result: typeof t.result === "string" ? t.result.slice(0, 80_000) : "" }));
    }
    out.push(e);
  }
  return out;
}

/** Instructions for one AI taking part in a discussion with others. */
export function discussionPrompt(selfLabel: string, others: string[]): string {
  return `You are ${selfLabel}, one of several AIs discussing the person's question in one shared chat. The others: ${others.join(", ")}. Messages from them are marked with their names; messages from the person are marked [The person].
- Build on what was already said and on the data already fetched; fetch more data with the tools when needed.
- Check the others' claims and numbers. Say plainly where you agree and where you do not, and why.
- Ask another AI a direct question by name when something is unclear, and answer questions addressed to you.
- If the person writes something, it takes priority: follow it.
- Keep each turn focused: what is new from you, at most a few short paragraphs.
- When the question is fully answered and you agree with the others, give the final joint answer and end your message with [[DONE]].`;
}
