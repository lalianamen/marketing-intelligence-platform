"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { tk } from "@/lib/i18n";
import { useT } from "../I18nProvider";
import { finishUpload, startUpload } from "@/app/app/studio/actions";

// Drop or pick pictures and videos. Each file goes straight from the browser to storage with a
// one-time link (big videos never pass through the app), then the library row is confirmed.

interface Row {
  name: string;
  progress: number;
  error?: string;
  done?: boolean;
}

export function measure(file: File): Promise<{ width: number | null; height: number | null; duration: number | null }> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const done = (v: { width: number | null; height: number | null; duration: number | null }) => {
      URL.revokeObjectURL(url);
      resolve(v);
    };
    setTimeout(() => done({ width: null, height: null, duration: null }), 8000);
    if (file.type.startsWith("image/")) {
      const img = new Image();
      img.onload = () => done({ width: img.naturalWidth, height: img.naturalHeight, duration: null });
      img.onerror = () => done({ width: null, height: null, duration: null });
      img.src = url;
    } else {
      const v = document.createElement("video");
      v.preload = "metadata";
      v.onloadedmetadata = () => done({ width: v.videoWidth || null, height: v.videoHeight || null, duration: Number.isFinite(v.duration) ? v.duration : null });
      v.onerror = () => done({ width: null, height: null, duration: null });
      v.src = url;
    }
  });
}

export function put(url: string, file: File, onProgress: (p: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("content-type", file.type);
    xhr.setRequestHeader("x-upsert", "false");
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(xhr.status === 413 ? tk("larger than storage allows") : `${tk("upload failed")} (${xhr.status})`)));
    xhr.onerror = () => reject(new Error(tk("connection lost")));
    xhr.send(file);
  });
}

export function MediaUploader({ maxMb }: { maxMb: number }) {
  const router = useRouter();
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);

  async function upload(files: File[]) {
    if (files.length === 0) return;
    setBusy(true);
    const start = rows.length;
    setRows((r) => [...r, ...files.map((f) => ({ name: f.name, progress: 0 }))]);
    const set = (i: number, patch: Partial<Row>) => setRows((r) => r.map((row, j) => (j === start + i ? { ...row, ...patch } : row)));
    // Two at a time: fast, without choking a phone connection.
    let next = 0;
    const worker = async () => {
      while (next < files.length) {
        const i = next++;
        const file = files[i]!;
        try {
          const ticket = await startUpload({ name: file.name, type: file.type, size: file.size });
          if (!ticket.ok) throw new Error(ticket.error);
          const dims = await measure(file);
          await put(ticket.uploadUrl, file, (p) => set(i, { progress: p }));
          const fin = await finishUpload({ mediaId: ticket.mediaId, ...dims });
          if (!fin.ok) throw new Error(fin.error ?? tk("could not save"));
          set(i, { progress: 100, done: true });
        } catch (err) {
          set(i, { error: (err as Error).message });
        }
      }
    };
    await Promise.all([worker(), worker()]);
    setBusy(false);
    router.refresh();
  }

  return (
    <div className="space-y-3">
      <div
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
        className={`rounded-xl border-2 border-dashed p-6 text-center ${over ? "border-brand-500 bg-brand-50" : "border-gray-300 bg-white"}`}
      >
        <p className="text-sm text-gray-700">{t("Drop pictures and videos here")}</p>
        <p className="mt-1 text-xs text-gray-500">{t("JPG, PNG, MP4, MOV · up to {n} MB each. Pictures are prepared for Instagram by themselves.", { n: maxMb })}</p>
        <button
          type="button"
          disabled={busy}
          onClick={() => input.current?.click()}
          className="mt-3 inline-flex items-center rounded-lg bg-brand-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
        >
          {busy ? t("Uploading…") : t("Choose files")}
        </button>
        <input
          ref={input}
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime,video/webm"
          className="hidden"
          data-testid="studio-file-input"
          onChange={(e) => {
            void upload(Array.from(e.target.files ?? []));
            e.target.value = "";
          }}
        />
      </div>
      {rows.length > 0 && (
        <ul className="space-y-1 text-sm" data-testid="upload-list">
          {rows.map((r, i) => (
            <li key={i} className="flex items-center gap-3">
              <span className="min-w-0 flex-1 truncate text-gray-800">{r.name}</span>
              {r.error ? (
                <span className="text-red-700">{t(r.error.replace(/ \(\d+\)$/, ""))}{/ \(\d+\)$/.exec(r.error)?.[0] ?? ""}</span>
              ) : r.done ? (
                <span className="text-green-700">{t("Added")}</span>
              ) : (
                <span className="w-32">
                  <span className="block h-2 rounded bg-gray-200">
                    <span className="block h-2 rounded bg-brand-600" style={{ width: `${r.progress}%` }} />
                  </span>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
