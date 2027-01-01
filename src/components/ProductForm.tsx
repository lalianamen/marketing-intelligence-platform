import type { CatalogProduct } from "@/lib/catalog";
import type { TFunction } from "@/lib/i18n";
import { SubmitButton } from "./SubmitButton";
import { ProductPhotoUpload } from "./ProductPhotoUpload";
import { saveProductAction } from "@/app/app/products/catalog/actions";

// One product: the common fields every marketplace uses. Each marketplace's own fields
// (category, item specifics…) are set when publishing there.

const input = "mt-1 block w-full rounded-xl border border-gray-300 min-h-11 px-3 py-2 text-[15px]";

function F({ label, name, value, hint, required, type = "text", inputMode, wide }: { label: string; name: string; value?: string | number | null; hint?: string; required?: boolean; type?: string; inputMode?: "decimal" | "numeric"; wide?: boolean }) {
  return (
    <label className={`block text-sm ${wide ? "sm:col-span-2" : ""}`}>
      <span className="font-medium text-gray-800">{label}{required && " *"}</span>
      <input name={name} type={type} inputMode={inputMode} required={required} defaultValue={value ?? ""} autoComplete="off" className={input} />
      {hint && <span className="mt-1 block text-xs text-gray-500">{hint}</span>}
    </label>
  );
}

export function ProductForm({ product, images, t }: { product?: CatalogProduct; images: { id: string; name: string; url: string | null }[]; t: TFunction }) {
  const p = product;
  return (
    <form action={saveProductAction} className="space-y-5" data-testid="product-form">
      {p && <input type="hidden" name="id" value={p.id} />}
      <div className="grid gap-4 sm:grid-cols-2">
        <F label={t("Title")} name="title" value={p?.title} required wide hint={t("What buyers see first. Marketplaces cut long titles: eBay 80 characters, Etsy 140.")} />
        <F label="SKU" name="sku" value={p?.sku} required hint={t("Your own code for this product. The same SKU joins its sales from every store.")} />
        <F label={t("Brand")} name="brand" value={p?.brand} />
        <label className="block text-sm">
          <span className="font-medium text-gray-800">{t("Condition")}</span>
          <select name="condition" defaultValue={p?.condition ?? "new"} className={input}>
            <option value="new">{t("New")}</option>
            <option value="used">{t("Used")}</option>
            <option value="refurbished">{t("Refurbished")}</option>
          </select>
        </label>
        <div className="grid grid-cols-[1fr_6rem] gap-2">
          <F label={t("Price")} name="price" value={p?.price} inputMode="decimal" />
          <F label={t("Currency")} name="currency" value={p?.currency ?? "USD"} />
        </div>
        <F label={t("Quantity in stock")} name="quantity" value={p?.quantity ?? 0} inputMode="numeric" />
        <F label="UPC / EAN" name="gtin" value={p?.gtin} hint={t("The barcode number. Amazon and Google often need it.")} />
        <F label={t("Manufacturer part number (MPN)")} name="mpn" value={p?.mpn} />
        <F label={t("Weight, lb")} name="weight_lb" value={p?.weightLb} inputMode="decimal" />
        <div className="grid grid-cols-3 gap-2">
          <F label={t("Length, in")} name="length" value={p?.dimensionsIn.length} inputMode="decimal" />
          <F label={t("Width, in")} name="width" value={p?.dimensionsIn.width} inputMode="decimal" />
          <F label={t("Height, in")} name="height" value={p?.dimensionsIn.height} inputMode="decimal" />
        </div>
      </div>
      <label className="block text-sm">
        <span className="font-medium text-gray-800">{t("Description")}</span>
        <textarea name="description" rows={6} defaultValue={p?.description} className={input} />
      </label>
      <label className="block text-sm">
        <span className="font-medium text-gray-800">{t("Extra fields")}</span>
        <textarea
          name="attributes"
          rows={4}
          defaultValue={p ? Object.entries(p.attributes).map(([k, v]) => `${k}: ${v}`).join("\n") : ""}
          placeholder={"Color: Red\nSize: M\nMaterial: Cotton"}
          className={`${input} font-mono`}
        />
        <span className="mt-1 block text-xs text-gray-500">{t("One per line: name, colon, value. Marketplaces take them for their own fields (eBay item specifics, Etsy attributes…).")}</span>
      </label>
      <fieldset className="text-sm">
        <legend className="font-medium text-gray-800">{t("Pictures")}</legend>
        {images.length > 0 ? (
          <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-6">
            {images.map((m) => (
              <label key={m.id} className="relative block cursor-pointer overflow-hidden rounded-lg border border-gray-200 has-[:checked]:ring-2 has-[:checked]:ring-brand-600">
                <input type="checkbox" name="media" value={m.id} defaultChecked={p?.mediaIds.includes(m.id)} className="absolute left-1 top-1" />
                {m.url ? <img src={m.url} alt={m.name} className="aspect-square w-full object-cover" /> : <span className="block aspect-square p-2 text-xs text-gray-500">{m.name}</span>}
              </label>
            ))}
          </div>
        ) : (
          <p className="mt-1 text-xs text-gray-500">{t("No pictures in the Media library yet. Upload them here, or paste links below.")}</p>
        )}
        <ProductPhotoUpload />
        <label className="mt-3 block">
          <span className="text-gray-700">{t("Or picture links (https), one per line")}</span>
          <textarea name="image_urls" rows={2} defaultValue={p?.imageUrls.join("\n")} className={`${input} font-mono`} />
        </label>
      </fieldset>
      <SubmitButton pendingText={t("Saving…")}>{p ? t("Save") : t("Add product")}</SubmitButton>
    </form>
  );
}
