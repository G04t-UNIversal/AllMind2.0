import { describe, expect, it } from "vitest";
import { structuralBranchWidths, taperedBranchPath } from "./branch-geometry";

describe("structural branch geometry", () => {
  it("keeps root branches stronger while retaining readable deeper branches", () => {
    const widths = [1, 2, 3, 5, 20].map(structuralBranchWidths);
    for (const [index, width] of widths.entries()) {
      expect(width.source).toBeGreaterThan(width.target);
      expect(width.target).toBeGreaterThanOrEqual(0.9);
      if (index) expect(width.source).toBeLessThanOrEqual(widths[index - 1]!.source);
    }
    expect(widths[0]!.source).toBeLessThan(4);
    expect(structuralBranchWidths(Number.NaN)).toEqual(widths[0]);
  });

  it("offsets both curve controls so a branch tapers smoothly instead of pinching", () => {
    const path = taperedBranchPath({ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 200, y: 0 });
    const coordinates = path!.match(/-?\d+(?:\.\d+)?/g)!.map(Number);
    const startHalfWidth = coordinates[1]!;
    const middleHalfWidth = coordinates[3]!;
    const endHalfWidth = coordinates[5]!;
    expect(startHalfWidth).toBeGreaterThan(middleHalfWidth);
    expect(middleHalfWidth).toBeGreaterThan(endHalfWidth);
    expect(endHalfWidth).toBeGreaterThan(0);
    expect(coordinates[9]).toBe(-middleHalfWidth);
  });

  it("handles short and reversed curves without oversized ends or invalid SVG", () => {
    const source = { x: 0.05, y: 0 };
    const target = { x: 0, y: 0 };
    const path = taperedBranchPath(source, { x: 0.025, y: -0.01 }, target);
    const coordinates = path!.match(/-?\d+(?:\.\d+)?/g)!.map(Number);
    expect(coordinates.every(Number.isFinite)).toBe(true);
    expect(Math.max(...coordinates.map(Math.abs))).toBeLessThan(0.06);
    expect(taperedBranchPath(source, source, source)).toBeNull();
    expect(taperedBranchPath(source, target, { x: Infinity, y: 0 })).toBeNull();
  });
});
