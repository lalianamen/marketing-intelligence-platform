import { describe, expect, it } from "vitest";
import { fmtDuration, libraryHref, mediaKind } from "@/lib/studio/mediaFilter";

describe("media library filter", () => {
  it("accepts only the two known kinds", () => {
    expect(mediaKind("video")).toBe("video");
    expect(mediaKind("image")).toBe("image");
    expect(mediaKind("audio")).toBeNull();
    expect(mediaKind(undefined)).toBeNull();
  });

  it("keeps the place from the map when the filter changes", () => {
    expect(libraryHref(null)).toBe("/app/studio");
    expect(libraryHref("video")).toBe("/app/studio?kind=video");
    expect(libraryHref("image", "Glendale, CA")).toBe("/app/studio?kind=image&where=Glendale%2C+CA");
    expect(libraryHref(null, "Glendale, CA")).toBe("/app/studio?where=Glendale%2C+CA");
  });

  it("shows video length as minutes and seconds", () => {
    expect(fmtDuration(32.4)).toBe("0:32");
    expect(fmtDuration(59.7)).toBe("1:00");
    expect(fmtDuration(725)).toBe("12:05");
    expect(fmtDuration(3725)).toBe("1:02:05");
  });
});
