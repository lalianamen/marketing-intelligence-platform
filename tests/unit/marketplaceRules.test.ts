import { describe, expect, it } from "vitest";
import { checkListing, chosenImages, RULES, type ListingImage } from "@/lib/marketplaceRules";
import { listingTags } from "@/lib/publish";

const img = (key: string, over: Partial<ListingImage> = {}): ListingImage => ({ key, url: `https://x.example/${key}.jpg`, name: `${key}.jpg`, thumb: null, ...over });
const base = { title: "Red mug", description: "", price: 10, tags: [] as string[], available: 1 };

describe("marketplace rules", () => {
  it("each marketplace has its own photo limit", () => {
    expect(RULES.ebay.images.max).toBe(24);
    expect(RULES.etsy.images.max).toBe(20);
    expect(RULES.ebay.titleMax).toBe(80);
    expect(RULES.etsy.tags).toEqual({ max: 13, length: 20 });
  });

  it("chosen photos keep their order and are cut to the marketplace's limit", () => {
    const all = Array.from({ length: 30 }, (_, i) => img(`p${i}`));
    expect(chosenImages(all, undefined, "etsy")).toHaveLength(20);
    expect(chosenImages(all, ["p5", "p1", "gone"], "ebay").map((i) => i.key)).toEqual(["p5", "p1"]);
  });

  it("blocks what the marketplace refuses, warns about the rest", () => {
    const small = img("a", { width: 400, height: 400, sizeBytes: 13 * 1024 * 1024, mime: "image/jpeg" });
    const r = checkListing("ebay", { ...base, title: "x".repeat(81), images: [small] });
    expect(r.problems.map((p) => p.text)).toEqual([
      "Photo {name} is {w}×{h} px: needs at least {min} px.",
      "Photo {name} is larger than {mb} MB.",
      "The title has {n} characters: at most {max}. Shorten it here (own title) or on the product.",
    ]);
    const ok = checkListing("ebay", { ...base, images: [img("b", { width: 1000, height: 1000, mime: "image/png" })] });
    expect(ok.problems).toEqual([]);
    expect(ok.warnings[0]!.text).toContain("looks sharper");
  });

  it("Etsy: tags, price, photo format and too many ticked photos", () => {
    const r = checkListing("etsy", { ...base, price: 0.1, tags: [...Array(14)].map((_, i) => `tag${i}`).concat(["a-very-long-tag-over-twenty"]), images: [img("w", { mime: "image/webp" })], chosenCount: 21, available: 25 });
    const texts = r.problems.map((p) => p.text);
    expect(texts).toContain("Takes at most {n} photos: {m} are chosen.");
    expect(texts).toContain("Photo {name}: this format is not accepted (takes {list}).");
    expect(texts).toContain("At most {n} tags: {m} are set.");
    expect(texts).toContain("Tags up to {n} characters each: {list}.");
    expect(texts).toContain("The price must be at least {min}.");
  });

  it("no photos: eBay and Etsy refuse, own stores allow", () => {
    expect(checkListing("ebay", { ...base, images: [], available: 0 }).problems[0]!.text).toBe("Needs at least {n} photo(s).");
    expect(checkListing("shopify", { ...base, images: [], available: 0 }).problems).toEqual([]);
  });

  it("reads tags where each marketplace keeps them", () => {
    expect(listingTags({ options: { tags: "a | b" } })).toEqual(["a", "b"]);
    expect(listingTags({ fields: { tags: "c" } })).toEqual(["c"]);
  });
});
