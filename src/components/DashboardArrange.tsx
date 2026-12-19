"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { arrangeDashboardAction } from "@/app/app/dashboard-actions";
import { type BlockWidth, WIDTH_COLS, WIDTH_ORDER, widthForCols } from "@/lib/boards";
import { useT } from "./I18nProvider";

// The dashboard while customizing: the person drags a block by its handle to put it anywhere,
// and drags a block's right edge to make it wider or narrower (¼ … full width). Works with a
// mouse, a finger and the keyboard (arrow keys on the handle). Every change is saved at once.

export interface ArrangeItem {
  id: string;
  width: BlockWidth;
  /** Colors and padding of the block's box (no width classes: those come from `width`). */
  className: string;
  type: string;
  children: ReactNode;
}

// Written out in full so Tailwind sees every class.
const SPAN: Record<BlockWidth, string> = {
  quarter: "lg:col-span-3",
  third: "lg:col-span-4",
  half: "sm:col-span-2 lg:col-span-6",
  two_thirds: "sm:col-span-2 lg:col-span-8",
  three_quarters: "sm:col-span-2 lg:col-span-9",
  full: "sm:col-span-2 lg:col-span-12",
};

const WIDTH_LABEL: Record<BlockWidth, string> = { quarter: "¼ width", third: "⅓ width", half: "½ width", two_thirds: "⅔ width", three_quarters: "¾ width", full: "Full width" };

type Layout = { id: string; width: BlockWidth }[];
const sig = (l: Layout) => l.map((x) => `${x.id}:${x.width}`).join(",");

export function DashboardArrange({ items, companyId }: { items: ArrangeItem[]; companyId: string }) {
  const t = useT();
  const router = useRouter();
  const byId = new Map(items.map((i) => [i.id, i]));
  const fromProps: Layout = items.map((i) => ({ id: i.id, width: i.width }));
  const [layout, setLayout] = useState<Layout>(fromProps);
  const [dragId, setDragId] = useState<string | null>(null);
  const [resizeId, setResizeId] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const saved = useRef(sig(fromProps));
  const latest = useRef(layout);
  latest.current = layout;
  const pointerY = useRef<number | null>(null);

  // After a save or another change the page sends the stored layout again: show it.
  const propSig = sig(fromProps);
  useEffect(() => {
    saved.current = propSig;
    setLayout(items.map((i) => ({ id: i.id, width: i.width })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [propSig]);

  async function save(next: Layout) {
    if (sig(next) === saved.current) return;
    setState("saving");
    setError(null);
    const res = await arrangeDashboardAction(companyId, next).catch(() => ({ ok: false, error: "Could not save. Check the connection and try again." }));
    if (res.ok) {
      saved.current = sig(next);
      setState("saved");
      router.refresh();
    } else {
      setState("error");
      setError(res.error ?? "Could not save.");
    }
  }

  // While a block is held: follow the pointer on the whole window (React moves the block in the page,
  // which drops pointer capture), and scroll when it is near the top or bottom of the screen.
  useEffect(() => {
    if (!dragId) return;
    const id = dragId;
    const move = (e: PointerEvent) => {
      pointerY.current = e.clientY;
      const over = document
        .elementsFromPoint(e.clientX, e.clientY)
        .map((el) => (el as HTMLElement).closest<HTMLElement>("[data-arrange-id]"))
        .find((el) => el && el.dataset.arrangeId !== id);
      const target = over?.dataset.arrangeId;
      if (!target) return;
      setLayout((cur) => {
        const from = cur.findIndex((x) => x.id === id);
        const to = cur.findIndex((x) => x.id === target);
        if (from < 0 || to < 0 || from === to) return cur;
        const next = [...cur];
        const [moved] = next.splice(from, 1);
        next.splice(to, 0, moved!);
        return next;
      });
    };
    const end = () => {
      setDragId(null);
      pointerY.current = null;
      void save(latest.current);
    };
    const timer = window.setInterval(() => {
      const y = pointerY.current;
      if (y === null) return;
      if (y < 80) window.scrollBy(0, -18);
      else if (y > window.innerHeight - 80) window.scrollBy(0, 18);
    }, 30);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragId]);

  function startDrag(e: React.PointerEvent<HTMLButtonElement>, id: string) {
    if (e.button !== 0) return;
    e.preventDefault();
    pointerY.current = e.clientY;
    setDragId(id);
  }

  function moveBy(id: string, dir: -1 | 1) {
    const cur = latest.current;
    const i = cur.findIndex((x) => x.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= cur.length) return;
    const next = [...cur];
    [next[i], next[j]] = [next[j]!, next[i]!];
    setLayout(next);
    void save(next);
  }

  function setWidth(id: string, width: BlockWidth, persist: boolean) {
    const next = latest.current.map((x) => (x.id === id ? { ...x, width } : x));
    setLayout(next);
    if (persist) void save(next);
  }

  const resizeBox = useRef<HTMLElement | null>(null);

  function startResize(e: React.PointerEvent<HTMLDivElement>, id: string) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    resizeBox.current = e.currentTarget.parentElement;
    setResizeId(id);
  }

  // While a block's edge is held: its width follows the pointer, snapped to ¼ ⅓ ½ ⅔ ¾ or full.
  useEffect(() => {
    if (!resizeId) return;
    const id = resizeId;
    const move = (e: PointerEvent) => {
      const grid = gridRef.current;
      const box = resizeBox.current;
      if (!grid || !box) return;
      const col = grid.getBoundingClientRect().width / 12;
      const cols = Math.max(1, Math.min(12, (e.clientX - box.getBoundingClientRect().left) / col));
      const w = widthForCols(cols);
      if (latest.current.find((x) => x.id === id)?.width !== w) setWidth(id, w, false);
    };
    const end = () => {
      setResizeId(null);
      void save(latest.current);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resizeId]);

  const status =
    state === "saving" ? t("Saving…") : state === "saved" ? t("Saved") : state === "error" ? t(error ?? "Could not save.") : null;

  return (
    <div className="space-y-2 sm:col-span-2 lg:col-span-12">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-900" data-testid="arrange-hint">
        <span>
          {t("Drag a block by")} <span aria-hidden className="font-bold">⠿</span> {t("to put it anywhere. Drag its right edge to make it wider or narrower.")}
        </span>
        {status && (
          <span className={`text-xs ${state === "error" ? "text-red-700" : "text-gray-600"}`} role="status" data-testid="arrange-status">
            {status}
          </span>
        )}
      </div>
      <div ref={gridRef} className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-12" data-testid="dashboard">
        {layout.map((l, i) => {
          const item = byId.get(l.id);
          if (!item) return null;
          const dragging = dragId === l.id;
          const resizing = resizeId === l.id;
          return (
            <section
              key={l.id}
              id={`w-${l.id}`}
              data-arrange-id={l.id}
              className={`${SPAN[l.width]} relative scroll-mt-4 transition-shadow ${item.className} ${dragging ? "z-10 opacity-70 shadow-lg ring-2 ring-brand-500" : ""} ${resizing ? "ring-2 ring-brand-400" : ""}`}
              data-testid="dashboard-widget"
              data-widget-type={item.type}
              data-width={l.width}
            >
              <div className="mb-2 flex items-center gap-2">
                <button
                  type="button"
                  onPointerDown={(e) => startDrag(e, l.id)}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowUp" || e.key === "ArrowLeft") { e.preventDefault(); moveBy(l.id, -1); }
                    if (e.key === "ArrowDown" || e.key === "ArrowRight") { e.preventDefault(); moveBy(l.id, 1); }
                  }}
                  className={`flex touch-none select-none items-center gap-1 rounded-md bg-white px-2 py-1 text-xs text-gray-700 ring-1 ring-gray-300 hover:bg-gray-50 ${dragging ? "cursor-grabbing" : "cursor-grab"}`}
                  title={t("Drag to move. Arrow keys also move it.")}
                  aria-label={t("Move block {n}: drag, or use the arrow keys", { n: i + 1 })}
                  data-testid="drag-handle"
                >
                  <span aria-hidden className="text-base leading-none">⠿</span>
                  {t("Move")}
                </button>
                <button
                  type="button"
                  onClick={() => setWidth(l.id, WIDTH_ORDER[(WIDTH_ORDER.indexOf(l.width) + 1) % WIDTH_ORDER.length]!, true)}
                  className="rounded-md bg-white px-2 py-1 text-xs text-gray-700 ring-1 ring-gray-300 hover:bg-gray-50"
                  title={t("Change width")}
                  data-testid="width-button"
                >
                  {t(WIDTH_LABEL[l.width])}
                </button>
              </div>
              {item.children}
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label={t("Drag to change the width")}
                title={t("Drag to change the width")}
                onPointerDown={(e) => startResize(e, l.id)}
                className="group absolute -right-2 top-0 hidden h-full w-4 cursor-ew-resize touch-none items-center justify-center lg:flex"
                data-testid="resize-handle"
              >
                <span className={`h-12 w-1.5 rounded-full ${resizing ? "bg-brand-600" : "bg-gray-300 group-hover:bg-brand-500"}`} />
              </div>
              {resizing && (
                <span className="pointer-events-none absolute right-3 top-3 rounded bg-gray-900 px-2 py-0.5 text-xs text-white">
                  {t(WIDTH_LABEL[l.width])} · {WIDTH_COLS[l.width]}/12
                </span>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
