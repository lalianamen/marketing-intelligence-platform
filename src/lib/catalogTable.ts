import Papa from "papaparse";
import { checkProduct, CSV_COLUMNS, type CatalogProduct, type Condition, type ProductInput } from "./catalog";
import { norm, type ListingSettings } from "./publish";

// The product table: one row per product, one column per value (common fields + every extra
// field). Marketplaces take their fields from these columns: "Color" feeds eBay's and Etsy's
// Color, Brand / MPN / UPC feed theirs. Client-safe.

export type BaseColumn = (typeof CSV_COLUMNS)[number];
export const ATTR = "a:"; // attribute column key prefix

export const BASE_LABEL: Record<BaseColumn, string> = {
  sku: "SKU", title: "Title", description: "Description", brand: "Brand", condition: "Condition", price: "Price", currency: "Currency",
  quantity: "Quantity", gtin: "UPC / EAN", mpn: "MPN", weight_lb: "Weight, lb", length_in: "Length, in", width_in: "Width, in", height_in: "Height, in", images: "Picture links",
};

/** Row cells by column key; `id` is empty for a new row. */
export interface TableRow {
  id: string;
  cells: Record<string, string>;
}

const numText = (v: number | null | undefined) => (v === null || v === undefined ? "" : String(v));

export function rowFromProduct(p: CatalogProduct): TableRow {
  const cells: Record<string, string> = {
    sku: p.sku, title: p.title, description: p.description, brand: p.brand, condition: p.condition, price: numText(p.price), currency: p.currency,
    quantity: String(p.quantity), gtin: p.gtin, mpn: p.mpn, weight_lb: numText(p.weightLb), length_in: numText(p.dimensionsIn.length),
    width_in: numText(p.dimensionsIn.width), height_in: numText(p.dimensionsIn.height), images: p.imageUrls.join(" | "),
  };
  for (const [k, v] of Object.entries(p.attributes)) cells[ATTR + k] = v;
  return { id: p.id, cells };
}

/** Every extra-field name used by these products, in first-seen order. */
export function attributeNames(products: Pick<CatalogProduct, "attributes">[]): string[] {
  const seen = new Map<string, string>();
  for (const p of products) for (const k of Object.keys(p.attributes)) if (!seen.has(norm(k) || k)) seen.set(norm(k) || k, k);
  return [...seen.values()];
}

const num = (v: string | undefined): number | null => {
  const s = (v ?? "").trim().replace(/[$,]/g, "");
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
};

/** A table row → a checked product (same rules as the form and the CSV import). */
export function rowToInput(cells: Record<string, string>): { product: ProductInput; problems: string[] } {
  const g = (k: string) => (cells[k] ?? "").trim();
  const attributes: Record<string, string> = {};
  for (const [k, v] of Object.entries(cells)) if (k.startsWith(ATTR) && k.length > ATTR.length && v.trim()) attributes[k.slice(ATTR.length).trim()] = v.trim();
  const cond = (g("condition") || "new").toLowerCase();
  const dims: ProductInput["dimensionsIn"] = {};
  for (const d of ["length", "width", "height"] as const) {
    const x = num(cells[`${d}_in`]);
    if (x !== null) dims[d] = x;
  }
  return checkProduct({
    sku: g("sku"),
    title: g("title"),
    description: cells.description ?? "",
    brand: g("brand"),
    condition: (cond.startsWith("refurb") ? "refurbished" : cond.startsWith("used") ? "used" : cond) as Condition,
    price: num(cells.price),
    currency: (g("currency") || "USD").toUpperCase(),
    quantity: g("quantity") ? Number(g("quantity").replace(/,/g, "")) : 0,
    gtin: g("gtin"),
    mpn: g("mpn"),
    weightLb: num(cells.weight_lb),
    dimensionsIn: dims,
    imageUrls: g("images").split(/[|\s]+/).filter(Boolean),
    attributes,
  });
}

/** The table as a CSV the import reads back (same column names). */
export function tableCsv(rows: TableRow[], attrs: string[]): string {
  return Papa.unparse({
    fields: [...CSV_COLUMNS, ...attrs],
    data: rows.map((r) => [...CSV_COLUMNS.map((c) => r.cells[c] ?? ""), ...attrs.map((a) => r.cells[ATTR + a] ?? "")]),
  });
}

// ---- Which marketplace takes which column ----

const SPECIAL_COLUMN: Record<string, BaseColumn> = { brand: "brand", vendor: "brand", mpn: "mpn", manufacturerpartnumber: "mpn", upc: "gtin", ean: "gtin", gtin: "gtin", isbn: "gtin" };

export interface ListingSchema {
  productId: string;
  channel: string;
  settings: ListingSettings;
}

export interface Needs {
  /** Column key → marketplaces that take it. */
  usedBy: Record<string, string[]>;
  /** Fields marketplaces ask for that no column has yet (suggested new columns). */
  suggested: string[];
  /** `${productId}|${columnKey}` → marketplaces that cannot publish without it. */
  missing: Record<string, string[]>;
}

/** The column a marketplace field reads: Brand/MPN/UPC → their own columns, else the extra field with the same name. */
export function columnFor(label: string, attrs: string[]): string {
  const k = norm(label);
  if (SPECIAL_COLUMN[k]) return SPECIAL_COLUMN[k]!;
  const a = attrs.find((x) => norm(x) === k);
  return ATTR + (a ?? label);
}

export function marketplaceNeeds(rows: TableRow[], attrs: string[], listings: ListingSchema[], label: (channel: string) => string): Needs {
  const usedBy: Record<string, Set<string>> = {};
  const suggested = new Map<string, string>();
  const missing: Record<string, Set<string>> = {};
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const l of listings) {
    const row = byId.get(l.productId);
    for (const f of l.settings.schema ?? []) {
      const col = columnFor(f.label, attrs);
      (usedBy[col] ??= new Set()).add(label(l.channel));
      if (col.startsWith(ATTR) && !attrs.some((a) => ATTR + a === col)) suggested.set(norm(f.label), f.label);
      if (row && f.required && !(l.settings.fields?.[f.key] ?? "").trim() && !(row.cells[col] ?? "").trim() && !(norm(f.label) === "brand")) {
        (missing[`${row.id}|${col}`] ??= new Set()).add(label(l.channel));
      }
    }
  }
  const arr = (m: Record<string, Set<string>>) => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, [...v].sort()]));
  return { usedBy: arr(usedBy), suggested: [...suggested.values()], missing: arr(missing) };
}
