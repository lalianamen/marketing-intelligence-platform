"use client";

import { useState, useTransition } from "react";
import { MAX_SKILL_BODY, MAX_SKILL_DESCRIPTION, MAX_SKILL_NAME, parseSkillFile } from "@/lib/assistant/skills";
import { useT } from "./I18nProvider";
import { Button, Notice } from "./ui";

interface Values {
  id: string | null;
  name: string;
  description: string;
  body: string;
}

const INPUT = "mt-1.5 block w-full rounded-xl border border-gray-300 px-3.5 py-2.5 text-[15px] shadow-sm focus:border-brand-500";

/** Own skill in three plain questions, or from a SKILL.md file. */
export function SkillForm({ initial, save }: { initial?: Values; save: (v: Values) => Promise<{ error: string; n?: number }> }) {
  const t = useT();
  const [v, setV] = useState<Values>(initial ?? { id: null, name: "", description: "", body: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const set = (patch: Partial<Values>) => setV((x) => ({ ...x, ...patch }));

  // A whole SKILL.md, from a file or pasted: its header fills the other fields.
  const take = (raw: string, fallbackName = "") => {
    const p = parseSkillFile(raw);
    setV((x) => ({ ...x, name: p.name || x.name || fallbackName.slice(0, MAX_SKILL_NAME), description: p.description || x.description, body: p.body }));
  };

  return (
    <form
      className="space-y-4"
      data-testid="skill-form"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          const r = await save(v);
          if (r?.error) setError(t(r.error, r.n ? { n: r.n } : undefined));
        });
      }}
    >
      <label className="block text-[15px] font-medium text-gray-800">
        {t("Skill name")}
        <input className={INPUT} required maxLength={MAX_SKILL_NAME} value={v.name} onChange={(e) => set({ name: e.target.value })} placeholder={t("Answers to reviews")} data-testid="skill-name" />
      </label>
      <label className="block text-[15px] font-medium text-gray-800">
        {t("When to use it")}
        <input className={INPUT} required maxLength={MAX_SKILL_DESCRIPTION} value={v.description} onChange={(e) => set({ description: e.target.value })} placeholder={t("When I ask to answer a customer's review")} data-testid="skill-when" />
      </label>
      <label className="block text-[15px] font-medium text-gray-800">
        {t("What to do")}
        <textarea
          className={INPUT}
          required
          rows={8}
          maxLength={MAX_SKILL_BODY}
          value={v.body}
          onChange={(e) => set({ body: e.target.value })}
          onPaste={(e) => {
            const raw = e.clipboardData.getData("text");
            if (!v.body.trim() && /^\uFEFF?---\s*\n/.test(raw.replace(/\r/g, ""))) {
              e.preventDefault();
              take(raw);
            }
          }}
          placeholder={t("For example: thank the customer by name, answer in 2–3 sentences, for a complaint apologize and offer a call. Never promise a refund.")}
          data-testid="skill-body"
        />
      </label>
      {error && <Notice tone="red">{error}</Notice>}
      <div className="flex flex-wrap items-center gap-3">
        <Button disabled={busy}>{busy ? t("Saving…") : t("Save skill")}</Button>
        <label className="cursor-pointer text-sm font-medium text-brand-700 hover:underline">
          {t("Take from a SKILL.md file")}
          <input
            type="file"
            accept=".md,.txt,text/markdown,text/plain"
            className="sr-only"
            data-testid="skill-file"
            onChange={async (e) => {
              const input = e.currentTarget;
              const f = input.files?.[0];
              if (!f) return;
              if (f.size > MAX_SKILL_BODY * 4) setError(t("This text is too long."));
              else {
                setError(null);
                take(await f.text(), f.name.replace(/\.\w+$/, ""));
              }
              input.value = "";
            }}
          />
        </label>
      </div>
    </form>
  );
}
