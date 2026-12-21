"use client";

import { useRef, useState } from "react";
import { tk } from "@/lib/i18n";
import { useT } from "./I18nProvider";
import { finishUpload, startUpload } from "@/app/app/studio/actions";
import { measure, put } from "./studio/MediaUploader";

// Add photos right in the product card: each file goes to the Media library (straight to storage)
// and is ticked for this product. Saving the product keeps them.

interface Shot {
  name: string;
  preview: string;
  progress: number;
  mediaId?: string;
  error?: string;
  small?: boolean;
}

/** Below this the strictest marketplace (Etsy, 635 px) refuses the first photo. */
const MIN_SIDE = 635;

export function ProductPhotoUpload() {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  const [shots, setShots] = useState<Shot[]>([]);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);

  async function upload(files: File[]) {
    const pics = files.filter((f) => f.type.startsWith("image/"));
    if (pics.length === 0) return;
    setBusy(true);
    const start = shots.length;
    setShots((s) => [...s, ...pics.map((f) => ({ name: f.name, preview: URL.createObjectURL(f), progress: 0 }))]);
    const set = (i: number, patch: Partial<Shot>) => setShots((s) => s.map((x, j) => (j === start + i ? { ...x, ...patch } : x)));
    let next = 0;
    const worker = async () => {
      while (next < pics.length) {
        const i = next++;
        const file = pics[i]!;
        try {
          const ticket = await startUpload({ name: file.name, type: file.type, size: file.size });
          if (!ticket.ok) throw new Error(ticket.error);
          const dims = await measure(file);
          await put(ticket.uploadUrl, file, (p) => set(i, { progress: p }));
          const fin = await finishUpload({ mediaId: ticket.mediaId, ...dims });
          if (!fin.ok) throw new Error(fin.error ?? tk("could not save"));
          const side = Math.min(dims.width ?? 0, dims.height ?? 0);
          set(i, { progress: 100, mediaId: ticket.mediaId, small: side > 0 && side < MIN_SIDE });
        } catch (err) {
          set(i, { error: (err as Error).message });
        }
      }
    };
    await Promise.all([worker(), worker()]);
    setBusy(false);
  }

  return (
    <div
      className={`mt-2 rounded-lg border-2 border-dashed p-3 ${over ? "border-brand-500 bg-brand-50" : "border-gray-300"}`}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        void upload(Array.from(e.dataTransfer.files));
      }}
      data-testid="product-photo-upload"
    >
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => input.current?.click()}
          className="inline-flex items-center rounded-lg bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
        >
          {busy ? t("Uploading…") : t("Upload photos")}
        </button>
        <span className="text-xs text-gray-500">{t("Or drop them here. They go to the Media library too. Best 2000 px or more on the short side.")}</span>
      </div>
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        multiple
        className="hidden"
        onChange={(e) => {
          void upload(Array.from(e.target.files ?? []));
          e.target.value = "";
        }}
      />
      {shots.length > 0 && (
        <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-6">
          {shots.map((s, i) => (
            <div key={i} className="relative overflow-hidden rounded-lg border border-gray-200">
              <img src={s.preview} alt={s.name} className="aspect-square w-full object-cover" />
              {s.mediaId && <input type="hidden" name="media" value={s.mediaId} />}
              <span className={`absolute inset-x-0 bottom-0 px-1 py-0.5 text-[10px] ${s.error ? "bg-red-600 text-white" : s.small ? "bg-amber-500 text-white" : "bg-white/80 text-gray-700"}`}>
                {s.error ? s.error : s.mediaId ? (s.small ? t("Small for Etsy") : t("Added")) : `${s.progress}%`}
              </span>
            </div>
          ))}
        </div>
      )}
      {shots.some((s) => s.mediaId) && <p className="mt-2 text-xs text-gray-600">{t("Press Save to keep the new photos on this product.")}</p>}
    </div>
  );
}
