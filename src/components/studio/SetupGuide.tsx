import type { ReactNode } from "react";
import { Rich } from "@/components/Rich";

// A step-by-step setup guide: numbered sections, each with short steps and buttons that open the
// platform in a new window (the guide page stays open). Texts arrive already translated.

export interface GuideLink {
  href: string;
  label: string;
  /** Main action of the section (filled button); others are outlined. */
  primary?: boolean;
  testId?: string;
}

export interface GuideSection {
  id: string;
  title: string;
  /** Shown next to the title, e.g. "optional, only for ads". */
  badge?: string;
  intro?: string;
  steps: string[];
  links?: GuideLink[];
  /** Extra content under the steps (for example a Connect button). */
  extra?: ReactNode;
  /** Highlight this section (the step that is still missing). */
  attention?: boolean;
}

const btn = "inline-flex items-center min-h-11 rounded-xl px-4 py-2 text-[15px] font-semibold";

export function SetupGuide({ sections }: { sections: GuideSection[] }) {
  return (
    <ol className="space-y-4">
      {sections.map((s, i) => (
        <li
          key={s.id}
          id={s.id}
          className={`scroll-mt-20 rounded-xl border bg-white p-5 shadow-sm ${s.attention ? "border-amber-400 ring-2 ring-amber-200" : "border-gray-200"}`}
          data-testid={`guide-${s.id}`}
        >
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-600 text-sm font-semibold text-white">{i + 1}</span>
            <div className="min-w-0 flex-1 space-y-3">
              <h2 className="text-base font-semibold text-gray-900">
                {s.title}
                {s.badge && <span className="ml-2 align-middle text-xs font-normal text-gray-500">({s.badge})</span>}
              </h2>
              {s.intro && (
                <p className="text-sm text-gray-700">
                  <Rich text={s.intro} />
                </p>
              )}
              {s.steps.length > 0 && (
                <ol className="list-decimal space-y-1 pl-5 text-sm text-gray-700">
                  {s.steps.map((step, j) => (
                    <li key={j}>
                      <Rich text={step} />
                    </li>
                  ))}
                </ol>
              )}
              {s.links && s.links.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {s.links.map((l) => (
                    <a
                      key={l.href}
                      href={l.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid={l.testId}
                      className={`${btn} ${l.primary ? "bg-brand-600 text-white hover:bg-brand-700" : "bg-white text-brand-700 ring-1 ring-brand-300 hover:bg-brand-50"}`}
                    >
                      {l.label} ↗
                    </a>
                  ))}
                </div>
              )}
              {s.extra}
            </div>
          </div>
        </li>
      ))}
    </ol>
  );
}
