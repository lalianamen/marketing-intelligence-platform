import { describe, expect, it } from "vitest";
import { arrangeBlocks, type Block, sanitizeBlocks, widthForCols } from "@/lib/boards";

const blk = (id: string, width: Block["width"] = "half"): Block => ({ id, type: "note", title: id, series: [], chart: "number", grain: "day", compare: false, width, text: "" });

describe("dashboard arrange (drag and drop)", () => {
  it("puts blocks in the dragged order with the new widths", () => {
    const out = arrangeBlocks([blk("aaaa"), blk("bbbb"), blk("cccc")], [
      { id: "cccc", width: "two_thirds" },
      { id: "aaaa", width: "third" },
      { id: "bbbb", width: "full" },
    ]);
    expect(out.map((b) => `${b.id}:${b.width}`)).toEqual(["cccc:two_thirds", "aaaa:third", "bbbb:full"]);
  });

  it("keeps blocks the layout does not name, ignores unknown ids, duplicates and bad widths", () => {
    const out = arrangeBlocks([blk("aaaa"), blk("bbbb", "quarter"), blk("cccc")], [
      { id: "bbbb", width: "huge" },
      { id: "zzzz", width: "full" },
      { id: "bbbb", width: "full" },
    ]);
    expect(out.map((b) => `${b.id}:${b.width}`)).toEqual(["bbbb:quarter", "aaaa:half", "cccc:half"]);
  });

  it("snaps a dragged edge to the nearest allowed width", () => {
    expect(widthForCols(2.6)).toBe("quarter");
    expect(widthForCols(4.2)).toBe("third");
    expect(widthForCols(6.4)).toBe("half");
    expect(widthForCols(7.8)).toBe("two_thirds");
    expect(widthForCols(9.3)).toBe("three_quarters");
    expect(widthForCols(11.2)).toBe("full");
  });

  it("stores the new widths", () => {
    expect(sanitizeBlocks([blk("aaaa", "two_thirds"), blk("bbbb", "three_quarters")]).map((b) => b.width)).toEqual(["two_thirds", "three_quarters"]);
  });
});
