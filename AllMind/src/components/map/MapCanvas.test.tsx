import type { ReactNode, MouseEvent } from "react";
import type { Node, NodeChange } from "@xyflow/react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import type { ContentBlock, TutorOutput } from "@/lib/tutor-types";
import type { TeachingSketch } from "@/lib/teaching-sketch";
import { useSessions, type MNode, type Session } from "@/lib/session-store";
import { createInquiry, initializeQuestionMap } from "@/lib/inquiries";
import { MapCanvas } from "./MapCanvas";
import { useMap } from "./map-context";

interface FlowProps {
  nodes: Node[];
  children: ReactNode;
  onNodeClick: (event: MouseEvent, node: Node) => void;
  onNodesChange: (changes: NodeChange[]) => void;
  onNodeDragStart: () => void;
  onNodeDragStop: (event: unknown, node: Node, nodes: Node[]) => void;
  panOnScroll: boolean;
  zoomOnScroll: boolean;
  zoomOnPinch: boolean;
  selectionOnDrag: boolean;
  selectionMode: string;
  panOnDrag: number[];
  zoomOnDoubleClick: boolean;
}

const mock = vi.hoisted(() => ({
  call: vi.fn(),
  refresh: vi.fn(),
  prepare: vi.fn(),
  importMedia: vi.fn(),
  ready: true,
  flowProps: null as FlowProps | null,
  editingId: null as string | null,
  flow: {
    fitView: vi.fn(),
    setCenter: vi.fn(),
    getZoom: () => 1,
    getNodes: (): Node[] => mock.flowProps?.nodes ?? [],
    screenToFlowPosition: (point: unknown) => point,
  },
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: () => mock.call }));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
}));
vi.mock("@/lib/tutor.functions", () => ({ tutorTurn: {} }));
vi.mock("@/lib/media", () => ({
  MEDIA_LIMITS: { imageCount: 3 },
  importMedia: (...args: unknown[]) => mock.importMedia(...args),
  prepareTutorImages: (...args: unknown[]) => mock.prepare(...args),
}));
vi.mock("@/components/ChatGptConnection", () => ({
  useChatGptConnection: () => ({ ready: mock.ready, refresh: mock.refresh }),
  ChatGptConnection: () => null,
}));
vi.mock("./nodes", () => ({ ConceptNode: () => null, OrganicEdge: () => null }));
vi.mock("./canvas-boxes", () => ({ CARD_MIME: "text/card" }));
vi.mock("./CardShelf", () => ({ CardShelf: () => null }));
vi.mock("./ImageCardNode", () => ({ ImageCardNode: () => null }));
vi.mock("./MapNoteNode", () => ({ MapNoteNode: () => null }));
vi.mock("./MediaImage", () => ({
  MediaImage: ({ assetId }: { assetId: string }) => (
    <span data-testid={"image-" + assetId}>Local image</span>
  ),
}));
vi.mock("./ContentBlocks", () => ({
  ContentBlocks: ({
    blocks,
    fallback,
    onLocateConcept,
    conceptExists,
  }: {
    blocks?: ContentBlock[];
    fallback?: string;
    onLocateConcept?: (label: string) => void;
    conceptExists?: (label: string) => boolean;
  }) => (
    <div>
      {blocks?.flatMap((block) => ("text" in block ? [block.text] : [])).join(" ") || fallback}
      {blocks
        ?.flatMap((block) => (block.type === "context" ? block.path : []))
        .map((label) =>
          onLocateConcept && (!conceptExists || conceptExists(label)) ? (
            <button key={label} onClick={() => onLocateConcept(label)}>
              Find {label} on map
            </button>
          ) : (
            <span key={label}>{label}</span>
          ),
        )}
    </div>
  ),
}));
vi.mock("zustand/middleware", async (original) => {
  const actual = await original<typeof import("zustand/middleware")>();
  return { ...actual, persist: (config: unknown) => config };
});
vi.mock("@xyflow/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@xyflow/react")>();
  return {
    ReactFlowProvider: ({ children }: { children: ReactNode }) => children,
    ReactFlow: Flow,
    Background: () => null,
    BackgroundVariant: { Dots: "dots" },
    MarkerType: { ArrowClosed: "arrowclosed" },
    SelectionMode: { Partial: "partial" },
    applyNodeChanges: actual.applyNodeChanges,
    useReactFlow: () => mock.flow,
  };
});

function Flow(props: FlowProps) {
  const { nodes, children, onNodeClick } = props;
  mock.flowProps = props;
  mock.editingId = useMap().editingId;
  return (
    <div data-testid="flow">
      {children}
      {nodes.map((node) => (
        <div
          key={node.id}
          role="button"
          tabIndex={0}
          className="react-flow__node"
          aria-label={"Select " + node.id}
          aria-pressed={node.selected}
          onClick={(event) => onNodeClick(event, node)}
        >
          {node.id}: {(node.data["node"] as MNode | undefined)?.label ?? node.type}
        </div>
      ))}
    </div>
  );
}

function flow(): FlowProps {
  if (!mock.flowProps) throw new Error("The canvas has not mounted.");
  return mock.flowProps;
}

async function boxSelect(ids: string[]) {
  await act(async () => {
    flow().onNodesChange(
      flow().nodes.map((node) => ({
        type: "select",
        id: node.id,
        selected: ids.includes(node.id),
      })),
    );
  });
}

function seedMixedCanvas() {
  const inquiryId = seedInquiry("Keep my current draft");
  useSessions.getState().update(sessionId, (session) => ({
    ...session,
    cards: [
      {
        id: "c1",
        kind: "ask",
        nodeId: "n1",
        q: "Why?",
        a: "Saved explanation",
        createdAt: 1,
        placed: { x: 300, y: 200 },
      },
    ],
    images: [
      {
        id: "p1",
        assetId: "local-asset",
        caption: "My picture",
        x: 500,
        y: 200,
        width: 280,
        height: 180,
        conceptId: null,
        createdAt: 1,
      },
    ],
    links: [
      {
        id: "l1",
        source: { kind: "note", id: "c1" },
        target: { kind: "image", id: "p1" },
        label: "illustrates",
      },
    ],
    inquiries:
      session.inquiries?.map((inquiry) => ({
        ...inquiry,
        turns: [
          {
            id: "turn-1",
            question: "An earlier question",
            answer: "An earlier answer",
            blocks: [{ type: "text", text: "An earlier answer" }],
            check: null,
            imageIds: [],
            createdAt: 1,
          },
        ],
      })) ?? [],
  }));
  return inquiryId;
}

const output = (partial: Partial<TutorOutput> = {}): TutorOutput => ({
  restatedGoal: null,
  criteria: null,
  verdict: null,
  feedback: null,
  explanation: "A vector has magnitude and direction.",
  visual: null,
  action: "ask",
  targetNodeId: "n1",
  newNodes: null,
  edgeLabels: null,
  linkToId: null,
  question: null,
  criteriaMet: null,
  summary: null,
  nextInquiry: null,
  blocks: [{ type: "text", text: "A vector has magnitude and direction." }],
  check: null,
  ...partial,
});
const vectorSketch: TeachingSketch = {
  id: "vector",
  title: "Two right, one up",
  schemaVersion: 1,
  linkedConceptIds: ["n1"],
  viewBox: { width: 1000, height: 700 },
  elements: [
    {
      id: "right",
      type: "arrow",
      tone: "blue",
      x1: 100,
      y1: 500,
      x2: 500,
      y2: 500,
      strokeWidth: 5,
    },
    {
      id: "up",
      type: "arrow",
      tone: "terracotta",
      x1: 500,
      y1: 500,
      x2: 500,
      y2: 300,
      strokeWidth: 5,
    },
  ],
  steps: [
    { id: "right-first", lessonStepId: "right-lesson", elementIdsToReveal: ["right"] },
    { id: "up-second", lessonStepId: "up-lesson", elementIdsToReveal: ["up"] },
  ],
};
const vectorReply = () =>
  output({
    sketch: vectorSketch,
    blocks: [
      {
        type: "step",
        id: "right-lesson",
        title: "Move right",
        text: "Move two units right.",
        conceptLabel: "Vectors",
      },
      {
        type: "step",
        id: "up-lesson",
        title: "Move up",
        text: "Move one unit up.",
        conceptLabel: "Vectors",
      },
    ],
  });
let sessionId: string;
let serial = 0;
function current(): Session {
  return useSessions.getState().sessions[sessionId]!;
}
function seedInquiry(text: string, imageIds: string[] = [], anchor = "n1") {
  let id = "";
  useSessions.getState().update(sessionId, (session) => {
    const next = createInquiry(session, text, anchor, imageIds);
    id = next[0];
    return next[1];
  });
  return id;
}
function draft() {
  return screen.getByRole("textbox", { name: "Your question or follow-up" });
}
function canvas() {
  return screen.getByRole("region", { name: "Mind map canvas" });
}
async function select(id: string) {
  fireEvent.click(await screen.findByRole("button", { name: "Select " + id }));
}
function dropPicture(file: File, x: number, y: number) {
  const event = new MouseEvent("drop", {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
  });
  Object.defineProperty(event, "dataTransfer", {
    value: { files: [file], types: ["Files"], getData: () => "" },
  });
  fireEvent(canvas(), event);
  return event;
}
function savedPicture(file: File, id: string) {
  return {
    id,
    sessionId,
    name: file.name,
    mime: file.type,
    width: 800,
    height: 400,
    blob: file,
    thumbnail: new Blob(["thumbnail bytes"], { type: "image/jpeg" }),
    createdAt: 1,
  };
}

beforeEach(() => {
  mock.call.mockReset().mockResolvedValue({ ok: true, data: output() });
  mock.refresh.mockReset();
  mock.prepare
    .mockReset()
    .mockImplementation(async (ids: string[]) =>
      ids.map((id) => ({ id, mime: "image/png", data: "test-image-bytes" })),
    );
  mock.importMedia.mockReset();
  mock.flowProps = null;
  mock.editingId = null;
  mock.ready = true;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    callback(0);
    return 1;
  });
  sessionId = "subject-" + ++serial;
  useSessions.setState({ sessions: {} });
  useSessions.getState().create(sessionId, "Linear algebra", {
    intake: { level: "some", purpose: "Curiosity", focus: "" },
  });
  useSessions.getState().update(sessionId, (session) => ({
    ...session,
    counter: 2,
    nodes: [
      {
        id: "root",
        label: session.goal,
        kind: "root",
        status: "active",
        x: 0,
        y: 0,
        parentId: null,
        questions: [],
      },
      {
        id: "n1",
        label: "Vectors",
        kind: "trunk",
        status: "active",
        x: 200,
        y: 0,
        parentId: "root",
        questions: [],
      },
      {
        id: "n2",
        label: "Matrices",
        kind: "trunk",
        status: "active",
        x: -200,
        y: 0,
        parentId: "root",
        questions: [],
      },
    ],
    edges: [
      { id: "e1", source: "root", target: "n1", kind: "tree" },
      { id: "e2", source: "root", target: "n2", kind: "tree" },
    ],
  }));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("question-led map editor", () => {
  it("requests a sketch for the selected concept and associates the late reply with the original map and concept", async () => {
    const original = sessionId;
    const secondMap = "another-visual-map";
    useSessions.getState().create(secondMap, "Another map");
    const priorInquiry = seedInquiry("Preserve this draft", [], "n2");
    let complete!: (reply: { ok: true; data: TutorOutput }) => void;
    mock.call.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    const { rerender } = render(<MapCanvas key={original} sessionId={original} />);
    await select("n1");
    fireEvent.click(screen.getByRole("button", { name: "Explain visually" }));
    await waitFor(() => expect(mock.call).toHaveBeenCalledTimes(1));
    expect(mock.call.mock.calls[0]?.[0].data).toMatchObject({ sketch: true, activeNodeId: "n1" });
    await select("n2");
    rerender(<MapCanvas key={secondMap} sessionId={secondMap} />);
    await act(async () => complete({ ok: true, data: vectorReply() }));
    expect(useSessions.getState().sessions[secondMap]?.sketches).toEqual([]);
    const [card] = current().sketches ?? [];
    expect(card?.teaching).toMatchObject({ conceptId: "n1", diagram: vectorSketch });
    expect(current().inquiries?.find((item) => item.id === priorInquiry)?.draft.text).toBe(
      "Preserve this draft",
    );
    rerender(<MapCanvas key={original} sessionId={original} />);
    expect(await screen.findByRole("button", { name: "Find teaching sketch" })).toBeInTheDocument();
  });

  it("retains the draft on cancellation and ignores the canceled reply after a replacement finishes", async () => {
    const id = seedInquiry("Explain the vector visually.");
    let complete!: (reply: { ok: true; data: TutorOutput }) => void;
    mock.call.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    mock.call.mockResolvedValueOnce({ ok: true, data: vectorReply() });
    render(<MapCanvas sessionId={sessionId} />);
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(mock.call).toHaveBeenCalledTimes(1));
    const signal = mock.call.mock.calls[0]?.[0].signal as AbortSignal;
    fireEvent.click(screen.getByRole("button", { name: "Cancel request" }));
    expect(signal.aborted).toBe(true);
    expect(draft()).toHaveValue("Explain the vector visually.");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByRole("button", { name: "Find teaching sketch" });
    await act(async () => complete({ ok: true, data: vectorReply() }));
    expect(current().sketches).toHaveLength(1);
    expect(current().inquiries?.find((item) => item.id === id)?.turns).toHaveLength(1);
  });

  it("makes auto-sketch optional and offers a retry while preserving the successful lesson and current draft", async () => {
    const id = seedInquiry("How do components work?");
    mock.call.mockResolvedValueOnce({ ok: true, data: output({ sketchError: "invalid" }) });
    mock.call.mockResolvedValueOnce({ ok: true, data: vectorReply() });
    render(<MapCanvas sessionId={sessionId} />);
    fireEvent.click(screen.getByRole("button", { name: "ChatGPT settings" }));
    const preference = screen.getByRole("checkbox", {
      name: "Automatically add teaching sketches",
    });
    expect(preference).not.toBeChecked();
    fireEvent.click(preference);
    fireEvent.click(screen.getByRole("button", { name: "Close ChatGPT settings" }));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    const retry = await screen.findByRole("button", { name: "Try sketch again" });
    expect(mock.call.mock.calls[0]?.[0].data.sketch).toBe(true);
    expect(screen.getByText("A vector has magnitude and direction.")).toBeInTheDocument();
    fireEvent.change(draft(), { target: { value: "Do not send this draft" } });
    fireEvent.click(retry);
    await screen.findByRole("button", { name: "Find teaching sketch" });
    expect(mock.call.mock.calls[1]?.[0].data).toMatchObject({
      answer: "How do components work?",
      sketch: true,
    });
    expect(draft()).toHaveValue("Do not send this draft");
    expect(current().inquiries?.find((item) => item.id === id)?.turns).toHaveLength(2);
  });
  it("finds a teaching concept, revealing its collapsed path without switching the inquiry or draft", async () => {
    const id = seedInquiry("Keep my follow-up", [], "n2");
    const blocks: ContentBlock[] = [
      {
        type: "context",
        title: "Where vectors fit",
        text: "Start with the broader family.",
        path: ["Linear algebra", "Vectors"],
      },
      {
        type: "step",
        title: "Start with direction",
        text: "A vector has direction.",
        conceptLabel: "Vectors",
      },
    ];
    useSessions.getState().update(sessionId, (session) => ({
      ...session,
      nodes: session.nodes.map((node) =>
        node.id === "root" ? { ...node, collapsed: true } : node,
      ),
      inquiries: session.inquiries!.map((item) =>
        item.id === id
          ? {
              ...item,
              turns: [
                {
                  id: "teaching-turn",
                  question: "What are vectors?",
                  answer: "Start with the family.",
                  blocks,
                  check: null,
                  imageIds: [],
                  createdAt: 1,
                },
              ],
            }
          : item,
      ),
    }));
    mock.flow.setCenter.mockClear();
    render(<MapCanvas sessionId={sessionId} />);
    expect(screen.queryByRole("button", { name: "Select n1" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Expand explanation" }));
    expect(screen.getByRole("button", { name: "Return to split view" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Find Vectors on map" }));
    expect(await screen.findByRole("button", { name: "Select n1" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(current().nodes.find((node) => node.id === "root")?.collapsed).toBe(false);
    expect(current().activeInquiryId).toBe(id);
    expect(draft()).toHaveValue("Keep my follow-up");
    expect(current().inquiries?.find((item) => item.id === id)?.turns).toHaveLength(1);
    expect(mock.flow.setCenter).toHaveBeenCalledWith(200, 0, expect.objectContaining({ zoom: 1 }));
    expect(screen.getByRole("button", { name: "Expand explanation" })).toBeInTheDocument();
    expect(mock.call).not.toHaveBeenCalled();
  });

  it("resizes and expands the reader without changing map content or conversation drafts", () => {
    seedInquiry("An unfinished question");
    const nodes = structuredClone(current().nodes);
    render(<MapCanvas sessionId={sessionId} />);
    fireEvent.keyDown(screen.getByRole("separator", { name: "Resize explanation panel" }), {
      key: "ArrowLeft",
    });
    expect(screen.getByRole("separator", { name: "Resize explanation panel" })).toHaveAttribute(
      "aria-valuenow",
      "580",
    );
    fireEvent.click(screen.getByRole("button", { name: "Expand explanation" }));
    expect(
      screen.queryByRole("separator", { name: "Resize explanation panel" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Mind map canvas" }).closest("[inert]"),
    ).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Return to split view" }));
    expect(screen.getByRole("separator", { name: "Resize explanation panel" })).toHaveAttribute(
      "aria-valuenow",
      "580",
    );
    expect(current().nodes).toEqual(nodes);
    expect(draft()).toHaveValue("An unfinished question");
    expect(screen.getByRole("button", { name: "Undo (⌘/Ctrl Z)" })).toBeDisabled();
    expect(mock.call).not.toHaveBeenCalled();
  });
  it("configures two-finger scrolling to pan, pinching to zoom, and pressed dragging to select", () => {
    render(<MapCanvas sessionId={sessionId} />);
    expect(flow()).toMatchObject({
      panOnScroll: true,
      zoomOnScroll: false,
      zoomOnPinch: true,
      selectionOnDrag: true,
      selectionMode: "partial",
      panOnDrag: [1, 2],
      zoomOnDoubleClick: false,
    });
  });

  it("adds independent free cards from the toolbar and names a free sibling with Enter without AI", async () => {
    mock.ready = false;
    render(<MapCanvas sessionId={sessionId} />);
    fireEvent.click(screen.getByRole("button", { name: "Add free card" }));
    expect(current().nodes.find((node) => node.id === "n3")).toMatchObject({
      parentId: null,
      label: "New idea",
    });
    expect(current().edges).toHaveLength(2);
    expect(mock.editingId).toBe("n3");
    fireEvent.keyDown(canvas(), { key: "Enter" });
    expect(current().nodes.find((node) => node.id === "n4")).toMatchObject({ parentId: null });
    expect(mock.editingId).toBe("n4");
    expect(current().edges).toHaveLength(2);
    expect(mock.call).not.toHaveBeenCalled();
  });

  it("adds a movable sketchpad to the map and includes it in undoable canvas history", async () => {
    render(<MapCanvas sessionId={sessionId} />);
    fireEvent.click(screen.getByRole("button", { name: "Add sketchpad" }));
    const sketch = current().sketches?.[0];
    expect(sketch).toMatchObject({ width: 320, height: 260, strokes: [] });
    const flowNode = flow().nodes.find((node) => node.id === `__sketch:${sketch?.id}`);
    expect(flowNode).toMatchObject({ type: "sketch", selected: true });
    expect(screen.getByRole("button", { name: "Delete selection" })).toBeInTheDocument();
    expect(mock.call).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Delete selection" }));
    expect(current().sketches).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Undo (⌘/Ctrl Z)" }));
    expect(current().sketches).toEqual([sketch]);
  });

  it("adds a free card at a blank-canvas double-click and leaves card double-clicks to their editor", async () => {
    const project = vi.spyOn(mock.flow, "screenToFlowPosition").mockReturnValue({ x: -75, y: 210 });
    render(<MapCanvas sessionId={sessionId} />);
    fireEvent.doubleClick(await screen.findByRole("button", { name: "Select root" }));
    expect(current().nodes).toHaveLength(3);
    fireEvent.doubleClick(canvas(), { clientX: 420, clientY: 330 });
    expect(project).toHaveBeenCalledWith({ x: 420, y: 330 });
    expect(current().nodes.find((node) => node.id === "n3")).toMatchObject({
      parentId: null,
      x: -75,
      y: 210,
    });
    expect(mock.editingId).toBe("n3");
    expect(mock.call).not.toHaveBeenCalled();
  });

  it("persists a dragged mixed selection as one undo transaction and keeps its conversation", async () => {
    const inquiryId = seedMixedCanvas();
    render(<MapCanvas sessionId={sessionId} />);
    await boxSelect(["n1", "__note:c1", "__image:p1"]);
    expect(screen.getByText("3 cards selected")).toBeInTheDocument();
    for (const id of ["n1", "__note:c1", "__image:p1"])
      expect(screen.getByRole("button", { name: "Select " + id })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
    await select("n1");
    expect(screen.getByText("3 cards selected")).toBeInTheDocument();
    await act(async () => {
      flow().onNodeDragStart();
      flow().onNodesChange(
        flow()
          .nodes.filter((node) => node.selected)
          .map((node) => ({
            type: "position",
            id: node.id,
            position: { x: node.position.x + 40, y: node.position.y + 60 },
            dragging: true,
          })),
      );
    });
    await act(async () => {
      const moved = flow()
        .nodes.filter((node) => node.selected)
        .map((node) => ({ ...node, dragging: false }));
      flow().onNodesChange(
        moved.map((node) => ({
          type: "position",
          id: node.id,
          position: node.position,
          dragging: false,
        })),
      );
      flow().onNodeDragStop(null, moved[0]!, moved);
    });
    expect(current().nodes.find((node) => node.id === "n1")).toMatchObject({ x: 240, y: 60 });
    expect(current().nodes.find((node) => node.id === "n2")).toMatchObject({ x: -200, y: 0 });
    expect(current().cards?.[0]?.placed).toEqual({ x: 340, y: 260 });
    expect(current().images?.[0]).toMatchObject({ x: 540, y: 260, width: 280, height: 180 });
    fireEvent.change(draft(), { target: { value: "Typed after moving" } });
    fireEvent.keyDown(canvas(), { key: "z", metaKey: true });
    expect(current().nodes.find((node) => node.id === "n1")).toMatchObject({ x: 200, y: 0 });
    expect(current().cards?.[0]?.placed).toEqual({ x: 300, y: 200 });
    expect(current().images?.[0]).toMatchObject({ x: 500, y: 200 });
    expect(screen.getByRole("button", { name: "Undo (⌘/Ctrl Z)" })).toBeDisabled();
    expect(current().inquiries?.find((inquiry) => inquiry.id === inquiryId)).toMatchObject({
      draft: { text: "Typed after moving" },
      turns: [{ answer: "An earlier answer" }],
    });
    fireEvent.keyDown(canvas(), { key: "z", metaKey: true, shiftKey: true });
    expect(current().images?.[0]).toMatchObject({ x: 540, y: 260 });
    expect(current().cards?.[0]?.placed).toEqual({ x: 340, y: 260 });
    expect(mock.call).not.toHaveBeenCalled();
  });

  it("deletes a mixed group safely when it includes the root and restores the group with undo", async () => {
    const inquiryId = seedMixedCanvas();
    useSessions.getState().update(sessionId, (session) => ({
      ...session,
      counter: 3,
      nodes: [
        ...session.nodes,
        {
          id: "n3",
          label: "Component",
          kind: "branch",
          status: "unexplored",
          x: 400,
          y: 0,
          parentId: "n1",
          questions: [],
        },
      ],
      edges: [...session.edges, { id: "e3", source: "n1", target: "n3", kind: "tree" }],
    }));
    render(<MapCanvas sessionId={sessionId} />);
    await boxSelect(["root", "n1", "n3", "__note:c1", "__image:p1"]);
    expect(screen.getByText("5 cards selected")).toBeInTheDocument();
    fireEvent.keyDown(canvas(), { key: "Delete" });
    expect(current().nodes.map((node) => node.id)).toEqual(["root", "n2"]);
    expect(current().cards?.[0]).toMatchObject({ a: "Saved explanation", placed: null });
    expect(current().images).toEqual([]);
    expect(current().links).toEqual([]);
    expect(current().inquiries?.find((inquiry) => inquiry.id === inquiryId)).toMatchObject({
      draft: { text: "Keep my current draft" },
      turns: [{ answer: "An earlier answer" }],
    });
    fireEvent.keyDown(canvas(), { key: "z", ctrlKey: true });
    expect(current().nodes.map((node) => node.id)).toEqual(["root", "n1", "n2", "n3"]);
    expect(current().cards?.[0]?.placed).toEqual({ x: 300, y: 200 });
    expect(current().images?.[0]?.id).toBe("p1");
    expect(current().links?.[0]?.id).toBe("l1");
    expect(current().inquiries?.find((inquiry) => inquiry.id === inquiryId)?.turns).toHaveLength(1);
    expect(mock.call).not.toHaveBeenCalled();
  });

  it("opens existing maps without planning, choosing a next topic, or resuming an old quiz", async () => {
    useSessions.getState().update(sessionId, (session) => ({
      ...session,
      focus: { goal: "Old route", startedAt: 1, startCounter: 0 },
      pending: { nodeId: "n1", question: "Old quiz" },
    }));
    render(<MapCanvas sessionId={sessionId} />);
    await act(async () => {});
    expect(mock.call).not.toHaveBeenCalled();
    expect(current().nodes).toHaveLength(3);
    expect(screen.queryByText("Old quiz")).not.toBeInTheDocument();
    expect(screen.queryByText("Start a focus session")).not.toBeInTheDocument();
    expect(screen.queryByText("Continue learning")).not.toBeInTheDocument();
  });

  it("adds children with Tab and siblings with Enter while offline, without calling AI", async () => {
    mock.ready = false;
    render(<MapCanvas sessionId={sessionId} />);
    await select("root");
    fireEvent.keyDown(canvas(), { key: "Tab" });
    expect(current().nodes.find((node) => node.id === "n3")?.parentId).toBe("root");
    fireEvent.keyDown(canvas(), { key: "Enter" });
    expect(current().nodes.find((node) => node.id === "n4")?.parentId).toBe("root");
    expect(mock.call).not.toHaveBeenCalled();
    fireEvent.keyDown(canvas(), { key: "Delete" });
    await select("root");
    fireEvent.keyDown(canvas(), { key: "Delete" });
    expect(current().nodes.some((node) => node.id === "root")).toBe(true);
  });

  it("drops a local picture at the canvas position while offline without sharing it with the tutor", async () => {
    mock.ready = false;
    seedInquiry("Keep my question");
    const file = new File(["local image bytes"], "Arrow diagram.png", { type: "image/png" });
    mock.importMedia.mockResolvedValueOnce(savedPicture(file, "drop-asset"));
    const project = vi.spyOn(mock.flow, "screenToFlowPosition").mockReturnValue({ x: 60, y: 160 });
    render(<MapCanvas sessionId={sessionId} />);

    const transfer = { types: ["Files"], dropEffect: "none" };
    const dragOver = new Event("dragover", { bubbles: true, cancelable: true });
    Object.defineProperty(dragOver, "dataTransfer", { value: transfer });
    fireEvent(canvas(), dragOver);
    expect(dragOver.defaultPrevented).toBe(true);
    expect(transfer.dropEffect).toBe("copy");
    expect(dropPicture(file, 320, 240).defaultPrevented).toBe(true);
    await waitFor(() => expect(current().images).toHaveLength(1));

    expect(project).toHaveBeenCalledWith({ x: 320, y: 240 });
    expect(mock.importMedia).toHaveBeenCalledExactlyOnceWith(file, sessionId);
    expect(current().images?.[0]).toEqual({
      id: expect.any(String),
      assetId: "drop-asset",
      caption: "Arrow diagram",
      x: 60,
      y: 160,
      width: 280,
      height: 188,
      conceptId: null,
      createdAt: expect.any(Number),
    });
    expect(current().inquiries?.[0]?.draft).toMatchObject({
      text: "Keep my question",
      imageIds: [],
    });
    expect(JSON.stringify(current())).not.toMatch(/"(?:blob|thumbnail|data)":/);
    expect(mock.prepare).not.toHaveBeenCalled();
    expect(mock.call).not.toHaveBeenCalled();
  });

  it("pastes a picture into the center of the canvas and stores only its asset reference", async () => {
    const file = new File(["clipboard image bytes"], "Clipboard photo.webp", {
      type: "image/webp",
    });
    mock.importMedia.mockResolvedValueOnce(savedPicture(file, "paste-asset"));
    render(<MapCanvas sessionId={sessionId} />);
    vi.spyOn(canvas(), "getBoundingClientRect").mockReturnValue({
      x: 20,
      y: 60,
      left: 20,
      top: 60,
      right: 820,
      bottom: 660,
      width: 800,
      height: 600,
      toJSON: () => ({}),
    });
    const paste = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(paste, "clipboardData", { value: { files: [file] } });

    fireEvent(canvas(), paste);
    await waitFor(() => expect(current().images).toHaveLength(1));

    expect(paste.defaultPrevented).toBe(true);
    expect(mock.importMedia).toHaveBeenCalledExactlyOnceWith(file, sessionId);
    expect(current().images?.[0]).toMatchObject({
      assetId: "paste-asset",
      caption: "Clipboard photo",
      x: 420,
      y: 360,
      conceptId: null,
    });
    expect(current().images?.[0]).not.toHaveProperty("blob");
    expect(current().images?.[0]).not.toHaveProperty("thumbnail");
    expect(current().nodes).toHaveLength(3);
    expect(mock.prepare).not.toHaveBeenCalled();
    expect(mock.call).not.toHaveBeenCalled();
  });

  it("reports a failed dropped-image import without adding a broken placement or sending a request", async () => {
    const file = new File(["local image bytes"], "photo.jpg", { type: "image/jpeg" });
    mock.importMedia.mockRejectedValueOnce(new Error("Picture storage is full."));
    const error = vi.spyOn(toast, "error");
    render(<MapCanvas sessionId={sessionId} />);

    dropPicture(file, 120, 200);
    await waitFor(() => expect(error).toHaveBeenCalledWith("Picture storage is full."));

    expect(current().images).toEqual([]);
    expect(current().nodes).toHaveLength(3);
    expect(mock.prepare).not.toHaveBeenCalled();
    expect(mock.call).not.toHaveBeenCalled();
  });

  it("undoes and redoes canvas additions without undoing the completed conversation", async () => {
    const id = seedInquiry("What is a vector?");
    mock.call.mockResolvedValueOnce({
      ok: true,
      data: output({
        concepts: [
          {
            label: "Magnitude",
            detail: "A vector's length.",
            edgeLabel: "has",
            parentId: "n1",
            parentIndex: null,
          },
        ],
      }),
    });
    render(<MapCanvas sessionId={sessionId} />);
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() =>
      expect(current().inquiries?.find((item) => item.id === id)?.turns).toHaveLength(1),
    );
    expect(current().nodes).toHaveLength(4);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Undo (⌘/Ctrl Z)" })).toBeEnabled(),
    );
    fireEvent.keyDown(canvas(), { key: "z", metaKey: true });
    expect(current().nodes).toHaveLength(3);
    expect(current().inquiries?.find((item) => item.id === id)?.turns).toHaveLength(1);
    fireEvent.keyDown(canvas(), { key: "z", metaKey: true, shiftKey: true });
    expect(current().nodes).toHaveLength(4);
    expect(current().nodes[0]?.id).toBe("root");
    expect(current().inquiries?.find((item) => item.id === id)?.turns).toHaveLength(1);
  });

  it("keeps root title, map title and subject context synchronized through rename undo", async () => {
    render(<MapCanvas sessionId={sessionId} />);
    await select("root");
    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    const title = screen.getByRole("textbox", { name: "Title" });
    fireEvent.change(title, { target: { value: "Renamed subject" } });
    fireEvent.blur(title);
    expect(current().goal).toBe("Renamed subject");
    fireEvent.keyDown(canvas(), { key: "z", metaKey: true });
    expect(current().goal).toBe("Linear algebra");
    expect(current().nodes[0]?.label).toBe("Linear algebra");
    expect(screen.getByRole("heading", { name: "Linear algebra" })).toBeInTheDocument();
  });

  it("uses consecutive inquiry history and keeps its anchor when another concept is merely selected", async () => {
    const id = seedInquiry("What is a vector?");
    render(<MapCanvas sessionId={sessionId} />);
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(current().inquiries?.[0]?.turns).toHaveLength(1));
    await select("n2");
    fireEvent.change(draft(), { target: { value: "How does that relate to velocity?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(current().inquiries?.[0]?.turns).toHaveLength(2));
    expect(mock.call).toHaveBeenCalledTimes(2);
    const data = mock.call.mock.calls[1]![0].data;
    expect(data).toMatchObject({
      mode: "inquiry",
      activeNodeId: "n1",
      answer: "How does that relate to velocity?",
    });
    expect(data.recent).toContain("What is a vector?");
    expect(data.recent).toContain("A vector has magnitude and direction.");
    expect(current().activeInquiryId).toBe(id);
    expect(current().inquiries?.[0]?.draft.text).toBe("");
  });

  it("keeps the draft, selected image IDs and learning state after a failed send", async () => {
    seedInquiry("Explain the highlighted vector", ["selected-asset"]);
    mock.call.mockResolvedValueOnce({
      ok: false,
      status: 503,
      message: "This model could not read the picture. Try another model.",
    });
    render(<MapCanvas sessionId={sessionId} />);
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This model could not read the picture",
    );
    expect(current().inquiries?.[0]?.draft).toMatchObject({
      text: "Explain the highlighted vector",
      imageIds: ["selected-asset"],
    });
    expect(current().inquiries?.[0]?.turns).toEqual([]);
    expect(current().nodes).toHaveLength(3);
    expect(draft()).toHaveValue("Explain the highlighted vector");
  });

  it("prepares and sends only explicitly attached images, leaving other canvas images local", async () => {
    seedInquiry("Explain this one", ["selected-asset"]);
    useSessions.getState().update(sessionId, (session) => ({
      ...session,
      images: [
        {
          id: "placement",
          assetId: "unselected-asset",
          caption: "Keep local",
          x: 200,
          y: 200,
          width: 200,
          height: 150,
          conceptId: null,
          createdAt: 1,
        },
      ],
    }));
    render(<MapCanvas sessionId={sessionId} />);
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(current().inquiries?.[0]?.turns).toHaveLength(1));
    expect(mock.prepare).toHaveBeenCalledExactlyOnceWith(["selected-asset"]);
    expect(mock.call.mock.calls[0]![0].data.images).toEqual([
      { id: "selected-asset", mime: "image/png", data: "test-image-bytes" },
    ]);
    expect(JSON.stringify(mock.call.mock.calls)).not.toContain("unselected-asset");
  });

  it("sends a new map's initial question once, while ordinary saved drafts wait for Send", async () => {
    useSessions
      .getState()
      .update(sessionId, (session) =>
        initializeQuestionMap(
          { ...session, nodes: [], edges: [], counter: 0 },
          "Why are vectors useful?",
        ),
      );
    render(<MapCanvas sessionId={sessionId} />);
    await waitFor(() => expect(current().inquiries?.[0]?.turns).toHaveLength(1));
    expect(mock.call).toHaveBeenCalledTimes(1);
    expect(current().inquiries?.[0]?.autoSend).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "New question" }));
    fireEvent.change(draft(), { target: { value: "Wait until I send" } });
    await act(async () => {});
    expect(mock.call).toHaveBeenCalledTimes(1);
    expect(current().inquiries?.at(-1)?.draft.text).toBe("Wait until I send");
  });

  it("can send an image-only question using the explicit explanation action", async () => {
    seedInquiry("", ["selected-asset"]);
    render(<MapCanvas sessionId={sessionId} />);
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(current().inquiries?.[0]?.turns).toHaveLength(1));
    expect(mock.call.mock.calls[0]![0].data.answer).toBe("Explain this picture.");
    expect(mock.prepare).toHaveBeenCalledExactlyOnceWith(["selected-asset"]);
  });

  it("retains attachments and the draft if preparing an image fails before the request", async () => {
    seedInquiry("Explain my picture", ["missing-asset"]);
    mock.prepare.mockRejectedValueOnce(new Error("This picture is missing from local storage."));
    render(<MapCanvas sessionId={sessionId} />);
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This picture is missing from local storage.",
    );
    expect(mock.call).not.toHaveBeenCalled();
    expect(current().inquiries?.[0]?.draft).toMatchObject({
      text: "Explain my picture",
      imageIds: ["missing-asset"],
    });
  });

  it("keeps text typed during a request when the earlier response arrives", async () => {
    seedInquiry("First question");
    let finish!: (value: unknown) => void;
    mock.call.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    render(<MapCanvas sessionId={sessionId} />);
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(mock.call).toHaveBeenCalledTimes(1));
    fireEvent.change(draft(), { target: { value: "My next question" } });
    await act(async () => {
      finish({ ok: true, data: output() });
    });
    expect(current().inquiries?.[0]?.turns).toHaveLength(1);
    expect(draft()).toHaveValue("My next question");
  });

  it("does not duplicate an initial request when returning to the map before it finishes", async () => {
    useSessions
      .getState()
      .update(sessionId, (session) => initializeQuestionMap(session, "Wait for this answer"));
    let finish!: (value: unknown) => void;
    mock.call.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const first = render(<MapCanvas sessionId={sessionId} />);
    await waitFor(() => expect(mock.call).toHaveBeenCalledTimes(1));
    first.unmount();
    render(<MapCanvas sessionId={sessionId} />);
    await act(async () => {});
    expect(mock.call).toHaveBeenCalledTimes(1);
    await act(async () => {
      finish({ ok: true, data: output() });
    });
    await waitFor(() => expect(current().inquiries?.[0]?.turns).toHaveLength(1));
    expect(screen.queryByText("Thinking through your question…")).not.toBeInTheDocument();
  });
});
