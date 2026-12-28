import { useEffect, useRef, type RefObject } from "react";
import { vName } from "@/lib/studio/placeForm";

/** Reads one variant's fields of the ad form. */
export interface VariantFields {
  get(field: string): string;
  has(field: string): boolean;
  num(field: string): number;
  /** Every field of this variant as sent, except the named ones. */
  entries(except?: string[]): [string, string][];
}

/** Calls `read` now and on every change of the variant that `box` stands in. */
export function useVariantForm(box: RefObject<HTMLElement | null>, account: string, variant: number, read: (f: VariantFields) => void) {
  const latest = useRef(read);
  useEffect(() => {
    latest.current = read;
  });
  useEffect(() => {
    const form = box.current?.closest("form");
    const root = box.current?.closest("[data-testid=ad-variant]");
    if (!form || !root) return;
    const run = () => {
      const f = new FormData(form);
      const prefix = vName(account, variant, "");
      const get = (k: string) => String(f.get(prefix + k) ?? "");
      latest.current({
        get,
        has: (k) => f.getAll(prefix + k).length > 0,
        num: (k) => Number(get(k).replace(",", ".")) || 0,
        entries: (except = []) => [...f].filter(([k]) => k.startsWith(prefix) && !except.includes(k.slice(prefix.length))).map(([k, v]) => [k, String(v)]),
      });
    };
    run();
    root.addEventListener("input", run);
    // Interests and audiences are added with buttons, which send no input event.
    const seen = new MutationObserver((list) => list.some((m) => !(m.target as Element).closest?.("[data-live]")) && run());
    seen.observe(root, { childList: true, subtree: true });
    return () => {
      root.removeEventListener("input", run);
      seen.disconnect();
    };
  }, [box, account, variant]);
}
