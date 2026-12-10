import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { NodeProps } from "@xyflow/react";
import { ImageCaption } from "./ImageCaption";
import { ConceptNode } from "./nodes";
import { MapCtx, type MapActions } from "./map-context";

vi.mock("./MediaImage", () => ({ MediaImage: () => <div>Attached local image</div> }));
vi.mock("@xyflow/react", () => ({
  Position: { Left: "left", Right: "right", Top: "top", Bottom: "bottom" },
  Handle: () => null,
  NodeToolbar: () => null,
  BaseEdge: () => null,
  useInternalNode: () => null,
}));
afterEach(cleanup);

describe("shared image captions", () => {
  it("looks like ordinary text until double-clicked and commits a blur once", () => {
    const commit = vi.fn();
    render(<ImageCaption caption="A picture" onCommit={commit} />);
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.doubleClick(screen.getByText("A picture"));
    const input = screen.getByLabelText("Image caption");
    expect(input).toHaveFocus();
    fireEvent.change(input, { target: { value: "An edited caption" } });
    fireEvent.blur(input);
    expect(commit).toHaveBeenCalledExactlyOnceWith("An edited caption");
  });

  it("keeps disabled captions out of editing", () => {
    render(<ImageCaption caption="Busy picture" disabled onCommit={vi.fn()} />);
    fireEvent.doubleClick(screen.getByText("Busy picture"));
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("renames an attached image without renaming its concept, and cancels Escape followed by blur", () => {
    const renameImage = vi.fn(),
      setEditing = vi.fn();
    const actions = {
      busy: false,
      editingId: null,
      renameImage,
      setEditing,
    } as unknown as MapActions;
    const props = {
      id: "root",
      selected: false,
      data: {
        node: {
          id: "root",
          label: "My subject",
          kind: "root",
          status: "active",
          x: 0,
          y: 0,
          parentId: null,
          questions: [],
        },
        childCount: 0,
        depth: 0,
        asking: false,
        images: [
          {
            id: "picture-one",
            assetId: "asset-one",
            caption: "Attached diagram",
            conceptId: "root",
            x: 0,
            y: 0,
            width: 300,
            height: 220,
            createdAt: 0,
          },
        ],
      },
    } as unknown as NodeProps;
    render(
      <MapCtx.Provider value={actions}>
        <ConceptNode {...props} />
      </MapCtx.Provider>,
    );
    fireEvent.doubleClick(screen.getByText("Attached diagram"));
    const canceled = screen.getByLabelText("Image caption");
    fireEvent.change(canceled, { target: { value: "Do not save this" } });
    fireEvent.keyDown(canceled, { key: "Escape" });
    fireEvent.blur(canceled);
    expect(renameImage).not.toHaveBeenCalled();
    expect(setEditing).not.toHaveBeenCalled();
    expect(screen.getByText("Attached diagram")).toBeVisible();
    fireEvent.doubleClick(screen.getByText("Attached diagram"));
    const committed = screen.getByLabelText("Image caption");
    fireEvent.change(committed, { target: { value: "Renamed attached diagram" } });
    fireEvent.keyDown(committed, { key: "Enter" });
    fireEvent.blur(committed);
    expect(renameImage).toHaveBeenCalledExactlyOnceWith("picture-one", "Renamed attached diagram");
    expect(setEditing).not.toHaveBeenCalled();
  });
});
