"use client";

import { useState } from "react";
import { useT } from "@/components/I18nProvider";
import { AD_EXAMPLES } from "@/lib/help/adForm";
import type { PackId } from "@/lib/packs/types";
import { adTextNotes, headlineNote, type TextNote } from "@/lib/studio/adOutcome";
import { FieldName } from "./AdHelp";

// The ad's own words: address, headline, text, phone. Each says what it changes, the examples fit
// the company's kind of business, and short notes appear while typing. Nothing here blocks sending.

const input = "mt-1 block w-full rounded-xl border border-gray-300 min-h-11 px-3 py-2 text-[15px]";
const TONE = { good: "text-green-800", warn: "text-amber-800", info: "text-gray-600" } as const;

function Notes({ length, notes }: { length: number; notes: TextNote[] }) {
  const t = useT();
  if (!length) return null;
  return (
    <span className="mt-1 block space-y-0.5 text-xs" data-testid="text-notes">
      <span className="block text-gray-500">{t("{n} characters", { n: length })}</span>
      {notes.map((n) => <span key={n.text} className={`block ${TONE[n.tone]}`}>{t(n.text)}</span>)}
    </span>
  );
}

export function AdTextFields({ pack }: { pack: PackId }) {
  const t = useT();
  const ex = AD_EXAMPLES[pack];
  const [headline, setHeadline] = useState("");
  const [text, setText] = useState("");
  const note = headlineNote(headline);
  return (
    <>
      <details className="rounded-lg border border-gray-200 px-3 py-2 text-sm" data-testid="text-guide">
        <summary className="cursor-pointer font-medium text-gray-700">{t("How to write a text that brings customers")}</summary>
        <div className="mt-3 space-y-3 text-gray-700">
          <ol className="list-decimal space-y-1 pl-5">
            <li>{t("Say who it is for and what the person gets. One ad, one offer.")}</li>
            <li>{t("Add a fact: a price, a term, a number, a guarantee. Only what is true.")}</li>
            <li>{t("End with one action: call, sign up, write.")}</li>
          </ol>
          <div className="grid gap-3 sm:grid-cols-2">
            <p className="rounded-lg bg-gray-50 p-3 ring-1 ring-gray-200"><span className="block font-semibold text-amber-800">{t("Weak")}</span>{t(ex.weak)}</p>
            <p className="rounded-lg bg-gray-50 p-3 ring-1 ring-gray-200"><span className="block font-semibold text-green-800">{t("Better")}</span>{t(ex.better)}</p>
          </div>
          <p>{t("What it leads to: more people respond, so the platform shows the ad more often and cheaper. A weak text means the same money and fewer customers.")}</p>
          <p className="text-gray-600">{t("Do not write about the reader's age, health, debts, religion or origin (\"Are you in debt?\"): Meta rejects such ads.")}</p>
        </div>
      </details>
      <div className="grid gap-4 lg:grid-cols-3">
        <div>
          <FieldName help="link" htmlFor="ad-link">{t("Website address")}</FieldName>
          <input id="ad-link" name="link" type="text" inputMode="url" placeholder="your-site.com" className={input} />
        </div>
        <div>
          <FieldName help="headline" htmlFor="ad-headline">{t("Headline")}</FieldName>
          <input id="ad-headline" name="headline" maxLength={200} value={headline} onChange={(e) => setHeadline(e.target.value)} placeholder={t(ex.headline)} className={input} />
          <Notes length={headline.trim().length} notes={note ? [note] : []} />
        </div>
        <div>
          <FieldName help="phone" htmlFor="ad-phone" note={t("(for phone-call ads)")}>{t("Phone")}</FieldName>
          <input id="ad-phone" name="phone" type="tel" placeholder="+1 213 555 0100" className={input} />
        </div>
      </div>
      <div>
        <FieldName help="text" htmlFor="ad-text" note={t("(empty = the post text)")}>{t("Ad text")}</FieldName>
        <textarea id="ad-text" name="ad_text" rows={3} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} placeholder={t(ex.better)} className={input} />
        <Notes length={text.trim().length} notes={adTextNotes(text)} />
      </div>
    </>
  );
}
