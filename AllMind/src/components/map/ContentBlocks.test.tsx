import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ContentBlocks } from "./ContentBlocks";
vi.mock("./VisualView", () => ({
  VisualView: ({ v }: { v: { title: string } }) => <div>{v.title}</div>,
}));
describe("inquiry content blocks", () => {
  it("renders explanations and worked examples as plain text", () => {
    const { container } = render(
      <ContentBlocks
        blocks={[
          { type: "text", text: "<script>unsafe()</script>" },
          { type: "example", text: "Try two equal forces." },
        ]}
      />,
    );
    expect(screen.getByText("Try two equal forces.")).toBeInTheDocument();
    expect(screen.getByText("<script>unsafe()</script>")).toBeInTheDocument();
    expect(container.querySelector("script")).toBeNull();
  });
  it("renders structured diagrams and ignores missing edge references", () => {
    const { container } = render(
      <ContentBlocks
        blocks={[
          {
            type: "diagram",
            title: "Cause and effect",
            nodes: [
              { id: "a", label: "Force" },
              { id: "b", label: "Acceleration" },
            ],
            edges: [
              { from: "a", to: "b", label: "causes" },
              { from: "missing", to: "b", label: null },
            ],
          },
        ]}
      />,
    );
    expect(screen.getByRole("group", { name: "Cause and effect" })).toBeInTheDocument();
    expect(screen.getAllByText("Force")).toHaveLength(2);
    expect(container.querySelectorAll("svg > g > path")).toHaveLength(1);
  });
  it("locates map concepts when tapped from a diagram", () => {
    const locate = vi.fn();
    render(
      <ContentBlocks
        onLocateConcept={locate}
        conceptExists={(label) => label === "Vectors"}
        blocks={[
          {
            type: "diagram",
            title: "Vector operations",
            nodes: [
              { id: "v", label: "Vector", conceptLabel: "Vectors" },
              { id: "s", label: "Scale", conceptLabel: null },
            ],
            edges: [{ from: "v", to: "s", label: "multiply" }],
          },
        ]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Find Vectors on map" }));
    expect(locate).toHaveBeenCalledExactlyOnceWith("Vectors");
  });

  it("keeps legacy explanations and visuals readable", () => {
    render(
      <ContentBlocks
        fallback="Saved explanation"
        visual={{
          kind: "formula",
          title: "Saved formula",
          tex: "x",
          query: null,
          points: null,
          xLabel: null,
          yLabel: null,
        }}
      />,
    );
    expect(screen.getByText("Saved explanation")).toBeInTheDocument();
    expect(screen.getByText("Saved formula")).toBeInTheDocument();
  });
  it("shows the bigger picture and links known concepts to the map", () => {
    const locate = vi.fn();
    render(
      <ContentBlocks
        onLocateConcept={locate}
        conceptExists={(label) => label !== "Organic compounds"}
        blocks={[
          {
            type: "context",
            title: "Where amides belong",
            text: "Amides are a family of carboxylic acid derivatives.",
            path: ["Organic compounds", "Carbonyl compounds", "Amides"],
          },
          {
            type: "step",
            title: "Start with the family",
            text: "Carbonyl compounds contain a carbon–oxygen double bond.",
            conceptLabel: "Carbonyl compounds",
          },
        ]}
      />,
    );
    const path = screen.getByRole("navigation", { name: "Where this topic fits" });
    expect(screen.getByRole("heading", { name: "Where amides belong" })).toBeInTheDocument();
    expect(within(path).getByText("Organic compounds")).toBeInTheDocument();
    expect(
      within(path).queryByRole("button", { name: "Find Organic compounds on map" }),
    ).not.toBeInTheDocument();
    fireEvent.click(within(path).getByRole("button", { name: "Find Amides on map" }));
    expect(locate).toHaveBeenCalledExactlyOnceWith("Amides");
    expect(screen.getAllByRole("button", { name: "Find Carbonyl compounds on map" })).toHaveLength(
      2,
    );
  });
  it("numbers teaching steps across examples and visuals without hiding later steps", () => {
    render(
      <ContentBlocks
        blocks={[
          {
            type: "context",
            title: "The family",
            text: "Begin with the broader category.",
            path: ["Compounds", "Amides"],
          },
          { type: "step", title: "Find the family", text: "First idea.", conceptLabel: null },
          { type: "example", text: "A concrete example." },
          {
            type: "step",
            title: "Name the shared feature",
            text: "Second idea.",
            conceptLabel: null,
          },
          { type: "text", text: "A useful bridge." },
          { type: "step", title: "Connect the atoms", text: "Third idea.", conceptLabel: null },
          { type: "step", title: "Follow the electrons", text: "Fourth idea.", conceptLabel: null },
          { type: "example", text: "Another illustration." },
          { type: "step", title: "Explain the effect", text: "Fifth idea.", conceptLabel: null },
          { type: "step", title: "Put it together", text: "Sixth idea.", conceptLabel: null },
        ]}
      />,
    );
    expect(screen.getByRole("heading", { name: "Step 1: Find the family" })).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Step 2: Name the shared feature" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Step 6: Put it together" })).toBeInTheDocument();
    expect(screen.getByText("Sixth idea.")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("matches sketch playback to lesson IDs despite inserted blocks or repeated titles", () => {
    const show = vi.fn();
    render(
      <ContentBlocks
        activeLessonStepId="move-up"
        sketchLessonStepIds={new Set(["move-right", "move-up"])}
        onShowSketchStep={show}
        blocks={[
          {
            type: "step",
            id: "move-right",
            title: "Move",
            text: "Two units right.",
            conceptLabel: null,
          },
          { type: "example", text: "The first coordinate is horizontal." },
          { type: "step", title: "Older step", text: "No sketch ID.", conceptLabel: null },
          { type: "step", id: "move-up", title: "Move", text: "One unit up.", conceptLabel: null },
        ]}
      />,
    );
    const right = screen.getByText("Two units right.").closest("section")!;
    const up = screen.getByText("One unit up.").closest("section")!;
    expect(right).not.toHaveAttribute("aria-current");
    expect(up).toHaveAttribute("aria-current", "step");
    expect(screen.getAllByRole("button", { name: "Show Move in sketch" })).toHaveLength(2);
    fireEvent.click(within(right).getByRole("button", { name: "Show Move in sketch" }));
    expect(show).toHaveBeenCalledExactlyOnceWith("move-right");
  });
  it("keeps context and step content safe plain text and readable without map controls", () => {
    const { container } = render(
      <ContentBlocks
        blocks={[
          {
            type: "context",
            title: "<img src=x>",
            text: "First paragraph.\n\nSecond paragraph.",
            path: ["Broad idea", "Specific idea"],
          },
          {
            type: "step",
            title: "Define the term",
            text: "<script>unsafe()</script>",
            conceptLabel: "Specific idea",
          },
        ]}
      />,
    );
    expect(screen.getByText("First paragraph.").tagName).toBe("P");
    expect(screen.getByText("Second paragraph.").tagName).toBe("P");
    expect(screen.getByText("<script>unsafe()</script>")).toBeInTheDocument();
    expect(container.querySelector("script, img")).toBeNull();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
