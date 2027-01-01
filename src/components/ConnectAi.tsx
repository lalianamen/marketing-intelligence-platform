"use client";

import { useState, useTransition } from "react";
import { connectAiAction } from "@/app/app/ai/actions";
import { AI_CONNECT_ORDER, PROVIDERS, type ProviderId } from "@/lib/assistant/providers";
import { AiCost } from "./AiCost";
import { useT } from "./I18nProvider";
import { Button, Notice } from "./ui";

/**
 * Connects the person's own AI right on the page where it is needed: pick an AI, take a key, paste it.
 * Nothing typed on the page is lost; once connected, the page reloads its data by itself.
 * No <form> inside, so it can stand inside another form.
 *   have: AIs already connected (not offered again).  only: one AI, to replace its key.
 */
export function ConnectAi({ have = [], only, onDone }: { have?: ProviderId[]; only?: ProviderId; onDone?: (p: ProviderId) => void }) {
  const t = useT();
  const offer = only ? [only] : AI_CONNECT_ORDER.filter((p) => !have.includes(p));
  const [picked, setPicked] = useState<ProviderId | undefined>(offer[0]);
  const [key, setKey] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const id = picked && offer.includes(picked) ? picked : offer[0];
  if (!id) return null;
  const info = PROVIDERS[id];

  const connect = () => {
    if (busy || !key.trim()) return;
    setError(null);
    start(async () => {
      try {
        const r = await connectAiAction(id, key);
        if (!r.ok) return setError(t(r.error, r.vars));
        setKey("");
        onDone?.(id);
      } catch {
        setError(t("Something went wrong. Please try again."));
      }
    });
  };

  return (
    <div className="space-y-4" data-testid="connect-ai">
      {offer.length > 1 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label={t("Which AI do you want to connect?")}>
          {offer.map((p) => (
            <button
              key={p}
              type="button"
              disabled={busy}
              aria-pressed={p === id}
              onClick={() => {
                setPicked(p);
                setKey("");
                setError(null);
              }}
              className={`min-h-11 rounded-xl px-3.5 py-2 text-[15px] font-medium ${p === id ? "bg-brand-50 text-brand-700 ring-2 ring-brand-500" : "bg-white text-gray-800 ring-1 ring-gray-300 hover:bg-gray-50"}`}
              data-testid={`pick-ai-${p}`}
            >
              {PROVIDERS[p].label}
              {p === "gemini" && <span className="ml-1.5 text-sm font-normal text-gray-600">{t("free to begin")}</span>}
            </button>
          ))}
        </div>
      )}
      <p className="text-[15px] text-gray-700">{t(info.why)}</p>
      <ol className="list-decimal space-y-1 pl-5 text-[15px] text-gray-700">
        <li>
          {t("Open")} <a className="font-medium text-brand-700 underline" href={info.keyUrl} target="_blank" rel="noopener noreferrer">{t("{company} keys page", { company: info.company })} ↗</a>
        </li>
        {info.steps.map((s) => <li key={s}>{t(s)}</li>)}
        <li>{t("Paste it here.")}</li>
      </ol>
      <div className="flex flex-wrap gap-2">
        <input
          type="password"
          autoComplete="off"
          aria-label={t("{name} key", { name: info.label })}
          value={key}
          onChange={(e) => setKey(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            connect();
          }}
          placeholder={info.keyPlaceholder}
          className="min-h-11 min-w-0 flex-1 basis-56 rounded-xl border border-gray-300 px-3.5 py-2.5 font-mono text-sm"
          data-testid="ai-key"
        />
        <button type="button" onClick={connect} disabled={busy || !key.trim()} aria-busy={busy} className="inline-flex min-h-11 items-center justify-center rounded-xl bg-brand-600 px-5 py-2.5 text-[15px] font-semibold text-white shadow-sm hover:bg-brand-700 disabled:opacity-50" data-testid="ai-connect">
          {busy ? t("Checking the key…") : t("Connect {name}", { name: info.label })}
        </button>
      </div>
      {error && <Notice tone="red">{error}</Notice>}
      <details className="text-sm">
        <summary className="flex min-h-11 cursor-pointer items-center font-medium text-brand-700">{t("What it costs and what it can do")}</summary>
        <div className="space-y-2">
          <p className="text-gray-700">{t(info.extras)}</p>
          <AiCost info={info} t={t} />
        </div>
      </details>
      <p className="text-sm text-gray-500">{t("The key is stored encrypted, only for you, and never shown again. Subscriptions such as Claude Pro or ChatGPT Plus do not work here: these companies allow only keys.")}</p>
    </div>
  );
}

/** For a page where AI would do the work: says why, and connects it right there. */
export function ConnectAiNotice({ text }: { text: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <div className="space-y-4 rounded-2xl border border-brand-200 bg-brand-50 p-4" data-testid="connect-ai-notice">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 flex-1 basis-64 text-[15px] text-gray-800">{text}</p>
        {!open && <Button type="button" variant="secondary" onClick={() => setOpen(true)}>{t("Connect AI")}</Button>}
      </div>
      {open && <div className="rounded-xl bg-white p-4 ring-1 ring-gray-200"><ConnectAi /></div>}
    </div>
  );
}
