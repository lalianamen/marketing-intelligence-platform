import { inflateRawSync } from "node:zlib";

/** The first file of a ZIP archive as text (Microsoft hands out its reports zipped, one CSV inside). */
export function unzipFirst(zip: Buffer): string {
  // The list of files is at the end: sizes in front of the file itself may be empty.
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw new Error("not a zip file");
  const entry = zip.readUInt32LE(end + 16);
  if (zip.readUInt32LE(entry) !== 0x02014b50) throw new Error("broken zip file");
  const method = zip.readUInt16LE(entry + 10);
  const size = zip.readUInt32LE(entry + 20);
  const local = zip.readUInt32LE(entry + 42);
  const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
  const data = zip.subarray(start, start + size);
  if (method !== 0 && method !== 8) throw new Error("unknown zip method");
  return (method === 8 ? inflateRawSync(data) : data).toString("utf8").replace(/^\uFEFF/, "");
}
