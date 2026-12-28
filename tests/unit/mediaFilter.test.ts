import { describe, expect, it } from "vitest";
import { SHAPES, fmtDuration, hasShape, libraryHref, mediaKind, mediaShape, ratioLabel } from "@/lib/studio/mediaFilter";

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

  it("sorts files by the shape of the frame", () => {
    const shapes = (width: number | null, height: number | null) => SHAPES.filter((s) => hasShape({ width, height }, s));
    expect(shapes(1080, 1920)).toEqual(["9x16", "vertical"]);
    expect(shapes(608, 1080)).toEqual(["9x16", "vertical"]);
    expect(shapes(1080, 1350)).toEqual(["vertical"]);
    expect(shapes(1080, 1080)).toEqual(["square"]);
    expect(shapes(1920, 1080)).toEqual(["horizontal"]);
    expect(shapes(null, null)).toEqual([]);
    expect(mediaShape("9x16")).toBe("9x16");
    expect(mediaShape("round")).toBeNull();
    expect(libraryHref("video", "", "9x16")).toBe("/app/studio?kind=video&shape=9x16");
  });

  it("names common proportions only", () => {
    expect(ratioLabel({ width: 1080, height: 1920 })).toBe("9:16");
    expect(ratioLabel({ width: 1080, height: 1350 })).toBe("4:5");
    expect(ratioLabel({ width: 4032, height: 3024 })).toBe("4:3");
    expect(ratioLabel({ width: 3000, height: 1000 })).toBeNull();
    expect(ratioLabel({ width: null, height: 100 })).toBeNull();
  });

  it("shows video length as minutes and seconds", () => {
    expect(fmtDuration(32.4)).toBe("0:32");
    expect(fmtDuration(59.7)).toBe("1:00");
    expect(fmtDuration(725)).toBe("12:05");
    expect(fmtDuration(3725)).toBe("1:02:05");
  });
});
