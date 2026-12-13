"use client";

import { useEffect, useRef, useState } from "react";
import type { ModelOption, ProviderId } from "@/lib/assistant/providers";
import { VoiceInput } from "./VoiceInput";

// The Assistant's chat window. The conversation the AI needs (its own format, kept exactly as
// returned) lives in this browser tab only; nothing is stored on the platform.

interface Shown {
  role: "user" | "assistant";
  text: string;
  error?: boolean;
  files?: { id: string; name: string; image: boolean }[];
}

const EXAMPLES = [
  "What changed in the last 28 days compared to the 28 days before?",
  "Which traffic source brings the most sales?",
  "Where do people drop off before paying?",
  "Is all my data up to date?",
];

const PROVIDER_STORE = "mip_assistant_provider";
const MODEL_STORE = "mip_assistant_model";

export interface ChatProvider {
  id: ProviderId;
  label: string;
  models: ModelOption[];
  defaultModel: string;
  extras: string;
}

export function AssistantChat({ companyId, companyName, providers }: { companyId: string; companyName: string; providers: ChatProvider[] }) {
  const [provider, setProvider] = useState<ProviderId>(providers[0]!.id);
  // Models per provider: suggested ones at first, then the full list from the person's account.
  const [lists, setLists] = useState<Partial<Record<ProviderId, { models: ModelOption[]; defaultModel: string; warning?: string }>>>(() =>
    Object.fromEntries(providers.map((p) => [p.id, { models: p.models, defaultModel: p.defaultModel }])),
  );
  const [model, setModel] = useState(providers[0]!.defaultModel);
  const [notice, setNotice] = useState<string | null>(null);
  const [shown, setShown] = useState<Shown[]>([]);
  const [history, setHistory] = useState<unknown[]>([]);
  // The AI's code workspace for this conversation, so files it made earlier stay available.
  const [container, setContainer] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [depth, setDepth] = useState<"normal" | "deep" | "max">("normal");
  const [status, setStatus] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const saved = window.localStorage.getItem(PROVIDER_STORE);
    const p = providers.find((x) => x.id === saved) ?? providers[0]!;
    setProvider(p.id);
    setModel(window.localStorage.getItem(`${MODEL_STORE}:${p.id}`) ?? (p.id === "anthropic" ? window.localStorage.getItem(MODEL_STORE) : null) ?? p.defaultModel);
  }, [providers]);
  useEffect(() => {
    let cancelled = false;
    void fetch(`/api/assistant/models?provider=${provider}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { models?: ModelOption[]; defaultModel?: string; warning?: string } | null) => {
        if (cancelled || !j?.models?.length) return;
        const models = j.models;
        setLists((l) => ({ ...l, [provider]: { models, defaultModel: j.defaultModel ?? models[0]!.id, warning: j.warning } }));
        setModel((m) => (models.some((x) => x.id === m) ? m : (j.defaultModel ?? models[0]!.id)));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [provider]);
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [shown, status]);

  function pickModel(id: string) {
    setModel(id);
    window.localStorage.setItem(`${MODEL_STORE}:${provider}`, id);
  }

  function pickProvider(id: ProviderId) {
    if (id === provider) return;
    // Each AI keeps the conversation in its own format, so another AI starts a new conversation.
    if (shown.length > 0) {
      newChat();
      setNotice("A new conversation started with the other AI.");
    }
    setProvider(id);
    window.localStorage.setItem(PROVIDER_STORE, id);
    const p = providers.find((x) => x.id === id)!;
    const list = lists[id];
    const saved = window.localStorage.getItem(`${MODEL_STORE}:${id}`);
    setModel(saved && (list?.models ?? []).some((m) => m.id === saved) ? saved : (list?.defaultModel || p.defaultModel || list?.models[0]?.id || ""));
  }

  function newChat() {
    abortRef.current?.abort();
    setShown([]);
    setHistory([]);
    setContainer(null);
    setStatus(null);
    setBusy(false);
  }

  async function ask(question: string) {
    const q = question.trim();
    if (!q || busy) return;
    setInput("");
    setNotice(null);
    setBusy(true);
    setStatus("Starting");
    setShown((s) => [...s, { role: "user", text: q }, { role: "assistant", text: "" }]);
    const appendText = (t: string) =>
      setShown((s) => {
        const copy = s.slice();
        const last = copy[copy.length - 1];
        if (!last) return s; // the conversation was cleared meanwhile
        copy[copy.length - 1] = { ...last, text: last.text + t };
        return copy;
      });
    const addFile = (f: { id: string; name: string; image: boolean }) =>
      setShown((s) => {
        const copy = s.slice();
        const last = copy[copy.length - 1];
        if (!last) return s;
        copy[copy.length - 1] = { ...last, files: [...(last.files ?? []), f] };
        return copy;
      });
    const fail = (message: string) =>
      setShown((s) => {
        const copy = s.slice();
        const last = copy[copy.length - 1];
        if (!last) return s;
        copy[copy.length - 1] = { ...last, text: last.text ? `${last.text}\n\n${message}` : message, error: true };
        return copy;
      });

    const ctrl = new AbortController();
    abortRef.current = ctrl;
    // Long analyses come back in parts (about 4 minutes each); the next part starts by itself
    // until the answer is complete or the person presses Stop.
    let hist = history;
    let box = container;
    let cont = false;
    try {
      for (;;) {
        const res = await fetch("/api/assistant/chat", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(
            cont ? { companyId, provider, model, depth, history: hist, container: box, continue: true } : { companyId, provider, model, depth, history: hist, container: box, question: q },
          ),
          signal: ctrl.signal,
        });
        if (!res.ok || !res.body) {
          const err = (await res.json().catch(() => null)) as { error?: string } | null;
          fail(err?.error ?? "Something went wrong. Please try again.");
          return;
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
              appended?: unknown[];
              more?: boolean;
              container?: string | null;
              fileId?: string;
              name?: string;
              image?: boolean;
            };
            if (ev.type === "text" && ev.text) {
              setStatus(null);
              appendText(ev.text);
            } else if (ev.type === "status" && ev.text) setStatus(ev.text);
            else if (ev.type === "file" && ev.fileId) addFile({ id: ev.fileId, name: ev.name ?? "file", image: ev.image === true });
            else if (ev.type === "done" && ev.appended) {
              hist = [...hist, ...ev.appended];
              setHistory(hist);
              box = ev.container ?? box;
              setContainer(box);
              more = ev.more === true;
              finished = true;
            } else if (ev.type === "error") {
              fail(ev.message ?? "Something went wrong. Please try again.");
              return;
            }
          }
        }
        if (!finished) {
          fail("The connection was interrupted. Please ask again.");
          return;
        }
        if (!more) break;
        cont = true;
        setStatus("Continuing the analysis");
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") fail("Stopped.");
      else fail("The connection was interrupted. Please ask again.");
    } finally {
      setBusy(false);
      setStatus(null);
    }
  }

  const list = lists[provider];
  const models = list?.models ?? [];
  const current = models.find((m) => m.id === model);
  const info = providers.find((p) => p.id === provider)!;
  return (
    <div className="flex min-h-[60vh] flex-col rounded-xl border border-gray-200 bg-white" data-testid="assistant-chat">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 px-4 py-3">
        <label className="flex items-center gap-2 text-sm">
          <span className="text-gray-600">AI</span>
          <select value={provider} onChange={(e) => pickProvider(e.target.value as ProviderId)} disabled={busy} className="rounded-lg border border-gray-300 px-2 py-1 text-sm" data-testid="assistant-provider">
            {providers.map((p) => (
              <option key={p.id} value={p.id}>{p.label}</option>
            ))}
          </select>
        </label>
        <label className="flex min-w-0 items-center gap-2 text-sm">
          <span className="text-gray-600">Model</span>
          <select value={model} onChange={(e) => pickModel(e.target.value)} disabled={busy} className="max-w-[16rem] rounded-lg border border-gray-300 px-2 py-1 text-sm" data-testid="assistant-model">
            {!current && model && <option value={model}>{model}</option>}
            {models.map((m) => (
              <option key={m.id} value={m.id}>{m.label === m.id ? m.id : `${m.label}`}</option>
            ))}
          </select>
          {current?.note && <span className="hidden text-xs text-gray-500 lg:inline">{current.note}</span>}
        </label>
        <label className="flex items-center gap-2 text-sm">
          <span className="text-gray-600">Depth</span>
          <select value={depth} onChange={(e) => setDepth(e.target.value as "normal" | "deep" | "max")} className="rounded-lg border border-gray-300 px-2 py-1 text-sm" data-testid="assistant-depth">
            <option value="normal">Normal</option>
            <option value="deep">Deep analysis</option>
            <option value="max">Maximum (slowest)</option>
          </select>
        </label>
        {busy && (
          <button type="button" onClick={() => abortRef.current?.abort()} className="rounded-lg px-2.5 py-1 text-xs text-red-700 ring-1 ring-red-300 hover:bg-red-50" data-testid="assistant-stop">Stop</button>
        )}
        <a href="/app/assistant/settings" className="rounded-lg px-2.5 py-1 text-xs text-gray-600 ring-1 ring-gray-300 hover:bg-gray-50" data-testid="assistant-settings-link">AI settings</a>
        {shown.length > 0 && (
          <button type="button" onClick={newChat} className="rounded-lg px-2.5 py-1 text-xs text-gray-600 ring-1 ring-gray-300 hover:bg-gray-50">New conversation</button>
        )}
      </div>

      <p className="border-b border-gray-100 px-4 py-1.5 text-xs text-gray-500" data-testid="assistant-extras">
        {info.label}: {info.extras}
        {list?.warning ? ` ${list.warning}` : ""}
      </p>

      <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {notice && <p className="text-xs text-gray-500" data-testid="assistant-notice">{notice}</p>}
        {shown.length === 0 && (
          <div className="space-y-3">
            <p className="text-sm text-gray-600">Ask anything about {companyName}&apos;s visits, search, sales, ads or funnel. For example:</p>
            <div className="flex flex-wrap gap-2">
              {EXAMPLES.map((e) => (
                <button key={e} type="button" onClick={() => ask(e)} className="rounded-full bg-brand-50 px-3 py-1.5 text-left text-sm text-brand-700 hover:bg-brand-100">{e}</button>
              ))}
            </div>
          </div>
        )}
        {shown.map((m, i) => (
          <div key={i} className={m.role === "user" ? "flex justify-end" : "flex justify-start"}>
            <div
              className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-4 py-2.5 text-sm ${
                m.role === "user" ? "bg-brand-600 text-white" : m.error ? "bg-red-50 text-red-900" : "bg-gray-100 text-gray-900"
              }`}
            >
              {m.text || (busy && i === shown.length - 1 ? "…" : "")}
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
        ))}
        {status && <p className="text-xs text-gray-500" data-testid="assistant-status">{status}…</p>}
        <div ref={endRef} />
      </div>

      <form
        className="flex gap-2 border-t border-gray-100 p-3"
        onSubmit={(e) => {
          e.preventDefault();
          void ask(input);
        }}
      >
        <textarea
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
          placeholder="Ask a question about your data…"
          className="flex-1 resize-none rounded-lg border border-gray-300 px-3 py-2 text-sm"
          data-testid="assistant-input"
        />
        <VoiceInput value={input} onChange={setInput} disabled={busy} />
        <button type="submit" disabled={busy || !input.trim() || !model} className="self-end rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50">
          {busy ? "Working…" : "Ask"}
        </button>
      </form>
    </div>
  );
}
