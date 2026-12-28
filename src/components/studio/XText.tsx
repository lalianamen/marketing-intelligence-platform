"use client";

import { useEffect, useRef, useState } from "react";
import { X_MAX, X_POST_PRICE, xHasLink, xLength } from "@/lib/studio/xText";
import { useLocale, useT } from "@/components/I18nProvider";

// Under the X tick: the text that will go to X, its length as X counts it and what the post costs.
// Empty = the shared text; the counter then follows the shared field.
export function XText({ name }: { name: string }) {
  const t = useT();
  const locale = useLocale();
  const box = useRef<HTMLDivElement>(null);
  const [own, setOwn] = useState("");
  const [shared, setShared] = useState("");
  useEffect(() => {
    const field = box.current?.closest("form")?.elements.namedItem("caption");
    if (!(field instanceof HTMLTextAreaElement)) return;
    const read = () => setShared(field.value);
    read();
    field.addEventListener("input", read);
    return () => field.removeEventListener("input", read);
  }, []);
  const text = own.trim() || shared.trim();
  const n = xLength(text);
  const long = n > X_MAX;
  const cents = ((xHasLink(text) ? X_POST_PRICE.link : X_POST_PRICE.plain) * 100).toLocaleString(locale);
  return (
    <div ref={box} className="space-y-1 text-sm" data-testid="x-text">
      <label className="block">
        <span className="font-medium text-gray-800">{t("Text for X")}</span>{" "}
        <span className="text-gray-500">{t("(empty = the shared text)")}</span>
        <textarea name={name} rows={3} maxLength={2000} value={own} onChange={(e) => setOwn(e.target.value)} className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
      </label>
      <p className={long ? "font-medium text-red-700" : "text-gray-600"} data-testid="x-count" aria-live="polite">
        {n} / {X_MAX}
        {long && `. ${own.trim() ? t("Too long for X, make it shorter.") : t("The shared text is too long for X. Write a shorter one here.")}`}
      </p>
      <p className="text-xs text-gray-500" data-testid="x-price">
        {xHasLink(text) ? t("X charges the platform {n}¢ for this post: it has a link. Without a link it is 1.5¢.", { n: cents }) : t("X charges the platform {n}¢ for this post.", { n: cents })}
      </p>
    </div>
  );
}
