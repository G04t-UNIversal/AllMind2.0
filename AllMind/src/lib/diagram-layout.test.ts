import { describe, expect, it } from "vitest";
import { layoutDiagram } from "./diagram-layout";

describe("layered diagram layout", () => {
  it("places linked concepts in directed layers instead of model array order", () => {
    const result = layoutDiagram(
      [{ id: "last" }, { id: "first" }, { id: "middle" }, { id: "loose" }],
      [
        { from: "first", to: "middle" },
        { from: "middle", to: "last" },
      ],
    );
    expect(result.positions.get("first")?.rank).toBe(0);
    expect(result.positions.get("middle")?.rank).toBe(1);
    expect(result.positions.get("last")?.rank).toBe(2);
    expect(result.positions.get("loose")?.rank).toBe(0);
    expect(result.positions.get("first")?.x).toBeLessThan(result.positions.get("middle")!.x);
    expect(result.positions.get("middle")?.x).toBeLessThan(result.positions.get("last")!.x);
  });

  it("collapses cycles into one column and gives return edges routing space", () => {
    const result = layoutDiagram(
      [{ id: "a" }, { id: "b" }, { id: "c" }],
      [
        { from: "a", to: "b" },
        { from: "b", to: "a" },
        { from: "b", to: "c" },
      ],
    );
    expect(result.positions.get("a")?.rank).toBe(result.positions.get("b")?.rank);
    expect(result.positions.get("c")?.rank).toBeGreaterThan(result.positions.get("b")!.rank);
    expect(result.backEdgeCount).toBe(2);
    expect(result.width).toBeGreaterThan(500);
  });

  it("ignores missing endpoints, self-loops, and duplicate ids safely", () => {
    const result = layoutDiagram(
      [{ id: "a" }, { id: "a" }, { id: "b" }],
      [
        { from: "a", to: "b" },
        { from: "missing", to: "b" },
        { from: "a", to: "a" },
      ],
    );
    expect(result.positions.size).toBe(2);
    expect(result.backEdgeCount).toBe(0);
    expect(result.positions.get("a")?.rank).toBe(0);
    expect(result.positions.get("b")?.rank).toBe(1);
  });
});
