import { describe, expect, it } from "vitest";
import {
  layoutTeachingLabel,
  sketchReferencesResolve,
  teachingSketchSchema,
  TEACHING_SKETCH_LIMITS,
  type TeachingSketch,
} from "./teaching-sketch";

const sketch = {
  id: "vector",
  schemaVersion: 1,
  title: "Right and up",
  linkedConceptIds: ["vectors"],
  viewBox: { width: 1000, height: 700 },
  elements: [
    { id: "axis", type: "line", tone: "ink", x1: 100, y1: 500, x2: 950, y2: 500, strokeWidth: 4 },
    {
      id: "arrow",
      type: "arrow",
      tone: "terracotta",
      x1: 100,
      y1: 500,
      x2: 500,
      y2: 300,
      strokeWidth: 8,
      linkedConceptId: "components",
    },
  ],
  steps: [
    { id: "s-axis", lessonStepId: "l-axis", elementIdsToReveal: ["axis"] },
    {
      id: "s-arrow",
      lessonStepId: "l-arrow",
      elementIdsToReveal: ["arrow"],
      highlightElementIds: ["axis"],
    },
  ],
} satisfies TeachingSketch;

describe("teaching sketch validation", () => {
  it("accepts layered primitives and stable references to lesson steps and real concepts", () => {
    const parsed = teachingSketchSchema.parse(sketch);
    expect(
      sketchReferencesResolve(
        parsed,
        ["l-intro", "l-axis", "l-more", "l-arrow"],
        ["vectors", "components"],
      ),
    ).toBe(true);
  });

  it.each([
    ["a script primitive", { type: "script", text: "alert(1)" }],
    ["raw SVG/HTML", { type: "svg", markup: "<svg></svg>" }],
    ["an event attribute", { onClick: "alert(1)" }],
    ["an external resource", { href: "https://example.invalid/picture.png" }],
    ["an unsafe ID", { id: "bad:id" }],
    ["an arbitrary color", { tone: "#000000" }],
    ["a nonfinite coordinate", { x2: Infinity }],
    ["a negative coordinate", { y2: -1 }],
    ["a coordinate outside the viewBox", { x2: 1001 }],
    ["an oversized stroke", { strokeWidth: 17 }],
  ])("rejects %s", (_name, changes) => {
    expect(
      teachingSketchSchema.safeParse({
        ...sketch,
        elements: [{ ...sketch.elements[0], ...changes }, sketch.elements[1]],
      }).success,
    ).toBe(false);
  });

  it("rejects dimensions that overflow even when the shape origin is in bounds", () => {
    const style = { id: "axis", tone: "sage", strokeWidth: 4, filled: true };
    for (const element of [
      { ...style, type: "rectangle", x: 900, y: 60, width: 110, height: 40 },
      { ...style, type: "ellipse", cx: 80, cy: 660, rx: 20, ry: 50 },
    ]) {
      expect(
        teachingSketchSchema.safeParse({ ...sketch, elements: [element, sketch.elements[1]] })
          .success,
      ).toBe(false);
    }
  });

  it("rejects invalid versions, duplicate IDs and excessive element counts", () => {
    expect(teachingSketchSchema.safeParse({ ...sketch, schemaVersion: 2 }).success).toBe(false);
    expect(
      teachingSketchSchema.safeParse({
        ...sketch,
        elements: [sketch.elements[0], { ...sketch.elements[1], id: "axis" }],
      }).success,
    ).toBe(false);
    expect(
      teachingSketchSchema.safeParse({
        ...sketch,
        elements: Array.from({ length: TEACHING_SKETCH_LIMITS.elements + 1 }, (_, index) => ({
          ...sketch.elements[0],
          id: `axis-${index}`,
        })),
      }).success,
    ).toBe(false);
  });

  it.each([
    { elementIdsToReveal: ["missing"] },
    { elementIdsToReveal: ["axis", "axis"] },
    { highlightElementIds: ["arrow"] },
  ])("rejects a broken or premature element reference (%j)", (changes) => {
    expect(
      teachingSketchSchema.safeParse({
        ...sketch,
        steps: [{ ...sketch.steps[0], ...changes }, sketch.steps[1]],
      }).success,
    ).toBe(false);
  });

  it("rejects an unresolved lesson step or concept link", () => {
    const parsed = teachingSketchSchema.parse(sketch);
    expect(sketchReferencesResolve(parsed, ["l-axis"], ["vectors", "components"])).toBe(false);
    expect(
      sketchReferencesResolve(parsed, ["l-axis", "l-axis", "l-arrow"], ["vectors", "components"]),
    ).toBe(false);
    expect(sketchReferencesResolve(parsed, ["l-axis", "l-arrow"], ["vectors"])).toBe(false);
    expect(sketchReferencesResolve(parsed, ["l-axis", "l-arrow"], ["components"])).toBe(false);
  });

  it("wraps a label at its intended size and rejects an allocated box that is too short", () => {
    const label = {
      id: "axis",
      type: "text",
      tone: "ink",
      x: 40,
      y: 30,
      width: 120,
      height: 80,
      text: "two units right",
      fontSize: 32,
    } as const;
    expect(layoutTeachingLabel(label)).toEqual(["two", "units", "right"]);
    const tooShort = { ...sketch, elements: [label, sketch.elements[1]] };
    expect(teachingSketchSchema.safeParse(tooShort).success).toBe(false);
    const enoughSpace = { ...sketch, elements: [{ ...label, height: 112 }, sketch.elements[1]] };
    expect(teachingSketchSchema.safeParse(enoughSpace).success).toBe(true);
  });
});
