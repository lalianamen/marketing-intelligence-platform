// Runs in the browser: makes one small JPEG of a library file for the AI to look at. Of a video:
// three moments side by side. null = the browser cannot open the file; the AI then goes without it.

const SIDE = 900;
const WAIT = 12_000;

const once = (el: HTMLElement, ok: string) =>
  new Promise<void>((done, fail) => {
    const timer = setTimeout(() => fail(new Error("too long")), WAIT);
    el.addEventListener(ok, () => (clearTimeout(timer), done()), { once: true });
    el.addEventListener("error", () => (clearTimeout(timer), fail(new Error("not opened"))), { once: true });
  });

function draw(w: number, h: number, parts: number): { canvas: HTMLCanvasElement; c: CanvasRenderingContext2D; w: number; h: number } {
  const k = Math.min(1, SIDE / Math.max(w * parts, h));
  const canvas = document.createElement("canvas");
  const size = { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
  canvas.width = size.w * parts;
  canvas.height = size.h;
  const c = canvas.getContext("2d")!;
  c.fillStyle = "#fff";
  c.fillRect(0, 0, canvas.width, canvas.height);
  return { canvas, c, ...size };
}

export async function lookAt(file: { kind: "image" | "video"; url: string | null }): Promise<string | null> {
  if (!file.url) return null;
  try {
    if (file.kind === "image") {
      const img = new Image();
      img.crossOrigin = "anonymous";
      const loaded = once(img, "load");
      img.src = file.url;
      await loaded;
      const d = draw(img.naturalWidth, img.naturalHeight, 1);
      d.c.drawImage(img, 0, 0, d.w, d.h);
      return d.canvas.toDataURL("image/jpeg", 0.8);
    }
    const v = document.createElement("video");
    v.crossOrigin = "anonymous";
    v.muted = true;
    v.playsInline = true;
    v.preload = "auto";
    const loaded = once(v, "loadeddata");
    v.src = file.url;
    v.load();
    await loaded;
    const d = draw(v.videoWidth, v.videoHeight, 3);
    const long = Number.isFinite(v.duration) ? v.duration : 0;
    for (const [i, at] of [0.1, 0.5, 0.9].entries()) {
      const moved = once(v, "seeked");
      v.currentTime = Math.max(0.01, long * at);
      await moved;
      d.c.drawImage(v, i * d.w, 0, d.w, d.h);
    }
    v.removeAttribute("src");
    v.load();
    return d.canvas.toDataURL("image/jpeg", 0.75);
  } catch {
    return null;
  }
}
