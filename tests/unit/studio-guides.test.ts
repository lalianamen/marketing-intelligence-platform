import { describe, expect, it } from "vitest";
import { metaMissing, parseMissing } from "@/lib/studio/guides";
import { historyWindow } from "@/lib/studio/history";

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

describe("history window for ad numbers", () => {
  it("is 90 full days up to yesterday in the company's time zone", () => {
    expect(historyWindow(new Date("2026-12-15T03:00:00Z"), "America/Los_Angeles")).toEqual({ from: "2026-09-15", to: "2026-12-13" });
    expect(historyWindow(new Date("2026-12-15T12:00:00Z"), "UTC")).toEqual({ from: "2026-09-16", to: "2026-12-14" });
  });
});
