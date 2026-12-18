"use client";

import { useState } from "react";
import { useT } from "./I18nProvider";
import { parseKeywords } from "@/lib/rankPlaces";
import { joinLang, RANK_LANG_LABEL, RANK_LANGS, splitLang, type RankLang } from "@/lib/rankLang";

// Searches, one per line, with the Google language of each: guessed from the words (Russian letters →
// Russian, Spanish words → Spanish), changeable per search. A changed language is written into the
// line as "es: …", so the text box stays the one thing that is saved.
export function RankKeywords({ initial, className }: { initial: string[]; className: string }) {
  const t = useT();
  const [text, setText] = useState(initial.join("\n"));
  const rows = parseKeywords(text).map((k) => ({ stored: k, ...splitLang(k) }));
  const setLang = (stored: string, lang: RankLang) => {
    const lines = text.split("\n");
    const i = lines.findIndex((l) => l.trim() && parseKeywords(l)[0] === stored);
    if (i < 0) return;
    lines[i] = joinLang(lang, splitLang(lines[i]!).text);
    setText(lines.join("\n"));
  };
  return (
    <div>
      <textarea name="keywords" rows={4} value={text} onChange={(e) => setText(e.target.value)} className={className} data-testid="rank-keywords" />
      {rows.length > 0 && (
        <ul className="mt-2 space-y-1 text-xs text-gray-600" data-testid="rank-keyword-langs">
          {rows.map((r) => (
            <li key={r.stored} className="flex items-center gap-2">
              <select
                aria-label={t("Google language")}
                value={r.lang}
                onChange={(e) => setLang(r.stored, e.target.value as RankLang)}
                className="rounded border border-gray-300 bg-white px-1 py-0.5 text-xs"
              >
                {RANK_LANGS.map((l) => <option key={l} value={l}>{t(RANK_LANG_LABEL[l])}</option>)}
              </select>
              <span className="truncate">{r.text}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
