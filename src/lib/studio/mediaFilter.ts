// The All / Photos / Videos filter of the Media library lives in the page address, together with
// the place carried over from the reach map.

export type MediaKind = "image" | "video";

export const mediaKind = (v: unknown): MediaKind | null => (v === "image" || v === "video" ? v : null);

/** Address of the library with this filter; keeps the place picked on the map. */
export function libraryHref(kind: MediaKind | null, where = ""): string {
  const q = new URLSearchParams();
  if (kind) q.set("kind", kind);
  if (where) q.set("where", where);
  return q.size ? `/app/studio?${q}` : "/app/studio";
}

/** Video length as people read it: 0:32, 12:05, 1:02:05. */
export function fmtDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor(s / 60) % 60;
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}
