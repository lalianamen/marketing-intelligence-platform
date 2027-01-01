"use client";

import { useT } from "@/components/I18nProvider";
import { Notice } from "@/components/ui";
import type { Finding, Fix } from "@/lib/studio/adCheck";
import type { AdCheck } from "@/server/studio/adCheck";

/** What the check before launch found: a sentence and, where a repair is possible, a button that does it. */
export function AdFindings({ check, fixed, onFix }: { check: AdCheck; /** Findings already repaired, by number. */ fixed: number[]; onFix: (fix: Fix, finding: number) => void }) {
  const t = useT();
  const label = (f: Fix) =>
    f.kind === "drop_keywords" ? t("Remove these phrases: {list}", { list: f.items.slice(0, 4).join("; ") + (f.items.length > 4 ? ` +${f.items.length - 4}` : "") })
    : f.kind === "link" ? t("Open this page instead: {link}", { link: f.url })
    : f.state ? t("Show the ad only in this state: {state}", { state: f.state })
    : t("Leave only the fitting places ({n})", { n: f.items.length });
  return (
    <div className="space-y-3" aria-live="polite" data-testid="ad-findings">
      {check.findings.length > 0 && <p className="font-semibold text-gray-900">{t("Before you start: this may waste money")}</p>}
      {check.findings.map((f: Finding, i) => (
        <div key={i} className={`space-y-2 rounded-lg border p-3 text-sm ${fixed.includes(i) ? "border-green-300 bg-green-50" : "border-amber-300 bg-amber-50"}`} data-testid="ad-finding">
          <p className="text-gray-900">{f.problem ? t(f.problem.text, f.problem.vars) : f.said}</p>
          {fixed.includes(i) ? (
            <p className="font-medium text-green-800">✓ {t("Done. The change is in the form above.")}</p>
          ) : (
            f.fixes.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {f.fixes.map((fix, n) => (
                  <button key={n} type="button" onClick={() => onFix(fix, i)} className="min-h-10 rounded-lg bg-white px-3 py-1.5 text-left font-medium text-brand-700 ring-1 ring-brand-300 hover:bg-brand-50" data-testid="ad-fix">{label(fix)}</button>
                ))}
              </div>
            )
          )}
        </div>
      ))}
      {check.ai === "failed" && <Notice tone="amber">{t("The assistant did not answer, so only the simple check was made.")}{check.why ? ` ${check.why}` : ""}</Notice>}
      {check.findings.length === 0 && check.ai !== "failed" && <p className="text-sm text-green-800">✓ {t("Words, places and the page fit together.")}</p>}
    </div>
  );
}
