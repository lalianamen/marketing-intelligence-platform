import Papa from "papaparse";

// Product catalog: the company's own products, kept once and published to each marketplace with
// that marketplace's own settings. Client-safe (types and pure helpers only).

export const CONDITIONS = ["new", "used", "refurbished"] as const;
export type Condition = (typeof CONDITIONS)[number];

export interface CatalogProduct {
  id: string;
  sku: string;
  title: string;
  description: string;
  brand: string;
  condition: Condition;
  price: number | null;
  currency: string;
  quantity: number;
  gtin: string;
  mpn: string;
  weightLb: number | null;
  dimensionsIn: { length?: number; width?: number; height?: number };
  mediaIds: string[];
  imageUrls: string[];
  attributes: Record<string, string>;
  source: "manual" | "csv" | "store";
  status: "active" | "archived";
  updatedAt: string;
}

/** What a form or a CSV row gives; checked by `checkProduct`. */
export type ProductInput = Omit<CatalogProduct, "id" | "source" | "status" | "updatedAt" | "mediaIds"> & { mediaIds?: string[] };

const MAX_ATTRS = 50;
const num = (v: string | undefined): number | null => {
  const s = (v ?? "").trim().replace(/[$,]/g, "");
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
};

/** A link a marketplace can download: public https, no spaces. */
export function imageUrlOk(u: string): boolean {
  try {
    const x = new URL(u);
    return x.protocol === "https:" && !x.username && !x.password && !/\s/.test(u) && u.length <= 500;
  } catch {
    return false;
  }
}

/** Checks and cleans one product. Returns plain-English problems (shown translated). */
export function checkProduct(p: ProductInput): { product: ProductInput; problems: string[] } {
  const problems: string[] = [];
  const out: ProductInput = {
    ...p,
    sku: p.sku.trim(),
    title: p.title.trim().replace(/\s+/g, " "),
    description: p.description.trim(),
    brand: p.brand.trim(),
    currency: (p.currency || "USD").trim().toUpperCase(),
    gtin: p.gtin.replace(/[\s-]/g, ""),
    mpn: p.mpn.trim(),
    imageUrls: [...new Set(p.imageUrls.map((u) => u.trim()).filter(Boolean))],
    attributes: Object.fromEntries(
      Object.entries(p.attributes)
        .map(([k, v]) => [k.trim().slice(0, 65), String(v).trim().slice(0, 500)])
        .filter(([k, v]) => k && v),
    ),
  };
  if (!out.sku || out.sku.length > 100 || /\s/.test(out.sku)) problems.push("SKU is required: up to 100 characters, no spaces.");
  if (!out.title) problems.push("Title is required.");
  if (out.title.length > 300) problems.push("Title is longer than 300 characters.");
  if (out.description.length > 20000) problems.push("Description is longer than 20,000 characters.");
  if (!(CONDITIONS as readonly string[]).includes(out.condition)) problems.push("Condition must be new, used or refurbished.");
  if (out.price !== null && !(Number.isFinite(out.price) && out.price >= 0 && out.price <= 10_000_000)) problems.push("Price must be a number, for example 19.99.");
  if (!/^[A-Z]{3}$/.test(out.currency)) problems.push("Currency must be three letters, for example USD.");
  if (!(Number.isInteger(out.quantity) && out.quantity >= 0 && out.quantity <= 1_000_000)) problems.push("Quantity must be a whole number, 0 or more.");
  if (out.gtin && !/^([0-9]{8}|[0-9]{12,14})$/.test(out.gtin)) problems.push("UPC / EAN must have 8, 12, 13 or 14 digits.");
  if (out.weightLb !== null && !(Number.isFinite(out.weightLb) && out.weightLb >= 0)) problems.push("Weight must be a number of pounds.");
  for (const [k, v] of Object.entries(out.dimensionsIn)) if (v !== undefined && !(Number.isFinite(v) && v >= 0)) problems.push(`${k} must be a number of inches.`);
  if (out.imageUrls.length > 24) problems.push("Up to 24 pictures.");
  if (out.imageUrls.some((u) => !imageUrlOk(u))) problems.push("Picture links must be full https:// addresses.");
  if (Object.keys(out.attributes).length > MAX_ATTRS) problems.push(`Up to ${MAX_ATTRS} extra fields.`);
  return { product: out, problems };
}

// ---------------------------------------------------------------------------
// CSV: one row per product. Known columns are read by name (case and spaces do not matter);
// every other column becomes an extra field ("Color", "Size"…). Picture links: image_url,
// image_url_2… or one "images" column separated by | or spaces.
// ---------------------------------------------------------------------------

export const CSV_COLUMNS = ["sku", "title", "description", "brand", "condition", "price", "currency", "quantity", "gtin", "mpn", "weight_lb", "length_in", "width_in", "height_in", "images"] as const;

const ALIASES: Record<string, string> = {
  sku: "sku", "item sku": "sku", "seller sku": "sku", "variant sku": "sku",
  title: "title", name: "title", "product name": "title",
  description: "description", "body (html)": "description", "body html": "description",
  brand: "brand", vendor: "brand",
  condition: "condition",
  price: "price", "variant price": "price",
  currency: "currency",
  quantity: "quantity", qty: "quantity", stock: "quantity", inventory: "quantity", "variant inventory qty": "quantity",
  gtin: "gtin", upc: "gtin", ean: "gtin", barcode: "gtin", "variant barcode": "gtin",
  mpn: "mpn",
  weight_lb: "weight_lb", "weight (lb)": "weight_lb", weight: "weight_lb",
  length_in: "length_in", length: "length_in", width_in: "width_in", width: "width_in", height_in: "height_in", height: "height_in",
  images: "images", image: "images", "image src": "images", image_url: "images", "image url": "images", "picture url": "images",
};

const key = (h: string) => {
  const k = h.trim().toLowerCase().replace(/\s+/g, " ");
  return ALIASES[k] ?? ALIASES[k.replace(/[_ ]?\d+$/, "")] ?? null;
};

export interface CsvResult {
  products: ProductInput[];
  errors: { row: number; problems: string[] }[];
  extraColumns: string[];
}

export function parseCatalogCsv(text: string, maxRows = 5000): CsvResult {
  const parsed = Papa.parse<string[]>(text.replace(/^\uFEFF/, ""), { skipEmptyLines: "greedy" });
  const [header = [], ...rows] = parsed.data;
  const cols = header.map((h) => ({ name: h.trim(), key: key(h) }));
  const extraColumns = cols.filter((c) => !c.key && c.name).map((c) => c.name);
  const products: ProductInput[] = [];
  const errors: CsvResult["errors"] = [];
  if (!cols.some((c) => c.key === "sku") || !cols.some((c) => c.key === "title")) {
    return { products, errors: [{ row: 1, problems: ["The first row must name the columns, with at least sku and title."] }], extraColumns };
  }
  const seen = new Set<string>();
  rows.slice(0, maxRows).forEach((cells, i) => {
    const v: Record<string, string> = {};
    const images: string[] = [];
    const attributes: Record<string, string> = {};
    cols.forEach((c, j) => {
      const cell = (cells[j] ?? "").trim();
      if (!cell) return;
      if (c.key === "images") images.push(...cell.split(/[|\s]+/).filter(Boolean));
      else if (c.key) v[c.key] ??= cell;
      else if (c.name) attributes[c.name] = cell;
    });
    const cond = (v.condition ?? "new").toLowerCase();
    const { product, problems } = checkProduct({
      sku: v.sku ?? "",
      title: v.title ?? "",
      description: v.description ?? "",
      brand: v.brand ?? "",
      condition: (cond.startsWith("refurb") ? "refurbished" : cond.startsWith("used") ? "used" : cond) as Condition,
      price: num(v.price),
      currency: v.currency ?? "USD",
      quantity: v.quantity ? Number(v.quantity.replace(/,/g, "")) : 0,
      gtin: v.gtin ?? "",
      mpn: v.mpn ?? "",
      weightLb: num(v.weight_lb),
      dimensionsIn: Object.fromEntries((["length", "width", "height"] as const).map((d) => [d, num(v[`${d}_in`]) ?? undefined]).filter(([, x]) => x !== undefined)),
      imageUrls: images,
      attributes,
    });
    if (product.sku && seen.has(product.sku.toLowerCase())) problems.push("This SKU is already in the file above.");
    seen.add(product.sku.toLowerCase());
    if (problems.length) errors.push({ row: i + 2, problems });
    else products.push(product);
  });
  if (rows.length > maxRows) errors.push({ row: maxRows + 2, problems: [`Only the first ${maxRows} products are read at once.`] });
  return { products, errors, extraColumns };
}

/** Example file for the "Download template" link. */
export const CATALOG_TEMPLATE = [
  "sku,title,description,brand,condition,price,currency,quantity,gtin,mpn,weight_lb,length_in,width_in,height_in,images,Color,Size",
  'MUG-RED-12,Red ceramic mug 12 oz,"Glazed ceramic mug, dishwasher safe.",Acme,new,14.99,USD,25,012345678905,AC-MUG-12,1.1,5,4,4,https://example.com/mug-red.jpg,Red,12 oz',
].join("\n");
