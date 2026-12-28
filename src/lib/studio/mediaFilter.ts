// The filters of the Media library (photo or video, and the shape of the frame) live in the page address, together with
// the place carried over from the reach map.

export type MediaKind = "image" | "video";

export const mediaKind = (v: unknown): MediaKind | null => (v === "image" || v === "video" ? v : null);

/** Shape of the frame. "9x16" is the exact full-screen format (Reels, Stories, Shorts, TikTok); those files are vertical too. */
export const SHAPES = ["9x16", "vertical", "square", "horizontal"] as const;
export type MediaShape = (typeof SHAPES)[number];

export const mediaShape = (v: unknown): MediaShape | null => SHAPES.find((s) => s === v) ?? null;

interface Sized {
  width: number | null;
  height: number | null;
}

const near = (ratio: number, target: number, by: number) => Math.abs(ratio / target - 1) <= by;

/** Does the file have this shape? A file whose size is unknown has none. */
export function hasShape({ width, height }: Sized, shape: MediaShape): boolean {
  if (!width || !height) return false;
  const r = width / height;
  const square = near(r, 1, 0.03);
  if (shape === "9x16") return near(r, 9 / 16, 0.03);
  if (shape === "square") return square;
  return !square && (shape === "vertical" ? r < 1 : r > 1);
}

const RATIOS: [number, number][] = [[9, 16], [2, 3], [3, 4], [4, 5], [1, 1], [5, 4], [4, 3], [3, 2], [16, 9]];

/** The usual name of the proportions, e.g. 9:16; null when they are not a common one. */
export function ratioLabel({ width, height }: Sized): string | null {
  if (!width || !height) return null;
  const hit = RATIOS.find(([w, h]) => near(width / height, w / h, 0.03));
  return hit ? `${hit[0]}:${hit[1]}` : null;
}

/** Address of the library with these filters; keeps the place picked on the map. */
export function libraryHref(kind: MediaKind | null, where = "", shape: MediaShape | null = null): string {
  const q = new URLSearchParams();
  if (kind) q.set("kind", kind);
  if (shape) q.set("shape", shape);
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
