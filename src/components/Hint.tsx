"use client";

import { useId, useRef } from "react";
import { useT } from "./I18nProvider";

/**
 * A small "?" next to a choice or a number: a tap shows a short explanation, a tap anywhere else
 * (or Esc) closes it. Works on phones, unlike a hover title. `text` arrives translated; `children`
 * replace it when the explanation has parts.
 */
export function Hint({ text = "", dark = false, children }: { text?: string; dark?: boolean; children?: React.ReactNode }) {
  const t = useT();
  const id = useId();
  const box = useRef<HTMLSpanElement>(null);
  if (!text && !children) return null;

  // The popover sits in the browser's top layer: place it under the button, inside the screen.
  const place = (button: HTMLElement) => {
    const el = box.current;
    if (!el) return;
    const b = button.getBoundingClientRect();
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const left = Math.max(8, Math.min(b.left + b.width / 2 - w / 2, window.innerWidth - w - 8));
    const below = b.bottom + 6;
    el.style.left = `${left}px`;
    el.style.top = `${below + h > window.innerHeight - 8 ? Math.max(8, b.top - h - 6) : below}px`;
  };

  return (
    <>
      <button
        type="button"
        aria-label={t("What is this?")}
        aria-describedby={id}
        popoverTarget={id}
        onClick={(e) => {
          const button = e.currentTarget;
          requestAnimationFrame(() => place(button));
        }}
        className={`relative inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-xs font-semibold leading-none ring-1 after:absolute after:-inset-2.5 after:content-[''] ${dark ? "text-on-ink/80 ring-on-ink/40 hover:bg-on-ink/10" : "bg-white text-gray-500 ring-gray-300 hover:text-brand-700 hover:ring-brand-400"}`}
        data-testid="hint"
      >
        ?
      </button>
      <span
        ref={box}
        id={id}
        popover="auto"
        role="note"
        className="fixed m-0 w-max max-w-[min(20rem,calc(100vw-1rem))] whitespace-pre-line rounded-xl border border-gray-200 bg-white p-3 text-left text-sm font-normal normal-case leading-snug tracking-normal text-gray-800 shadow-lg"
      >
        {children ?? text}
      </span>
    </>
  );
}
