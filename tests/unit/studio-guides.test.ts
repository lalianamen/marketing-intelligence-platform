import { describe, expect, it } from "vitest";
import { metaMissing, parseMissing } from "@/lib/studio/guides";

describe("Ad Studio setup guides", () => {
  it("points at the Page step when Facebook shared no Page", () => {
    expect(metaMissing([])).toBe("page");
    expect(metaMissing([{ platform: "meta_ads" }])).toBe("page");
  });
  it("points at the Instagram step when a Page has no linked Instagram", () => {
    expect(metaMissing([{ platform: "facebook_page" }, { platform: "meta_ads" }])).toBe("instagram");
  });
  it("needs nothing when Page and Instagram are both there", () => {
    expect(metaMissing([{ platform: "facebook_page" }, { platform: "instagram" }])).toBeNull();
  });
  it("only accepts known values from the address", () => {
    expect(parseMissing("page")).toBe("page");
    expect(parseMissing("instagram")).toBe("instagram");
    expect(parseMissing("<script>")).toBeNull();
    expect(parseMissing(undefined)).toBeNull();
  });
});
