import sharp from "sharp";

// Instagram takes only JPEG, up to 8 MB, 320–1440 px wide, shaped between 4:5 (tall) and 1.91:1 (wide).
// Any library picture is prepared for it on the fly: converted, and given white margins when its shape
// is outside those limits, so nothing is cut off. The library keeps the original.

const TALLEST = 4 / 5;
const WIDEST = 1.91;
const MAX_WIDTH = 1440;
const MAX_BYTES = 8 * 1000 * 1000;
const WHITE = { r: 255, g: 255, b: 255 };

/** Google Business Profile takes JPG and PNG, 10 KB – 5 MB. Nothing is cut off and no margins are added. */
export async function forGoogleBusiness(input: Buffer): Promise<Buffer> {
  return sharp(input).rotate().resize(2048, 2048, { fit: "inside", withoutEnlargement: true }).flatten({ background: WHITE }).toColorspace("srgb").jpeg({ quality: 88 }).toBuffer();
}

export async function forInstagram(input: Buffer): Promise<Buffer> {
  const meta = await sharp(input).metadata();
  const turned = (meta.orientation ?? 1) >= 5; // a phone photo stored on its side
  const w = (turned ? meta.height : meta.width) ?? 0;
  const h = (turned ? meta.width : meta.height) ?? 0;
  if (!w || !h) throw new Error("not a picture");
  const ratio = w / h;
  const fits = ratio >= TALLEST && ratio <= WIDEST;
  if (fits && meta.format === "jpeg" && (meta.orientation ?? 1) === 1 && meta.space === "srgb" && w >= 320 && w <= MAX_WIDTH && input.length <= MAX_BYTES) return input;

  // Rounded inwards, so the result never lands just outside the limits.
  let boxW = ratio < TALLEST ? Math.ceil(h * TALLEST) : w;
  let boxH = ratio > WIDEST ? Math.ceil(w / WIDEST) : h;
  const scale = Math.min(MAX_WIDTH, Math.max(320, boxW)) / boxW;
  boxW = Math.round(boxW * scale);
  boxH = ratio < TALLEST ? Math.floor(boxW / TALLEST) : ratio > WIDEST ? Math.ceil(boxW / WIDEST) : Math.round(boxH * scale);
  return sharp(input)
    .rotate()
    .resize(boxW, boxH, { fit: "contain", background: WHITE })
    .flatten({ background: WHITE })
    .toColorspace("srgb")
    .jpeg({ quality: 90 })
    .toBuffer();
}
