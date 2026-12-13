import type { ToolDef } from "./tools";

// Provider-neutral shape of one Assistant turn. Each provider adapter (Claude now; OpenAI,
// Gemini later) turns the person's question plus the earlier conversation into an answer,
// calling the platform's data tools as needed, and returns the messages it added. The
// conversation itself is provider-specific and opaque to the page.

export type ChatEvent =
  | { type: "text"; text: string }
  | { type: "status"; text: string }
  | { type: "done"; appended: unknown[]; more?: boolean }
  | { type: "error"; message: string };

/** How hard the AI thinks: normal for everyday questions, deep / max for whole-business analysis. */
export type Depth = "normal" | "deep" | "max";
export const DEPTHS: Depth[] = ["normal", "deep", "max"];

export type ProviderChat = (args: {
  model: string;
  history: unknown[];
  /** The new question; null = continue the previous answer where it stopped. */
  userContent: string | null;
  depth: Depth;
  /** Stop between steps after this time (ms since epoch) and report more: true; the page continues. */
  deadline: number;
  tools: ToolDef[];
  runTool: (name: string, input: unknown) => Promise<string>;
  emit: (ev: ChatEvent) => void;
  signal?: AbortSignal;
}) => Promise<{ appended: unknown[]; more: boolean }>;

// Never changes between requests (it is part of what the AI's earlier reasoning is tied to,
// and of the prompt cache). Per-conversation facts go into the first user message instead.
export const ASSISTANT_SYSTEM_PROMPT = `You are the analytics assistant inside a marketing analytics platform. You help a business owner understand their own marketing and sales data.

How to work:
- Get numbers only through the tools. Never invent or estimate a number you did not get from a tool. If the data is not there, say so and say which source would provide it.
- Start with list_metrics when you do not yet know which metric ids exist. Use get_data_status before drawing conclusions about the most recent days.
- Always say which period and which source each number comes from. Compare with the previous period when it helps.
- Rates and averages come from period totals (the tools already do this).
- Data marked as sample data is not real: say so if you use it.
- People in the funnel are anonymous. Do not try to identify anyone.

How to answer:
- Answer in the language the person writes in.
- Be short and concrete: the answer first, then the 2-5 numbers that support it, then one practical next step if useful.
- Plain text with short "-" lists. No tables, no headings, no code.`;

/** First user message of a conversation: the facts about the company, then the question. */
export function firstUserContent(company: { name: string; website: string | null; timezone: string; business_type?: string | null }, today: string, question: string): string {
  const facts = [
    `Company: ${company.name}`,
    company.website ? `Website: ${company.website}` : null,
    company.business_type ? `Business type: ${company.business_type}` : null,
    `Time zone: ${company.timezone}`,
    `Today: ${today} (data is usually complete up to yesterday)`,
  ].filter(Boolean);
  return `${facts.join("\n")}\n\nQuestion: ${question}`;
}

export const MAX_QUESTION_CHARS = 20000;
/** Above this the conversation is too long to send again (the hosting's request size limit is 4.5 MB). */
export const MAX_HISTORY_BYTES = 4_000_000;
