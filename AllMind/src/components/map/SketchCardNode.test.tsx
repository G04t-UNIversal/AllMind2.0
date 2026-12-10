import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { NodeProps } from "@xyflow/react";
import type { SketchCard } from "@/lib/editor-types";
import { matrixTeachingSketch, vectorTeachingSketch } from "@/test/teaching-sketch-fixtures";
import { SketchCardNode, type SketchCardData } from "./SketchCardNode";

vi.mock("@xyflow/react", () => ({
  Handle: () => null,
  NodeResizer: () => null,
  Position: { Left: "left", Right: "right" },
}));

function sketchElement(data: SketchCardData) {
  return (
    <SketchCardNode
      {...({
        data,
        selected: true,
      } as unknown as NodeProps)}
    />
  );
}

function makeData(
  sketch: SketchCard = {
    id: "sketch-1",
    x: 20,
    y: 30,
    width: 320,
    height: 260,
    strokes: [],
  },
): SketchCardData {
  return {
    sketch,
    busy: false,
    onPatch: vi.fn(),
    onAddStroke: vi.fn(),
    onUndoStroke: vi.fn(),
  };
}

function pointer(surface: Element, type: string, clientX: number, clientY: number) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  for (const [key, value] of Object.entries({
    pointerId: 4,
    pointerType: "mouse",
    button: 0,
    clientX,
    clientY,
  }))
    Object.defineProperty(event, key, { value });
  fireEvent(surface, event);
}

describe("map sketchpad", () => {
  it("records local freehand strokes and offers a small ink palette", () => {
    const data = makeData();
    render(sketchElement(data));
    const surface = screen.getByRole("img", { name: "Draw on this local sketchpad" });
    vi.spyOn(surface, "getBoundingClientRect").mockReturnValue({
      x: 10,
      y: 20,
      left: 10,
      top: 20,
      right: 330,
      bottom: 200,
      width: 320,
      height: 180,
      toJSON: () => ({}),
    });
    pointer(surface, "pointerdown", 30, 40);
    pointer(surface, "pointermove", 110, 90);
    pointer(surface, "pointerup", 110, 90);
    expect(data.onAddStroke).toHaveBeenCalledWith({
      color: "#b85c45",
      points: [
        { x: 20, y: 20 },
        { x: 100, y: 70 },
      ],
    });
    fireEvent.click(screen.getByRole("button", { name: "Blue ink" }));
    expect(screen.getByRole("button", { name: "Blue ink" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(
      screen.getByText("Your strokes are saved with this map and are not sent to the tutor."),
    ).toBeInTheDocument();
  });

  it("undoes the last saved stroke only", () => {
    const sketch: SketchCard = {
      id: "sketch-2",
      x: 0,
      y: 0,
      width: 320,
      height: 260,
      strokes: [{ color: "#315c70", points: [{ x: 5, y: 6 }] }],
    };
    const data = makeData(sketch);
    render(sketchElement(data));
    fireEvent.click(screen.getByRole("button", { name: "Undo last sketch stroke" }));
    expect(data.onUndoStroke).toHaveBeenCalledOnce();
  });
});

function teachingData(diagram = matrixTeachingSketch): SketchCardData {
  return makeData({
    id: "teaching-card",
    x: 100,
    y: 200,
    width: 640,
    height: 530,
    strokes: [
      {
        color: "#315c70",
        points: [
          { x: 5, y: 6 },
          { x: 15, y: 16 },
        ],
      },
    ],
    teaching: { diagram, turnId: "turn", inquiryId: "inquiry", conceptId: "root" },
  });
}

function element(id: string) {
  return document.querySelector(`[data-sketch-element="${id}"]`);
}

describe("teaching sketches on the map", () => {
  it("reveals the matrix example and synchronizes with stable lesson-step IDs in either direction", () => {
    const onLessonStep = vi.fn();
    const data = {
      ...teachingData(),
      onLessonStep,
      lessonStepTitles: { "choose-row-column": "Select the first row and column" },
    };
    const { rerender } = render(sketchElement(data));

    expect(screen.getByText("Step 1 of 4")).toBeInTheDocument();
    expect(element("a22")).toHaveTextContent("4");
    expect(element("b22")).toHaveTextContent("8");
    expect(element("product-11")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Next step" }));
    expect(onLessonStep).toHaveBeenLastCalledWith("choose-row-column");
    expect(screen.getByText("Select the first row and column")).toBeInTheDocument();
    expect(element("row")).toHaveAttribute("data-highlighted", "true");
    expect(element("column")).toHaveAttribute("data-highlighted", "true");

    rerender(sketchElement({ ...data, activeLessonStepId: "calculate-entry" }));
    expect(element("match-1")?.querySelector("line")).toHaveAttribute("marker-end");
    expect(element("match-2")?.querySelector("line")).toHaveAttribute("marker-end");
    expect(element("calculation")).toHaveTextContent("1×5 + 2×7 = 19");
    expect(element("product-11")).toHaveTextContent("19");
    expect(element("product-12")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(onLessonStep).toHaveBeenLastCalledWith(null);
    rerender(sketchElement({ ...data, activeLessonStepId: null }));
    expect(screen.getByText("All steps shown")).toBeInTheDocument();
    expect(element("product-12")).toHaveTextContent("22");
    expect(element("product-21")).toHaveTextContent("43");
    expect(element("product-22")).toHaveTextContent("50");
  });

  it("plays only on request, pauses, steps back and replays without changing local annotations", () => {
    vi.useFakeTimers();
    try {
      const data = { ...teachingData(), onRegenerate: vi.fn() };
      render(sketchElement(data));
      const annotation = document.querySelector("[data-sketch-annotations] path");
      expect(annotation).toHaveAttribute("d", "M5.0,6.0 L15.0,16.0");

      act(() => vi.advanceTimersByTime(3000));
      expect(screen.getByText("Step 1 of 4")).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Play sketch" }));
      act(() => vi.advanceTimersByTime(2600));
      expect(screen.getByText("Step 2 of 4")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Pause sketch" }));
      act(() => vi.advanceTimersByTime(5200));
      expect(screen.getByText("Step 2 of 4")).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Next step" }));
      expect(screen.getByText("Step 3 of 4")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Previous step" }));
      expect(screen.getByText("Step 2 of 4")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Replay sketch" }));
      expect(screen.getByText("Step 1 of 4")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Pause sketch" })).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Regenerate sketch as a new card" }));
      expect(data.onRegenerate).toHaveBeenCalledOnce();
      expect(document.querySelector("[data-sketch-annotations] path")).toBe(annotation);
      expect(data.onAddStroke).not.toHaveBeenCalled();
      expect(data.onUndoStroke).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("draws the vector on labeled axes and locates a linked concept only on explicit activation", () => {
    const onLocateConcept = vi.fn();
    render(sketchElement({ ...teachingData(vectorTeachingSketch), onLocateConcept }));
    expect(element("x-axis-label")).toHaveTextContent("x");
    expect(element("y-axis-label")).toHaveTextContent("y");
    fireEvent.click(screen.getByRole("button", { name: "Next step" }));
    expect(element("two-right")?.querySelector("line")).toHaveAttribute("x2", "540");
    expect(element("two-right")?.querySelector("line")).toHaveAttribute("y2", "522");
    expect(element("one-up")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Next step" }));
    expect(element("one-up")?.querySelector("line")).toHaveAttribute("y2", "372");
    expect(element("projection")?.querySelector("polyline")).toHaveAttribute("points");
    fireEvent.click(screen.getByRole("button", { name: "Next step" }));
    expect(element("tip")?.querySelector("ellipse")).toHaveAttribute("cy", "372");
    const arrow = element("vector-arrow")?.querySelector("line");
    expect(arrow).toHaveAttribute("x1", "240");
    expect(arrow).toHaveAttribute("y1", "522");
    expect(arrow).toHaveAttribute("x2", "540");
    expect(arrow).toHaveAttribute("y2", "372");
    expect(element("vector-label")).toHaveTextContent("(2, 1)");
    expect(onLocateConcept).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole("button", { name: "Find linked concept for (2, 1)" }), {
      key: "Enter",
    });
    expect(onLocateConcept).toHaveBeenCalledWith("root");
  });

  it("records annotations relative to the diagram viewBox after resizing", () => {
    const data = teachingData();
    render(sketchElement(data));
    const diagram = screen.getByRole("img", { name: "Matrix multiplication" });
    pointer(diagram, "pointerdown", 260, 270);
    pointer(diagram, "pointerup", 385, 357.5);
    expect(data.onAddStroke).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Annotate sketch" }));
    const paper = screen.getByRole("img", { name: "Draw annotations on the sketch" });
    vi.spyOn(paper, "getBoundingClientRect").mockReturnValue({
      x: 10,
      y: 20,
      left: 10,
      top: 20,
      right: 510,
      bottom: 520,
      width: 500,
      height: 500,
      toJSON: () => ({}),
    });
    pointer(paper, "pointerdown", 260, 270);
    pointer(paper, "pointerup", 385, 357.5);
    expect(data.onAddStroke).toHaveBeenCalledWith({
      color: "#b85c45",
      points: [
        { x: 160, y: 90 },
        { x: 240, y: 135 },
      ],
    });
    fireEvent.click(screen.getByRole("button", { name: "Undo last sketch stroke" }));
    expect(data.onUndoStroke).toHaveBeenCalledOnce();
  });
});
