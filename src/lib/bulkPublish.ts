import type { CatalogProduct } from "./catalog";
import { tk } from "./i18n";
import { fieldValues, missingFields, type ListingField, type ListingSettings } from "./publish";

// Bulk publish: many products to one marketplace with one press. A product that was already set
// up there keeps its own settings; the others copy the category and account settings of the
// product last set up on that marketplace, and take the marketplace's fields from their own data.

/** Settings that belong to one product only and are never copied to another. */
const OWN_OPTIONS = new Set(["tags"]);

export function templateFrom(s: ListingSettings): ListingSettings {
  return {
    categoryId: s.categoryId,
    categoryName: s.categoryName,
    options: Object.fromEntries(Object.entries(s.options ?? {}).filter(([k]) => !OWN_OPTIONS.has(k))),
  };
}

export type BulkPlan =
  | { ok: true; settings: ListingSettings; copied: boolean }
  | { ok: false; reason: string; vars?: Record<string, string | number> };

/**
 * What one product will be published with.
 * `fields` = the marketplace's fields for the category the product ends up in.
 */
export function bulkSettings(
  p: CatalogProduct,
  saved: ListingSettings | null,
  template: ListingSettings | null,
  fields: ListingField[],
  categoryOptional: boolean,
): BulkPlan {
  const own = saved && (saved.categoryId || categoryOptional) ? saved : null;
  const base = own ?? (template ? { ...templateFrom(template), ...(saved?.images ? { images: saved.images } : {}) } : categoryOptional ? {} : null);
  if (!base) return { ok: false, reason: tk("Set up one product on this marketplace first (its page → Publish). The others copy its category and settings.") };
  if (!base.categoryId && !categoryOptional) return { ok: false, reason: tk("Choose a category on the product's own publish page.") };
  const values = fieldValues(fields, p, own?.fields ?? {});
  const missing = missingFields(fields, values);
  if (missing.length) return { ok: false, reason: tk("Fill on the product's own publish page: {fields}."), vars: { fields: missing.slice(0, 6).join(", ") } };
  return {
    ok: true,
    copied: !own,
    settings: { ...base, fields: { ...(own?.fields ?? {}), ...Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim())) }, schema: fields.map((f) => ({ key: f.key, label: f.label, required: f.required })) },
  };
}
