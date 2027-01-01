"use client";

import { useEffect, useRef, useState } from "react";
import type { ModelOption, ProviderId } from "@/lib/assistant/providers";
import { PREPARE_ADS, readPrepared } from "@/lib/assistant/adRequest";
import { AdDraftCard } from "./assistant/AdDraftCard";
import { AppLink } from "./AppLink";
import { VoiceInput } from "./VoiceInput";
import { tk } from "@/lib/i18n";
import { useT } from "./I18nProvider";

// The Assistant's chat window. One shared conversation for every AI the person connected:
// switching AI keeps it, and in t("Discussion") mode several AIs answer in turn, question each
// other and the person can step in at any time. The conversation lives in this browser tab
// only; nothing is stored on the platform.

interface ToolRecord {
  name: string;
  input: unknown;
  result: string;
}

interface Msg {
  id: number;
  role: "user" | "ai";
  text: string;
  label?: string;
  thinking?: string;
  tools?: ToolRecord[];
  steps?: string[];
  files?: { id: string; name: string; image: boolean }[];
  /** Why this turn failed (shown to the person, never sent to the AIs). */
  errorText?: string;
}

interface Slot {
  provider: ProviderId;
  model: string;
}

export interface ChatProvider {
  id: ProviderId;
  label: string;
  kind: "direct" | "aggregator";
  models: ModelOption[];
  defaultModel: string;
  extras: string;
}

const EXAMPLES = [
  tk("What changed in the last 28 days compared to the 28 days before?"),
  tk("Which traffic source brings the most sales?"),
  tk("Where do people drop off before paying?"),
  tk("Is all my data up to date?"),
];

/** Put into the question box, so the person adds the city and the amount before asking. */
const AD_EXAMPLES = [
  tk("I want more calls from my city. Prepare an ad for $20 a day."),
  tk("Make an ad for my main service in Glendale, CA, for two weeks."),
];

const PROVIDER_STORE = "mip_assistant_provider";
const MODEL_STORE = "mip_assistant_model";
const DONE = "[[DONE]]";
const STEP_NAMES: Record<string, string> = {
  list_metrics: tk("Looked up which numbers exist"),
  get_metrics: tk("Calculated numbers"),
  get_campaigns: tk("Read campaigns"),
  get_funnel: tk("Read the funnel"),
  get_data_status: tk("Checked data freshness"),
  use_skill: tk("Used a skill"),
  [PREPARE_ADS]: tk("Prepared the ads"),
};

let nextId = 1;

/**
 * examples: ready questions of the company's business pack (English texts, translated here).
 * ads: the person may make ads here. ask: a request from another page, put into the question box.
 */
export function AssistantChat({ companyId, companyName, providers, examples, ads = false, ask: asked = "" }: { companyId: string; companyName: string; providers: ChatProvider[]; examples?: string[]; ads?: boolean; ask?: string }) {
  const [lists, setLists] = useState<Partial<Record<ProviderId, { models: ModelOption[]; defaultModel: string; warning?: string }>>>(() =>
    Object.fromEntries(providers.map((p) => [p.id, { models: p.models, defaultModel: p.defaultModel }])),
  );
  const [primary, setPrimary] = useState<Slot>({ provider: providers[0]!.id, model: providers[0]!.defaultModel });
  const [mode, setMode] = useState<"single" | "discussion">("single");
  const t = useT();
  const [partners, setPartners] = useState<Slot[]>([]);
  const [rounds, setRounds] = useState(3);
  const [messages, setMessagesState] = useState<Msg[]>([]);
  const msgsRef = useRef<Msg[]>([]);
  const [input, setInput] = useState(asked);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [depth, setDepth] = useState<"normal" | "deep" | "max">("normal");
  const [status, setStatus] = useState<string | null>(null);
  const [canContinueTalk, setCanContinueTalk] = useState(false);
  const containerRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const stopRef = useRef(false);
  const endRef = useRef<HTMLDivElement | null>(null);

  const setMessages = (fn: (m: Msg[]) => Msg[]) => {
    msgsRef.current = fn(msgsRef.current);
    setMessagesState(msgsRef.current);
  };
  const patch = (id: number, fn: (m: Msg) => Msg) => setMessages((ms) => ms.map((m) => (m.id === id ? fn(m) : m)));

  useEffect(() => {
    const saved = window.localStorage.getItem(PROVIDER_STORE);
    const p = providers.find((x) => x.id === saved) ?? providers[0]!;
    setPrimary({ provider: p.id, model: window.localStorage.getItem(`${MODEL_STORE}:${p.id}`) ?? p.defaultModel });
  }, [providers]);

  // Full model lists from each connected account.
  useEffect(() => {
    let cancelled = false;
    for (const p of providers) {
      void fetch(`/api/assistant/models?provider=${p.id}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((j: { models?: ModelOption[]; defaultModel?: string; warning?: string } | null) => {
          if (cancelled || !j?.models?.length) return;
          const models = j.models;
          const def = j.defaultModel ?? models[0]!.id;
          setLists((l) => ({ ...l, [p.id]: { models, defaultModel: def, warning: j.warning } }));
          const fix = (s: Slot) => (s.provider === p.id && !models.some((x) => x.id === s.model) ? { ...s, model: def } : s);
          setPrimary(fix);
          setPartners((ps) => ps.map(fix));
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [providers]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages, status]);

  const providerInfo = (id: ProviderId) => providers.find((p) => p.id === id)!;
  const defaultFor = (id: ProviderId) => lists[id]?.defaultModel || providerInfo(id).defaultModel || lists[id]?.models[0]?.id || "";
  const labelOf = (s: Slot) => {
    const info = providerInfo(s.provider);
    const m = lists[s.provider]?.models.find((x) => x.id === s.model);
    const name = m && m.label !== m.id ? m.label : s.model;
    return info.kind === "aggregator" ? `${name} (${info.label})` : name;
  };
  /** Names for everyone in the discussion; the same model twice becomes "Name", "Name #2". */
  const teamLabels = (team: Slot[]) => {
    const seen = new Map<string, number>();
    return team.map((s) => {
      const base = labelOf(s);
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      return n === 1 ? base : `${base} #${n}`;
    });
  };
  /** A new participant: an AI company not in the discussion yet, else a model not used yet, else a copy. */
  function nextPartner(): Slot {
    const team = [primary, ...partners];
    const freeProvider = providers.find((p) => !team.some((t) => t.provider === p.id));
    if (freeProvider) return { provider: freeProvider.id, model: defaultFor(freeProvider.id) };
    for (const p of providers) {
      const m = (lists[p.id]?.models ?? []).find((x) => !team.some((t) => t.provider === p.id && t.model === x.id));
      if (m) return { provider: p.id, model: m.id };
    }
    return { ...primary };
  }

  function pickPrimary(next: Slot) {
    setPrimary(next);
    window.localStorage.setItem(PROVIDER_STORE, next.provider);
    window.localStorage.setItem(`${MODEL_STORE}:${next.provider}`, next.model);
  }

  function startDiscussionMode() {
    setMode("discussion");
    if (partners.length === 0) {
      const other = providers.find((p) => p.id !== primary.provider);
      if (other) setPartners([{ provider: other.id, model: defaultFor(other.id) }]);
      else {
        // One provider only: two different models of it.
        const alt = (lists[primary.provider]?.models ?? []).find((m) => m.id !== primary.model);
        setPartners([{ provider: primary.provider, model: alt?.id ?? primary.model }]);
      }
    }
  }

  function newChat() {
    stop();
    setMessages(() => []);
    containerRef.current = null;
    setCanContinueTalk(false);
    setStatus(null);
  }

  function stop() {
    stopRef.current = true;
    abortRef.current?.abort();
  }

  function transcript() {
    return msgsRef.current
      .filter((m) => m.role === "user" || m.text.trim() || m.tools?.length)
      .map((m) => (m.role === "user" ? { role: "user", text: m.text } : { role: "ai", text: m.text.replace(DONE, "").trim(), label: m.label, tools: m.tools ?? [] }));
  }

  /** One AI's turn: streams its answer into a new message; long analyses continue by themselves. */
  async function runTurn(slot: Slot, label: string, others: string[]): Promise<{ ok: boolean; text: string }> {
    const id = nextId++;
    const conversation = transcript();
    setMessages((ms) => [...ms, { id, role: "ai", text: "", label }]);
    const fail = (message: string) => patch(id, (m) => ({ ...m, errorText: m.errorText ? `${m.errorText}\n${message}` : message }));
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    let pending: unknown[] = [];
    let text = "";
    try {
      for (;;) {
        const res = await fetch("/api/assistant/chat", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            companyId,
            provider: slot.provider,
            model: slot.model,
            self: label,
            discussion: others,
            depth,
            transcript: conversation,
            pending,
            container: slot.provider === "anthropic" ? containerRef.current : null,
          }),
          signal: ctrl.signal,
        });
        if (!res.ok || !res.body) {
          const err = (await res.json().catch(() => null)) as { error?: string } | null;
          fail(t(err?.error ?? "Something went wrong. Please try again."));
          return { ok: false, text };
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = "";
        let more = false;
        let finished = false;
        while (!finished) {
          const chunk = await reader.read();
          if (chunk.done) break;
          buf += decoder.decode(chunk.value, { stream: true });
          let nl: number;
          while ((nl = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, nl).trim();
            buf = buf.slice(nl + 1);
            if (!line) continue;
            const ev = JSON.parse(line) as {
              type: string;
              text?: string;
              message?: string;
              name?: string;
              input?: unknown;
              appended?: unknown[];
              more?: boolean;
              container?: string | null;
              tools?: ToolRecord[];
              fileId?: string;
              image?: boolean;
            };
            if (ev.type === "text" && ev.text) {
              const chunk = ev.text;
              text += chunk;
              setStatus(null);
              patch(id, (m) => ({ ...m, text: m.text + chunk }));
            } else if (ev.type === "thinking" && ev.text) {
              const chunk = ev.text;
              patch(id, (m) => ({ ...m, thinking: (m.thinking ?? "") + chunk }));
            } else if (ev.type === "tool" && ev.name) {
              const known = STEP_NAMES[ev.name];
              const skill = ev.name === "use_skill" ? (ev.input as { name?: unknown } | null | undefined)?.name : null;
              const step = `${known ? t(known) : ev.name}${typeof skill === "string" ? `: ${skill.slice(0, 80)}` : ""}`;
              patch(id, (m) => ({ ...m, steps: [...(m.steps ?? []), step] }));
            } else if (ev.type === "status" && ev.text) setStatus(`${label}: ${t(ev.text)}`);
            else if (ev.type === "file" && ev.fileId) {
              const f = { id: ev.fileId, name: ev.name ?? "file", image: ev.image === true };
              patch(id, (m) => ({ ...m, files: [...(m.files ?? []), f] }));
            } else if (ev.type === "done" && ev.appended) {
              const tools = ev.tools ?? [];
              patch(id, (m) => ({ ...m, tools: [...(m.tools ?? []), ...tools] }));
              pending = [...pending, ...ev.appended];
              if (slot.provider === "anthropic" && ev.container) containerRef.current = ev.container;
              more = ev.more === true;
              finished = true;
            } else if (ev.type === "error") {
              fail(t(ev.message ?? "Something went wrong. Please try again."));
              return { ok: false, text };
            }
          }
        }
        if (!finished) {
          fail(t("The connection was interrupted. Please ask again."));
          return { ok: false, text };
        }
        if (!more) return { ok: true, text };
        setStatus(`${label}: ${t("Continuing the analysis")}`);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") fail(t("Stopped."));
      else fail(t("The connection was interrupted. Please ask again."));
      return { ok: false, text };
    }
  }

  async function discuss(roundCount: number) {
    const team = [primary, ...partners];
    const labels = teamLabels(team);
    let agreed = 0;
    // An AI that fails (no credit, wrong key, model error) sits out the rest of this run; the
    // others go on. If all fail, the discussion stops.
    const failed = new Set<number>();
    setCanContinueTalk(false);
    outer: for (let r = 0; r < roundCount; r++) {
      for (let i = 0; i < team.length; i++) {
        if (stopRef.current) break outer;
        if (failed.has(i)) continue;
        setStatus(`${t("Round {n} of {total}", { n: r + 1, total: roundCount })} · ${labels[i]}`);
        const res = await runTurn(team[i]!, labels[i]!, labels.filter((_, j) => j !== i && !failed.has(j)));
        if (stopRef.current) break outer;
        if (!res.ok) {
          failed.add(i);
          if (failed.size >= team.length) break outer;
          continue;
        }
        agreed = res.text.includes(DONE) ? agreed + 1 : 0;
        if (agreed >= team.length - failed.size) break outer;
      }
    }
    setCanContinueTalk(true);
  }

  async function ask(question: string) {
    const q = question.trim();
    if (!q) return;
    setInput("");
    // During a discussion the person can step in: the next AI reads it first.
    if (busy) {
      if (mode === "discussion") setMessages((ms) => [...ms, { id: nextId++, role: "user", text: q }]);
      return;
    }
    setMessages((ms) => [...ms, { id: nextId++, role: "user", text: q }]);
    await run(() => (mode === "discussion" ? discuss(rounds) : runTurn(primary, labelOf(primary), []).then(() => undefined)));
  }

  async function run(fn: () => Promise<void>) {
    stopRef.current = false;
    setBusy(true);
    setStatus(t("Starting"));
    try {
      await fn();
    } finally {
      setBusy(false);
      setStatus(null);
    }
  }

  /** The ads prepared in this answer: the last ones, when it prepared them more than once. */
  const preparedIn = (m: Msg) => (m.tools ?? []).map((x) => readPrepared(x.name, x.result)).filter((x) => x !== null).at(-1) ?? null;
  const lastDraft = messages.map(preparedIn).filter((x) => x !== null).at(-1)?.draft;
  const info = providerInfo(primary.provider);
  const current = lists[primary.provider]?.models.find((m) => m.id === primary.model);
  const SlotPicker = ({ slot, onChange, testid, modelOnly = false }: { slot: Slot; onChange: (s: Slot) => void; testid: string; modelOnly?: boolean }) => {
    const models = lists[slot.provider]?.models ?? [];
    return (
      <span className="inline-flex flex-wrap items-center gap-1.5">
        {!modelOnly && <select
          value={slot.provider}
          onChange={(e) => {
            const p = e.target.value as ProviderId;
            onChange({ provider: p, model: window.localStorage.getItem(`${MODEL_STORE}:${p}`) ?? defaultFor(p) });
          }}
          disabled={busy}
          className="rounded-lg border border-gray-300 px-3 py-2 text-sm"
          data-testid={`${testid}-provider`}
        >
          {providers.map((p) => (
            <option key={p.id} value={p.id}>{p.label}</option>
          ))}
        </select>}
        <select aria-label={t("Model")} value={slot.model} onChange={(e) => onChange({ ...slot, model: e.target.value })} disabled={busy} className="max-w-[14rem] rounded-lg border border-gray-300 px-3 py-2 text-sm" data-testid={`${testid}-model`}>
          {!models.some((m) => m.id === slot.model) && slot.model && <option value={slot.model}>{slot.model}</option>}
          {models.map((m) => (
            <option key={m.id} value={m.id}>{m.label}</option>
          ))}
        </select>
      </span>
    );
  };

  return (
    <div className="flex min-h-[60vh] flex-col rounded-xl border border-gray-200 bg-white" data-testid="assistant-chat">
      <div className="flex flex-wrap items-center gap-2 border-b border-gray-100 px-4 py-3" data-testid="assistants">
        <p className="mr-1 text-[15px] font-semibold text-gray-900">{t("Your assistants: {n}", { n: providers.length })}</p>
        {providers.map((p) => {
          const on = mode === "single" ? primary.provider === p.id : [primary, ...partners].some((s) => s.provider === p.id);
          return (
            <button
              key={p.id}
              type="button"
              aria-pressed={on}
              disabled={busy || mode === "discussion"}
              onClick={() => pickPrimary({ provider: p.id, model: window.localStorage.getItem(`${MODEL_STORE}:${p.id}`) ?? defaultFor(p.id) })}
              className={`min-h-11 rounded-xl px-3.5 py-2 text-[15px] font-medium ${on ? "bg-brand-50 text-brand-700 ring-2 ring-brand-500" : "text-gray-800 ring-1 ring-gray-300 hover:bg-gray-50"}`}
              data-testid={`assistant-${p.id}`}
            >
              {p.label}
            </button>
          );
        })}
        <AppLink href="/app/ai" className="inline-flex min-h-11 items-center rounded-xl px-3 text-[15px] font-medium text-brand-700 hover:bg-gray-50" data-testid="add-ai">{t("+ Add an AI")}</AppLink>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="inline-flex overflow-hidden rounded-lg ring-1 ring-gray-300" role="group">
            <button type="button" onClick={() => setMode("single")} disabled={busy} className={`px-2.5 py-1 text-xs ${mode === "single" ? "bg-brand-600 text-white" : "text-gray-700 hover:bg-gray-50"}`} data-testid="mode-single">{t("One AI")}</button>
            <button type="button" onClick={startDiscussionMode} disabled={busy} className={`px-2.5 py-1 text-xs ${mode === "discussion" ? "bg-brand-600 text-white" : "text-gray-700 hover:bg-gray-50"}`} data-testid="mode-discussion">{t("Discussion")}</button>
          </span>
          <SlotPicker slot={primary} onChange={pickPrimary} testid="assistant" modelOnly={mode === "single"} />
          {current?.note && mode === "single" && <span className="hidden text-xs text-gray-500 xl:inline">{t(current.note)}</span>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-sm">
            <span className="text-gray-600">{t("Depth")}</span>
            <select value={depth} onChange={(e) => setDepth(e.target.value as "normal" | "deep" | "max")} className="rounded-lg border border-gray-300 px-3 py-2 text-sm" data-testid="assistant-depth">
              <option value="normal">{t("Normal")}</option>
              <option value="deep">{t("Deep analysis")}</option>
              <option value="max">{t("Maximum (slowest)")}</option>
            </select>
          </label>
          {busy && (
            <button type="button" onClick={stop} className="rounded-lg px-2.5 py-1 text-xs text-red-700 ring-1 ring-red-300 hover:bg-red-50" data-testid="assistant-stop">{t("Stop")}</button>
          )}
          <AppLink href="/app/ai/settings" className="rounded-lg px-2.5 py-1 text-xs text-gray-600 ring-1 ring-gray-300 hover:bg-gray-50" data-testid="assistant-settings-link">{t("AI settings")}</AppLink>
          {messages.length > 0 && (
            <button type="button" onClick={newChat} className="rounded-lg px-2.5 py-1 text-xs text-gray-600 ring-1 ring-gray-300 hover:bg-gray-50">{t("New conversation")}</button>
          )}
        </div>
      </div>

      {mode === "discussion" && (
        <div className="flex flex-wrap items-center gap-2 border-b border-gray-100 bg-gray-50 px-4 py-2 text-sm" data-testid="discussion-setup">
          <span className="text-gray-600">{t("With")}</span>
          {partners.map((p, i) => (
            <span key={i} className="inline-flex items-center gap-1">
              <SlotPicker slot={p} onChange={(s) => setPartners((ps) => ps.map((x, j) => (j === i ? s : x)))} testid={`partner-${i}`} />
              {partners.length > 1 && (
                <button type="button" disabled={busy} onClick={() => setPartners((ps) => ps.filter((_, j) => j !== i))} className="px-1 text-gray-400 hover:text-red-600" aria-label={t("Remove")}>×</button>
              )}
            </span>
          ))}
          <button type="button" disabled={busy} onClick={() => setPartners((ps) => [...ps, nextPartner()])} className="rounded-lg px-2 py-1 text-xs text-brand-700 ring-1 ring-brand-200 hover:bg-brand-50" data-testid="add-partner">+ AI</button>
          <label className="ml-auto flex items-center gap-2">
            <span className="text-gray-600">{t("Rounds")}</span>
            <select value={rounds} onChange={(e) => setRounds(Number(e.target.value))} disabled={busy} className="rounded-lg border border-gray-300 px-3 py-2 text-sm" data-testid="discussion-rounds">
              {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>{n}</option>
              ))}
            </select>
          </label>
          <span className="w-full text-xs text-gray-500">
            {t("The AIs answer in turn, check each other and ask each other questions. Write at any time to step in. They stop after the rounds, or earlier when they agree.")}{" "}
            <span className="font-medium text-gray-700" data-testid="discussion-cost">
              {t("{n} AIs × {r} round(s) = up to {total} paid answers, each billed to that AI's own key.", { n: partners.length + 1, r: rounds, total: (partners.length + 1) * rounds })}
            </span>
          </span>
        </div>
      )}

      <p className="border-b border-gray-100 px-4 py-1.5 text-xs text-gray-500" data-testid="assistant-extras">
        {info.label}: {t(info.extras)}
        {lists[primary.provider]?.warning ? ` ${t(lists[primary.provider]!.warning!)}` : ""}
      </p>

      <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {messages.length === 0 && (
          <div className="space-y-3">
            {ads && mode === "single" && (
              <div className="space-y-2 rounded-2xl border border-brand-200 bg-brand-50 p-4" data-testid="ad-examples">
                <p className="text-base font-bold text-gray-900">{t("Need more customers? Just say so")}</p>
                <p className="text-sm text-gray-700">{t("Write or say what you offer, where, and how much you can spend a day. The assistant prepares the ads, you check them and switch them on.")}</p>
                <div className="flex flex-wrap gap-2">
                  {AD_EXAMPLES.map((e) => (
                    <button key={e} type="button" onClick={() => { setInput(t(e)); inputRef.current?.focus(); }} className="min-h-11 rounded-xl bg-white px-3.5 py-2 text-left text-sm font-medium text-brand-700 ring-1 ring-brand-200 hover:bg-brand-100">{t(e)}</button>
                  ))}
                </div>
              </div>
            )}
            <p className="text-sm text-gray-600">{t("Ask anything about the visits, search, sales, ads or funnel of {name}. For example:", { name: companyName })}</p>
            <div className="flex flex-wrap gap-2">
              {(examples?.length ? [...examples, EXAMPLES[3]!] : EXAMPLES).map((e) => (
                <button key={e} type="button" onClick={() => ask(t(e))} className="rounded-full bg-brand-50 px-3 py-1.5 text-left text-sm text-brand-700 hover:bg-brand-100">{t(e)}</button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m) => (
          <div key={m.id} className="space-y-3">
          <div className={m.role === "user" ? "flex justify-end" : "flex justify-start"} data-testid={m.role === "ai" ? "ai-message" : "user-message"}>
            <div
              className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm ${
                m.role === "user" ? "bg-brand-600 text-white" : m.errorText && !m.text.trim() ? "bg-red-50 text-red-900" : "bg-gray-100 text-gray-900"
              }`}
            >
              {m.role === "ai" && <div className="mb-1 text-xs font-semibold text-brand-700" data-testid="ai-label">{m.label}</div>}
              {m.thinking && (
                <details className="mb-2 rounded-lg bg-white/70 px-3 py-1.5 text-xs text-gray-600" data-testid="ai-thinking">
                  <summary className="cursor-pointer select-none">{t("Reasoning")}</summary>
                  <div className="mt-1 whitespace-pre-wrap">{m.thinking}</div>
                </details>
              )}
              {m.steps && m.steps.length > 0 && (
                <ul className="mb-2 space-y-0.5 text-xs text-gray-500" data-testid="ai-steps">
                  {m.steps.map((s, i) => (
                    <li key={i}>• {s}</li>
                  ))}
                </ul>
              )}
              {(m.text.trim() || !m.errorText) && <div className="whitespace-pre-wrap">{m.text.replace(DONE, "").trim() || (busy && m.role === "ai" ? "…" : "")}</div>}
              {m.errorText && <div className="mt-1 whitespace-pre-wrap text-red-800" data-testid="ai-error">{m.errorText}</div>}
              {m.text.includes(DONE) && <div className="mt-1 text-xs text-green-700">{t("Agrees with the final answer")}</div>}
              {m.files && m.files.length > 0 && (
                <div className="mt-3 space-y-2" data-testid="assistant-files">
                  {m.files.map((f) => {
                    const href = `/api/assistant/file?id=${encodeURIComponent(f.id)}`;
                    return f.image ? (
                      <a key={f.id} href={href} target="_blank" rel="noopener noreferrer" className="block">
                        <img src={href} alt={f.name} className="max-h-96 rounded-lg border border-gray-200 bg-white" />
                      </a>
                    ) : (
                      <a key={f.id} href={href} className="flex items-center gap-2 rounded-lg bg-white px-3 py-2 text-brand-700 ring-1 ring-gray-200 hover:bg-brand-50">
                        ⬇ {f.name}
                      </a>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
          {preparedIn(m) && (preparedIn(m)!.draft === lastDraft ? <AdDraftCard key={lastDraft} company={companyId} prepared={preparedIn(m)!} /> : <p className="text-sm text-gray-500">{t("These ads were replaced by newer ones.")}</p>)}
          </div>
        ))}
        {status && <p className="text-xs text-gray-500" data-testid="assistant-status">{status}…</p>}
        {!busy && canContinueTalk && mode === "discussion" && messages.length > 0 && (
          <button type="button" onClick={() => void run(() => discuss(rounds))} className="rounded-lg px-3 py-1.5 text-xs text-brand-700 ring-1 ring-brand-200 hover:bg-brand-50" data-testid="continue-discussion">
            {t("Continue the discussion")}
          </button>
        )}
        <div ref={endRef} />
      </div>

      <form
        className="flex flex-wrap justify-end gap-2 border-t border-gray-100 p-3 sm:flex-nowrap"
        onSubmit={(e) => {
          e.preventDefault();
          void ask(input);
        }}
      >
        <textarea
          ref={inputRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void ask(input);
            }
          }}
          rows={2}
          maxLength={20000}
          placeholder={busy && mode === "discussion" ? t("Step in: the next AI will read this first…") : ads ? t("Ask about your numbers or say what ad you need…") : t("Ask a question about your data…")}
          className="w-full resize-none rounded-lg border border-gray-300 px-3 py-2 text-base sm:w-auto sm:flex-1 sm:text-sm"
          data-testid="assistant-input"
        />
        <VoiceInput value={input} onChange={setInput} disabled={busy && mode !== "discussion"} />
        <button
          type="submit"
          disabled={!input.trim() || !primary.model || (busy && mode !== "discussion")}
          className="self-end rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
        >
          {busy ? (mode === "discussion" ? t("Step in") : t("Working…")) : t("Ask")}
        </button>
      </form>
    </div>
  );
}
