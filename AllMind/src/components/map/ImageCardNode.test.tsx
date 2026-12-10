import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { NodeProps } from "@xyflow/react";
import type { ImageCard } from "@/lib/editor-types";
import { ImageCardNode, type ImageCardData } from "./ImageCardNode";

vi.mock("./MediaImage", () => ({ MediaImage: () => <div>Local image</div> }));
vi.mock("@xyflow/react", () => ({
  Position: { Left: "left", Right: "right" },
  Handle: ({ id }: { id: string }) => <span data-testid={`handle-${id}`} />,
  NodeResizer: ({
    onResizeEnd,
  }: {
    onResizeEnd: (
      event: null,
      size: { width: number; height: number; x: number; y: number },
    ) => void;
  }) => (
    <button onClick={() => onResizeEnd(null, { width: 420, height: 260, x: 15, y: 25 })}>
      Resize image
    </button>
  ),
}));

const image: ImageCard = {
  id: "image-one",
  assetId: "asset-one",
  caption: "My diagram",
  x: 0,
  y: 0,
  width: 300,
  height: 220,
  conceptId: null,
  createdAt: 1,
};
function node(data: ImageCardData) {
  return (
    <ImageCardNode
      {...({
        id: "image:image-one",
        data,
        selected: true,
        width: 300,
        height: 220,
      } as unknown as NodeProps)}
    />
  );
}
function callbacks() {
  return {
    image,
    onPatch: vi.fn(),
    onAsk: vi.fn(),
    onAttach: vi.fn(),
    onDetach: vi.fn(),
    onRemove: vi.fn(),
    onEditingDone: vi.fn(),
    editing: true,
  };
}
afterEach(cleanup);

describe("editable image cards", () => {
  it("cancels a caption with Escape even when blur follows", () => {
    const data = callbacks();
    render(node(data));
    const input = screen.getByLabelText("Image caption");
    fireEvent.change(input, { target: { value: "Uncommitted caption" } });
    fireEvent.keyDown(input, { key: "Escape" });
    fireEvent.blur(input);
    expect(data.onPatch).not.toHaveBeenCalled();
    expect(data.onEditingDone).toHaveBeenCalledTimes(1);
  });

  it("commits one caption edit and persists resize dimensions and position", () => {
    const data = callbacks();
    render(node(data));
    const input = screen.getByLabelText("Image caption");
    fireEvent.change(input, { target: { value: "New caption" } });
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.blur(input);
    expect(data.onPatch).toHaveBeenCalledTimes(1);
    expect(data.onPatch).toHaveBeenCalledWith({ caption: "New caption" });
    fireEvent.click(screen.getByRole("button", { name: "Resize image" }));
    expect(data.onPatch).toHaveBeenLastCalledWith({ width: 420, height: 260, x: 15, y: 25 });
    expect(screen.getByTestId("handle-in")).toBeInTheDocument();
    expect(screen.getByTestId("handle-out")).toBeInTheDocument();
  });
});
