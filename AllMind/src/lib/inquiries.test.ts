import { describe, expect, it } from "vitest";
import { createJSONStorage } from "zustand/middleware";
import {
  commitInquiryTurn,
  createInquiry,
  initializeQuestionMap,
  patchInquiryDraft,
  recentInquiryContext,
} from "./inquiries";
import { addNode, deleteNode, migrateSession, useSessions, type Session } from "./session-store";
import {
  appendSketchStroke,
  applyCanvasPositions,
  captureCanvas,
  restoreCanvas,
} from "./canvas-edit";
import type { SketchCard } from "./editor-types";
import type { TeachingSketch } from "./teaching-sketch";
import type { ContentBlock, TutorOutput } from "./tutor-types";

function base(): Session {
  return {
    id: "s",
    goal: "Chemistry",
    restatedGoal: null,
    criteria: [],
    criteriaMet: [],
    createdAt: 1,
    updatedAt: 1,
    nodes: [],
    edges: [],
    counter: 0,
    pending: null,
    lastFeedback: null,
    wrap: null,
  };
}
function output(extra: Partial<TutorOutput> = {}): TutorOutput {
  return {
    restatedGoal: null,
    criteria: null,
    verdict: null,
    feedback: null,
    explanation: "An answer",
    visual: null,
    action: "ask",
    targetNodeId: "root",
    newNodes: null,
    edgeLabels: null,
    linkToId: null,
    question: null,
    criteriaMet: null,
    summary: null,
    nextInquiry: null,
    mapLinks: null,
    ...extra,
  };
}

describe("question-led inquiries", () => {
  it("creates only a root and first-question draft, with no preset branches or lesson", () => {
    const session = initializeQuestionMap(base(), "Why do molecules react?");
    expect(session.nodes.map((node) => node.id)).toEqual(["root"]);
    expect(session.inquiries?.[0]).toMatchObject({
      autoSend: true,
      turns: [],
      draft: { text: "Why do molecules react?", revision: 0 },
    });
    expect(session.activeInquiryId).toBe(session.inquiries?.[0]?.id);
    const [, generic] = createInquiry(session, "Another question");
    expect(generic.inquiries?.at(-1)?.autoSend).toBe(false);
  });

  it("preserves drafts until a successful completed turn and retains content blocks/checks", () => {
    const [id, session] = createInquiry(base(), "What is an enolate?", "root", [
      "asset-a",
      "asset-a",
    ]);
    const blocks = [
      { type: "text" as const, text: "An enolate is resonance stabilized." },
      { type: "example" as const, text: "Acetone can form an enolate." },
    ];
    expect(session.inquiries?.[0]?.draft.imageIds).toEqual(["asset-a"]);
    const next = commitInquiryTurn(session, id, {
      requestId: "request-1",
      question: "What is an enolate?",
      imageIds: ["asset-a"],
      draftRevision: 0,
      output: output({ blocks, check: "Where can its charge move?" }),
    });
    expect(next.inquiries?.[0]?.turns[0]).toMatchObject({
      id: "request-1",
      question: "What is an enolate?",
      imageIds: ["asset-a"],
      blocks,
      check: "Where can its charge move?",
    });
    expect(next.inquiries?.[0]?.draft).toEqual({ text: "", imageIds: [], revision: 1 });
    expect(next.cards?.[0]?.blocks).toEqual(blocks);
    expect(next.inquiries?.[0]?.turns[0]?.answer).toContain("Acetone can form an enolate.");
    expect(recentInquiryContext(next, id)).toContain("Acetone can form an enolate.");
    expect(next.pending).toBeNull();
    expect(next.freeAnswer).toBeNull();
    // A failed request does not call the commit helper, leaving the input state untouched.
    expect(session.inquiries?.[0]?.draft.text).toBe("What is an enolate?");
  });

  it("keeps a newer draft and its selected images when an earlier request finishes", () => {
    const [id, initial] = createInquiry(base(), "First", "root", ["asset-a"]);
    const edited = patchInquiryDraft(initial, id, { text: "Next question", imageIds: ["asset-b"] });
    const next = commitInquiryTurn(edited, id, {
      requestId: "first",
      question: "First",
      imageIds: ["asset-a"],
      draftRevision: 0,
      output: output(),
    });
    expect(next.inquiries?.[0]?.draft).toEqual({
      text: "Next question",
      imageIds: ["asset-b"],
      revision: 1,
    });
    expect(next.inquiries?.[0]?.turns).toHaveLength(1);
  });

  it("deduplicates completed requests and never resurrects a removed inquiry", () => {
    const [id, initial] = createInquiry(base(), "Question");
    const commit = {
      requestId: "same",
      question: "Question",
      imageIds: [],
      draftRevision: 0,
      output: output({
        concepts: [
          {
            label: "Molecules",
            detail: null,
            edgeLabel: "contains",
            parentId: "root",
            parentIndex: null,
          },
        ],
      }),
    };
    const next = commitInquiryTurn(initial, id, commit);
    expect(commitInquiryTurn(next, id, commit)).toBe(next);
    const deleted = { ...initial, inquiries: [], activeInquiryId: null };
    expect(commitInquiryTurn(deleted, id, commit)).toBe(deleted);
  });

  it("does not switch the active thread for a late response and preserves concept limits/deduplication", () => {
    const [firstId, first] = createInquiry(base(), "First");
    const [secondId, both] = createInquiry(first, "Second");
    const concepts = ["A", "B", "C", "D", "E", "F", "G"].map((label) => ({
      label,
      detail: null,
      edgeLabel: null,
      parentId: "root",
      parentIndex: null,
    }));
    const next = commitInquiryTurn(both, firstId, {
      requestId: "first",
      question: "First",
      imageIds: [],
      draftRevision: 0,
      output: output({ concepts }),
    });
    expect(next.activeInquiryId).toBe(secondId);
    expect(next.nodes).toHaveLength(7);
    const again = commitInquiryTurn(next, firstId, {
      requestId: "second",
      question: "A again",
      imageIds: [],
      draftRevision: 1,
      output: output({ concepts: [concepts[0]!] }),
    });
    expect(again.nodes).toHaveLength(7);
  });

  it("commits exact tutor-suggested cross-links without changing the concept hierarchy", () => {
    const [id, initial] = createInquiry(base(), "How are systems connected?");
    const next = commitInquiryTurn(initial, id, {
      requestId: "map-links",
      question: "How are systems connected?",
      imageIds: [],
      draftRevision: 0,
      output: output({
        concepts: [
          { label: "Vectors", edgeLabel: "includes", parentId: "root", parentIndex: null },
          {
            label: "Linear combinations",
            edgeLabel: "includes",
            parentId: "root",
            parentIndex: null,
          },
          {
            label: "Systems of equations",
            edgeLabel: "includes",
            parentId: "root",
            parentIndex: null,
          },
        ],
        mapLinks: [
          {
            sourceLabel: "Systems of equations",
            targetLabel: "Linear combinations",
            label: "solved by finding weights",
          },
          {
            sourceLabel: "Systems of equations",
            targetLabel: "linear combinations",
            label: "duplicate in reverse",
          },
          { sourceLabel: "Missing", targetLabel: "Vectors", label: "not guessed" },
        ],
      }),
    });
    expect(next.links).toHaveLength(1);
    expect(next.links?.[0]).toMatchObject({
      source: { kind: "concept" },
      target: { kind: "concept" },
      label: "solved by finding weights",
    });
    expect(next.edges.filter((edge) => edge.kind === "tree")).toHaveLength(3);
  });

  it("saves broader context and teaching steps while attaching the explanation to its topic", () => {
    const [id, initial] = createInquiry(base(), "What are amides?");
    const blocks: ContentBlock[] = [
      {
        type: "context",
        title: "Where amides fit",
        path: ["Chemistry", "Carbonyl compounds", "Carboxylic acid derivatives", "Amides"],
        text: "Start with the family: amides are one kind of carboxylic acid derivative.",
      },
      {
        type: "step",
        title: "Recognize the family",
        text: "Carbonyl compounds contain a carbon atom double-bonded to oxygen.",
        conceptLabel: "Carbonyl compounds",
      },
      {
        type: "step",
        title: "Find what makes an amide",
        text: "In an amide, the carbonyl carbon is also bonded to nitrogen.",
        conceptLabel: "Amides",
      },
    ];
    const next = commitInquiryTurn(initial, id, {
      requestId: "amides",
      question: "What are amides?",
      imageIds: [],
      draftRevision: 0,
      output: output({
        explanation: "Short fallback",
        blocks,
        concepts: [
          {
            label: "Carbonyl compounds",
            detail: "Contain a C=O group.",
            edgeLabel: "includes",
            parentId: "root",
            parentIndex: null,
          },
          {
            label: "Carboxylic acid derivatives",
            detail: "Related carbonyl families.",
            edgeLabel: "includes",
            parentId: null,
            parentIndex: 0,
          },
          {
            label: "Amides",
            detail: "Have nitrogen bonded to carbonyl carbon.",
            edgeLabel: "includes",
            parentId: null,
            parentIndex: 1,
          },
        ],
      }),
    });
    const turn = next.inquiries![0]!.turns[0]!;
    expect(turn.answer).toContain(
      "Chemistry → Carbonyl compounds → Carboxylic acid derivatives → Amides",
    );
    expect(turn.answer).toContain("Step 1: Recognize the family");
    expect(turn.answer).toContain("Step 2: Find what makes an amide");
    expect(turn.answer).not.toContain("Short fallback");
    expect(next.cards?.at(-1)?.blocks).toEqual(blocks);
    expect(next.cards?.at(-1)?.a).toBe(turn.answer);
    expect(next.cards?.at(-1)?.nodeId).toBe(next.nodes.find((node) => node.label === "Amides")?.id);
    expect(next.inquiries?.[0]?.anchorNodeId).toBe("root");
    const context = recentInquiryContext(next, id);
    expect(context).toContain("Where amides fit");
    expect(context).toContain("Step 2: Find what makes an amide");
    expect(context).toContain("the carbonyl carbon is also bonded to nitrogen");
  });

  it("derives follow-up context from saved teaching blocks even if the old answer is only a summary", () => {
    const [id, initial] = createInquiry(base(), "Amides?");
    const next = {
      ...initial,
      inquiries: initial.inquiries!.map((inquiry) => ({
        ...inquiry,
        turns: [
          {
            id: "saved",
            question: "Amides?",
            answer: "A short summary",
            check: null,
            imageIds: [],
            createdAt: 1,
            blocks: [
              {
                type: "context" as const,
                title: "Family",
                path: ["Carbonyl compounds", "Amides"],
                text: "Family context.",
              },
              {
                type: "step" as const,
                title: "Nitrogen connection",
                text: "Nitrogen bonds directly to carbonyl carbon.",
                conceptLabel: "Amides",
              },
            ],
          },
        ],
      })),
    };
    const context = recentInquiryContext(next, id);
    expect(context).toContain("Carbonyl compounds → Amides");
    expect(context).toContain("Step 1: Nitrogen connection");
    expect(context).toContain("Nitrogen bonds directly to carbonyl carbon.");
  });

  it("includes recent free questions and their tutor replies chronologically within the transport budget", () => {
    const [id, initial] = createInquiry(base(), "Question");
    let next = commitInquiryTurn(initial, id, {
      requestId: "a",
      question: "First question",
      imageIds: [],
      draftRevision: 0,
      output: output({ explanation: "First answer" }),
    });
    next = commitInquiryTurn(next, id, {
      requestId: "b",
      question: "Follow up",
      imageIds: [],
      draftRevision: 1,
      output: output({ explanation: "Second answer", check: "A check?" }),
    });
    const context = recentInquiryContext(next, id);
    expect(context).toContain("LEARNER: First question");
    expect(context).toContain("TUTOR: First answer");
    expect(context.indexOf("First question")).toBeLessThan(context.indexOf("Follow up"));
    expect(context).toContain("OPTIONAL CHECK: A check?");
    const long = commitInquiryTurn(next, id, {
      requestId: "c",
      question: "Long",
      imageIds: [],
      draftRevision: 2,
      output: output({ explanation: "x".repeat(15_000) }),
    });
    expect(recentInquiryContext(long, id).length).toBeLessThanOrEqual(12_000);
  });
});

function sketchRequest(conceptId: string) {
  const sketch: TeachingSketch = {
    id: "vector",
    schemaVersion: 1,
    title: "Moving two units right",
    viewBox: { width: 1000, height: 700 },
    linkedConceptIds: [conceptId],
    elements: [
      {
        id: "move-right",
        type: "arrow",
        tone: "ink",
        linkedConceptId: conceptId,
        x1: 100,
        y1: 500,
        x2: 600,
        y2: 500,
        strokeWidth: 5,
      },
    ],
    steps: [{ id: "reveal-right", lessonStepId: "step-right", elementIdsToReveal: ["move-right"] }],
  };
  return {
    requestId: "first-visual",
    question: "Explain vector components visually.",
    imageIds: [],
    draftRevision: null,
    requestAnchorId: conceptId,
    sketchAnchorId: conceptId,
    output: output({
      sketch,
      blocks: [
        {
          type: "step",
          id: "step-right",
          title: "Move right",
          text: "Start at zero and move two units along the x-axis.",
          conceptLabel: "Vectors",
        },
      ],
    }),
  };
}

function vectorInquiry() {
  const root = initializeQuestionMap(base(), "What is a vector?");
  const [conceptId, map] = addNode(root, "root", "Vectors");
  const [inquiryId, state] = createInquiry(map, "A draft I want to keep", conceptId);
  return { conceptId, inquiryId, state };
}

describe("teaching sketches in the map", () => {
  it("attaches a late reply to the original concept once and preserves another active inquiry", () => {
    const { conceptId, inquiryId, state } = vectorInquiry();
    const [laterId, switched] = createInquiry(state, "Another question", "root");
    const request = sketchRequest(conceptId);
    const next = commitInquiryTurn(switched, inquiryId, request);
    expect(next.activeInquiryId).toBe(laterId);
    expect(next.inquiries?.find((inquiry) => inquiry.id === inquiryId)?.draft.text).toBe(
      "A draft I want to keep",
    );
    expect(next.sketches).toHaveLength(1);
    expect(next.sketches?.[0]).toMatchObject({
      id: "teaching-first-visual",
      teaching: { inquiryId, conceptId, turnId: "first-visual", diagram: request.output.sketch },
    });
    expect(commitInquiryTurn(next, inquiryId, request)).toBe(next);
    expect(
      commitInquiryTurn(initializeQuestionMap(base(), "Another map"), inquiryId, request).sketches,
    ).toBeUndefined();
  });

  it("places an automatic sketch beside the topic created by its own lesson", () => {
    const { conceptId, inquiryId, state } = vectorInquiry();
    const request = sketchRequest(conceptId);
    const next = commitInquiryTurn(state, inquiryId, {
      ...request,
      sketchAnchorId: undefined,
      output: {
        ...request.output,
        blocks: [
          {
            type: "context",
            title: "Vector components",
            text: "Components describe motion.",
            path: ["Vectors", "Horizontal components"],
          },
          ...request.output.blocks!,
        ],
        concepts: [
          {
            label: "Horizontal components",
            detail: "Motion along the x-axis.",
            edgeLabel: "has",
            parentId: conceptId,
            parentIndex: null,
          },
        ],
      },
    });
    const topic = next.nodes.find((node) => node.label === "Horizontal components")!;
    expect(next.sketches?.[0]?.teaching?.conceptId).toBe(topic.id);
    expect(next.cards?.at(-1)?.nodeId).toBe(topic.id);
    expect(next.inquiries?.find((inquiry) => inquiry.id === inquiryId)?.anchorNodeId).toBe(
      conceptId,
    );
  });

  it("retains a successful lesson when its sketch fails or the requested concept disappears", () => {
    const { conceptId, inquiryId, state } = vectorInquiry();
    const request = sketchRequest(conceptId);
    const original = request.output.sketch!;
    const invalid = commitInquiryTurn(state, inquiryId, {
      ...request,
      output: {
        ...request.output,
        sketch: {
          ...original,
          steps: [{ ...original.steps[0]!, lessonStepId: "missing" }],
        },
      },
    });
    const removed = deleteNode(state, conceptId);
    const late = commitInquiryTurn(removed, inquiryId, request);
    expect(invalid.inquiries?.at(-1)?.turns[0]).toMatchObject({
      answer: expect.stringContaining("Start at zero"),
      sketchError: "invalid",
    });
    expect(late.inquiries?.at(-1)?.turns[0]).toMatchObject({
      answer: expect.stringContaining("Start at zero"),
      sketchError: "unavailable",
    });
    expect(late.nodes).toEqual(removed.nodes);
    expect(invalid.sketches ?? []).toEqual([]);
    expect(late.sketches ?? []).toEqual([]);
  });

  it("places new versions in open space and preserves independent annotations through undo", () => {
    const { conceptId, inquiryId, state } = vectorInquiry();
    const concept = state.nodes.find((node) => node.id === conceptId)!;
    const blocker: SketchCard = {
      id: "manual",
      x: concept.x + 140,
      y: concept.y - 270,
      width: 300,
      height: 290,
      strokes: [],
    };
    const before = { ...state, sketches: [blocker] };
    const request = sketchRequest(conceptId);
    const first = commitInquiryTurn(before, inquiryId, request);
    const firstCard = first.sketches!.at(-1)!;
    const stroke = {
      color: "#33302e",
      points: [
        { x: 16, y: 24 },
        { x: 45, y: 60 },
      ],
    };
    const drawn = appendSketchStroke(first, firstCard.id, stroke);
    const second = commitInquiryTurn(drawn, inquiryId, { ...request, requestId: "second-visual" });
    const secondCard = second.sketches!.at(-1)!;
    function overlaps(a: SketchCard, b: SketchCard) {
      return (
        a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
      );
    }
    expect(overlaps(blocker, firstCard)).toBe(false);
    expect(overlaps(blocker, secondCard)).toBe(false);
    expect(overlaps(firstCard, secondCard)).toBe(false);
    expect(second.sketches?.find((card) => card.id === firstCard.id)?.strokes).toEqual([stroke]);
    expect(secondCard.strokes).toEqual([]);
    const undo = restoreCanvas(second, captureCanvas(drawn));
    expect(undo.sketches).toEqual(drawn.sketches);
    expect(undo.inquiries?.at(-1)?.turns).toHaveLength(2);
    const moved = applyCanvasPositions(undo, [
      { ref: { kind: "sketch", id: firstCard.id }, position: { x: 800, y: -600 } },
    ]);
    expect(moved.sketches?.find((card) => card.id === firstCard.id)).toMatchObject({
      x: 800,
      y: -600,
      teaching: firstCard.teaching,
      strokes: [stroke],
    });
    expect(recentInquiryContext(second, inquiryId)).not.toContain("move-right");
  });

  it("loads and migrates the saved drawing, strips orphan links and preserves strokes on invalid data", async () => {
    const { conceptId, inquiryId, state } = vectorInquiry();
    const ready = commitInquiryTurn(state, inquiryId, sketchRequest(conceptId));
    const card = ready.sketches![0]!;
    const stroke = {
      color: "#33302e",
      points: [
        { x: 12, y: 8 },
        { x: 24, y: 16 },
      ],
    };
    const saved = { ...appendSketchStroke(ready, card.id, stroke), autoSketch: true };
    const previous = useSessions.getState().sessions;
    const previousStorage = useSessions.persist.getOptions().storage;
    const storage = new Map<string, string>();
    useSessions.persist.setOptions({
      storage: createJSONStorage(() => ({
        getItem: (key) => storage.get(key) ?? null,
        setItem: (key, value) => void storage.set(key, value),
        removeItem: (key) => void storage.delete(key),
      })),
    });
    try {
      storage.set(
        "socratic-mindmap",
        JSON.stringify({ state: { sessions: { [saved.id]: saved } }, version: 2 }),
      );
      await useSessions.persist.rehydrate();
      const reloaded = useSessions.getState().sessions[saved.id]!;
      expect(reloaded.sketches).toEqual(saved.sketches);
      expect(reloaded.autoSketch).toBe(true);
      expect(JSON.parse(storage.get("socratic-mindmap")!).version).toBe(3);
      const detached = deleteNode(reloaded, conceptId).sketches![0]!;
      expect(detached.teaching).toMatchObject({
        conceptId: null,
        diagram: { linkedConceptIds: [], elements: [{ linkedConceptId: null }] },
      });
      expect(detached.strokes).toEqual([stroke]);
      const orphan = migrateSession({
        ...reloaded,
        nodes: reloaded.nodes.filter((node) => node.id !== conceptId),
      });
      expect(orphan.sketches?.[0]).toEqual(detached);
      const corrupt = {
        ...reloaded,
        sketches: [
          {
            ...reloaded.sketches![0]!,
            teaching: {
              ...card.teaching!,
              diagram: { ...card.teaching!.diagram, schemaVersion: 50 },
            },
          },
        ],
      } as unknown as Session;
      storage.set(
        "socratic-mindmap",
        JSON.stringify({ state: { sessions: { [saved.id]: corrupt } }, version: 3 }),
      );
      await useSessions.persist.rehydrate();
      expect(useSessions.getState().sessions[saved.id]?.sketches?.[0]).toMatchObject({
        strokes: [stroke],
      });
      expect(useSessions.getState().sessions[saved.id]?.sketches?.[0]?.teaching).toBeUndefined();
    } finally {
      useSessions.setState({ sessions: previous });
      await useSessions.persist.clearStorage();
      useSessions.persist.setOptions({ storage: previousStorage });
    }
  });
});
