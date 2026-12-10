import { describe, expect, it } from "vitest";
import {
  addFreeCard,
  addSibling,
  addSketchCard,
  appendSketchStroke,
  undoSketchStroke,
  applyCanvasPositions,
  captureCanvas,
  connectItems,
  deleteCanvasItem,
  deleteCanvasItems,
  disconnectItems,
  flowId,
  refFromFlowId,
  restoreCanvas,
} from "./canvas-edit";
import { deleteNode, migrateSession, type Session } from "./session-store";
import { createInquiry, patchInquiryDraft } from "./inquiries";

function base(): Session {
  return {
    id: "s",
    goal: "Subject",
    restatedGoal: null,
    criteria: [],
    criteriaMet: [],
    createdAt: 1,
    updatedAt: 1,
    counter: 2,
    nodes: [
      {
        id: "root",
        label: "Subject",
        kind: "root",
        status: "active",
        x: 0,
        y: 0,
        parentId: null,
        questions: [],
      },
      {
        id: "n1",
        label: "Parent",
        kind: "trunk",
        status: "active",
        x: 200,
        y: 0,
        parentId: "root",
        questions: [],
      },
      {
        id: "n2",
        label: "Child",
        kind: "branch",
        status: "active",
        x: 400,
        y: 0,
        parentId: "n1",
        questions: [],
      },
    ],
    edges: [
      { id: "e1", source: "root", target: "n1", kind: "tree" },
      { id: "e2", source: "n1", target: "n2", kind: "tree" },
    ],
    cards: [
      {
        id: "c1",
        kind: "ask",
        nodeId: "n1",
        q: "Why?",
        a: "Because",
        createdAt: 2,
        placed: { x: 300, y: 200 },
      },
    ],
    images: [
      {
        id: "p1",
        assetId: "asset-a",
        caption: "Photo",
        x: 500,
        y: 200,
        width: 240,
        height: 160,
        conceptId: null,
        createdAt: 2,
      },
    ],
    pending: null,
    lastFeedback: null,
    wrap: null,
    links: [],
  };
}

describe("lean canvas editing", () => {
  it("saves, moves, undoes, reloads, and deletes a local sketchpad with the map", () => {
    const [id, added] = addSketchCard(base(), { x: -120, y: 80 });
    expect(added.sketches?.[0]).toMatchObject({
      id,
      x: -120,
      y: 80,
      width: 320,
      height: 260,
      strokes: [],
    });
    const drawn = appendSketchStroke(added, id, {
      color: "#315c70",
      points: [
        { x: 10, y: 12 },
        { x: 500, y: 200 },
        { x: Number.NaN, y: 4 },
      ],
    });
    expect(drawn.sketches?.[0]?.strokes).toEqual([
      {
        color: "#315c70",
        points: [
          { x: 10, y: 12 },
          { x: 320, y: 180 },
        ],
      },
    ]);
    const moved = applyCanvasPositions(drawn, [
      { ref: { kind: "sketch", id }, position: { x: 40, y: 90 } },
    ]);
    const restored = restoreCanvas(moved, captureCanvas(added));
    expect(restored.sketches?.[0]).toMatchObject({ x: -120, y: 80, strokes: [] });
    expect(undoSketchStroke(drawn, id).sketches?.[0]?.strokes).toEqual([]);
    const reloaded = migrateSession(JSON.parse(JSON.stringify(drawn)) as Session);
    expect(reloaded.sketches).toEqual(drawn.sketches);
    expect(deleteCanvasItem(drawn, { kind: "sketch", id }).sketches).toEqual([]);
    expect(deleteCanvasItem(drawn, { kind: "sketch", id: "missing" })).toBe(drawn);
    expect(refFromFlowId(drawn, flowId({ kind: "sketch", id }))).toEqual({ kind: "sketch", id });
  });

  it("creates persistent free cards and independent siblings without changing branch parentage", () => {
    const session = base();
    const [id, added] = addFreeCard(session, { x: -240, y: 320 }, "My own thought");
    expect(added.nodes.find((node) => node.id === id)).toMatchObject({
      label: "My own thought",
      parentId: null,
      kind: "branch",
      x: -240,
      y: 320,
    });
    expect(added.edges).toBe(session.edges);
    const [siblingId, siblings] = addSibling(added, id);
    expect(siblings.nodes.find((node) => node.id === siblingId)).toMatchObject({
      parentId: null,
      x: -240,
      y: 480,
    });
    expect(siblings.edges).toEqual(session.edges);
    const connected = connectItems(
      siblings,
      { kind: "concept", id: "n1" },
      { kind: "concept", id },
    );
    expect(connected.nodes.find((node) => node.id === id)?.parentId).toBeNull();
    expect(connected.links).toHaveLength(1);
    const reloaded = migrateSession(JSON.parse(JSON.stringify(connected)) as Session);
    expect(reloaded.nodes).toEqual(connected.nodes);
    expect(reloaded.links).toEqual(connected.links);
    expect(migrateSession(reloaded)).toEqual(reloaded);
    const undone = restoreCanvas(connected, captureCanvas(session));
    const [laterId] = addFreeCard(undone, { x: 1, y: 2 });
    expect(Number(laterId.slice(1))).toBeGreaterThan(Number(siblingId.slice(1)));
    expect(addFreeCard(session, { x: Number.NaN, y: 0 })).toEqual(["", session]);
  });

  it("moves a mixed card selection together without moving other cards or inquiry context", () => {
    const [inquiryId, session] = createInquiry(base(), "Continue this question", "n2", ["asset-a"]);
    const before = captureCanvas(session);
    const moved = applyCanvasPositions(session, [
      { ref: { kind: "concept", id: "n1" }, position: { x: 240, y: 60 } },
      { ref: { kind: "note", id: "c1" }, position: { x: 340, y: 260 } },
      { ref: { kind: "image", id: "p1" }, position: { x: 540, y: 260 } },
    ]);
    expect(moved.nodes.find((node) => node.id === "n1")).toMatchObject({ x: 240, y: 60 });
    expect(moved.cards?.[0]).toMatchObject({ a: "Because", placed: { x: 340, y: 260 } });
    expect(moved.images?.[0]).toMatchObject({ x: 540, y: 260, width: 240, height: 160 });
    expect(moved.nodes.find((node) => node.id === "n2")).toBe(session.nodes[2]);
    expect(moved.inquiries).toBe(session.inquiries);
    expect(moved.edges).toBe(session.edges);
    expect(moved.links).toBe(session.links);
    const typing = patchInquiryDraft(moved, inquiryId, { text: "Typed after moving" });
    const restored = restoreCanvas(typing, before);
    expect(restored.nodes).toEqual(session.nodes);
    expect(restored.cards).toEqual(session.cards);
    expect(restored.images).toEqual(session.images);
    expect(restored.inquiries).toBe(typing.inquiries);
  });

  it("ignores invalid group movement and does not place hidden notes or attached images", () => {
    const session = base();
    session.cards![0]!.placed = null;
    session.images![0]!.conceptId = "n1";
    expect(
      applyCanvasPositions(session, [
        { ref: { kind: "concept", id: "missing" }, position: { x: 1, y: 2 } },
        { ref: { kind: "concept", id: "n1" }, position: { x: Number.POSITIVE_INFINITY, y: 2 } },
        { ref: { kind: "note", id: "c1" }, position: { x: 1, y: 2 } },
        { ref: { kind: "image", id: "p1" }, position: { x: 1, y: 2 } },
        { ref: { kind: "concept", id: "root" }, position: { x: 0, y: 0 } },
      ]),
    ).toBe(session);
  });

  it("deletes groups safely when they include the root, overlapping branches, notes and pictures", () => {
    const [inquiryId, session] = createInquiry(base(), "Keep this draft", "n2", ["asset-a"]);
    const linked = connectItems(session, { kind: "note", id: "c1" }, { kind: "image", id: "p1" });
    const snapshot = captureCanvas(linked);
    const removed = deleteCanvasItems(linked, [
      { kind: "concept", id: "root" },
      { kind: "concept", id: "n1" },
      { kind: "concept", id: "n2" },
      { kind: "concept", id: "n1" },
      { kind: "note", id: "c1" },
      { kind: "image", id: "p1" },
    ]);
    expect(removed.nodes.map((node) => node.id)).toEqual(["root"]);
    expect(removed.cards?.[0]).toMatchObject({ a: "Because", placed: null, nodeLabel: "Parent" });
    expect(removed.images).toEqual([]);
    expect(removed.edges).toEqual([]);
    expect(removed.links).toEqual([]);
    expect(removed.inquiries?.find((inquiry) => inquiry.id === inquiryId)).toMatchObject({
      anchorNodeId: "root",
      draft: { text: "Keep this draft", imageIds: ["asset-a"] },
    });
    const restored = restoreCanvas(removed, snapshot);
    expect(restored.nodes).toEqual(linked.nodes);
    expect(restored.cards).toEqual(linked.cards);
    expect(restored.images).toEqual(linked.images);
    expect(restored.links).toEqual(linked.links);
    expect(restored.inquiries).toBe(removed.inquiries);
    expect(deleteCanvasItems(session, [{ kind: "concept", id: "root" }])).toBe(session);
  });

  it("protects the subject root in deletion and treats Enter on it as adding a child", () => {
    const session = base();
    expect(deleteNode(session, "root")).toBe(session);
    expect(deleteCanvasItem(session, { kind: "concept", id: "root" })).toBe(session);
    const [rootChildId, withRootChild] = addSibling(session, "root");
    expect(withRootChild.nodes.find((node) => node.id === rootChildId)?.parentId).toBe("root");
    const [id, sibling] = addSibling(session, "n2");
    expect(sibling.nodes.find((node) => node.id === id)?.parentId).toBe("n1");
  });

  it("deletes a note placement without erasing its saved content", () => {
    let session = base();
    session = connectItems(session, { kind: "note", id: "c1" }, { kind: "image", id: "p1" });
    const next = deleteCanvasItem(session, { kind: "note", id: "c1" });
    expect(next.cards?.[0]).toMatchObject({ id: "c1", a: "Because", placed: null });
    expect(next.links).toEqual([]);
    expect(next.images).toEqual(session.images);
  });

  it("links concepts, placed notes and standalone images with typed endpoints", () => {
    let session = base();
    const concept = { kind: "concept" as const, id: "n1" };
    const note = { kind: "note" as const, id: "c1" };
    const image = { kind: "image" as const, id: "p1" };
    for (const ref of [concept, note, image])
      expect(refFromFlowId(session, flowId(ref))).toEqual(ref);
    expect(refFromFlowId(session, "__tutor")).toBeNull();
    session = connectItems(session, concept, note, "explained by");
    session = connectItems(session, note, image);
    session = connectItems(session, image, concept);
    expect(session.links).toHaveLength(3);
    expect(connectItems(session, concept, note)).toBe(session);
    expect(connectItems(session, concept, concept)).toBe(session);
    expect(connectItems(session, { kind: "concept", id: "__tutor" }, note)).toBe(session);
    expect(connectItems(session, { kind: "concept", id: "root" }, concept)).toBe(session);
  });

  it("rejects invisible note and attached-image endpoints", () => {
    const session = base();
    session.cards![0]!.placed = null;
    session.images![0]!.conceptId = "n1";
    expect(refFromFlowId(session, "__note:c1")).toBeNull();
    expect(refFromFlowId(session, "__image:p1")).toBeNull();
    expect(connectItems(session, { kind: "concept", id: "n1" }, { kind: "image", id: "p1" })).toBe(
      session,
    );
  });

  it("deletes a branch but detaches saved notes/images and removes only incident connectors", () => {
    let session = base();
    session.images![0]!.conceptId = "n2";
    session.pending = { nodeId: "n2", question: "Old check" };
    session.freeAnswer = { nodeId: "n1", q: "Old", a: "Answer" };
    session.links = [
      {
        id: "manual",
        source: { kind: "concept", id: "n2" },
        target: { kind: "note", id: "c1" },
        label: "ref",
      },
    ];
    const [id, withInquiry] = createInquiry(session, "Keep this", "n2", ["asset-a"]);
    session = deleteNode(withInquiry, "n1");
    expect(session.nodes.map((node) => node.id)).toEqual(["root"]);
    expect(session.edges).toEqual([]);
    expect(session.links).toEqual([]);
    expect(session.cards?.[0]).toMatchObject({
      nodeId: "root",
      nodeLabel: "Parent",
      placed: { x: 300, y: 200 },
      a: "Because",
    });
    expect(session.images?.[0]).toMatchObject({
      conceptId: null,
      x: 500,
      y: 200,
      assetId: "asset-a",
    });
    expect(session.inquiries?.find((inquiry) => inquiry.id === id)).toMatchObject({
      anchorNodeId: "root",
      draft: { text: "Keep this", imageIds: ["asset-a"] },
    });
    expect(session.pending).toBeNull();
    expect(session.freeAnswer).toBeNull();
  });

  it("deleting an image placement preserves inquiry asset references", () => {
    const [id, session] = createInquiry(base(), "Explain this", "root", ["asset-a"]);
    const next = deleteCanvasItem(session, { kind: "image", id: "p1" });
    expect(next.images).toEqual([]);
    expect(next.inquiries?.find((inquiry) => inquiry.id === id)?.draft.imageIds).toEqual([
      "asset-a",
    ]);
  });

  it("protects structural edges while allowing manual connectors to be removed", () => {
    const session = base();
    expect(disconnectItems(session, "e1")).toBe(session);
    const connected = connectItems(
      session,
      { kind: "note", id: "c1" },
      { kind: "image", id: "p1" },
    );
    const disconnected = disconnectItems(connected, connected.links![0]!.id);
    expect(disconnected.links).toEqual([]);
    expect(disconnected.edges).toEqual(session.edges);
    expect(disconnected.nodes).toEqual(session.nodes);
  });

  it("undo restores only canvas data, retains current learning/source/profile state and never reuses node IDs", () => {
    const [id, session] = createInquiry(base(), "First");
    const snapshot = captureCanvas(session);
    const edited = patchInquiryDraft(deleteNode(session, "n1"), id, { text: "A newer question" });
    const current = {
      ...edited,
      counter: 20,
      outline: "Current source",
      intake: { level: "solid" as const, purpose: "Work", focus: "Current" },
    };
    const restored = restoreCanvas(current, snapshot);
    expect(restored.nodes).toEqual(session.nodes);
    expect(restored.counter).toBe(20);
    expect(restored.inquiries).toEqual(current.inquiries);
    expect(restored.activeInquiryId).toBe(id);
    expect(restored.outline).toBe("Current source");
    expect(restored.intake).toEqual(current.intake);
    restored.nodes[1]!.label = "Changed after restore";
    expect(snapshot.nodes[1]!.label).toBe("Parent");
  });
});
