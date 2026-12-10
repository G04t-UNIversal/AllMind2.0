import { describe, it, expect } from "vitest";
import {
  applyTutor,
  continueWithGoal,
  endFocus,
  migrateSession,
  mapSummary,
  startFocus,
  type Session,
} from "./session-store";
import type { TutorOutput } from "./tutor-types";

const base = (): Session => ({
  id: "s",
  goal: "g",
  restatedGoal: null,
  criteria: ["a", "b"],
  criteriaMet: [],
  createdAt: 0,
  updatedAt: 0,
  counter: 1,
  nodes: [
    {
      id: "root",
      label: "g",
      kind: "root",
      status: "active",
      x: 0,
      y: 0,
      parentId: null,
      questions: [],
    },
    {
      id: "n1",
      label: "x",
      kind: "trunk",
      status: "active",
      x: 0,
      y: -240,
      parentId: "root",
      questions: [{ q: "why?", a: "because" }],
    },
  ],
  edges: [],
  pending: null,
  lastFeedback: null,
  wrap: null,
});
const out = (o: Partial<TutorOutput>): TutorOutput => ({
  restatedGoal: null,
  criteria: null,
  verdict: null,
  feedback: null,
  explanation: null,
  visual: null,
  edgeLabels: null,
  action: "ask",
  targetNodeId: null,
  newNodes: null,
  linkToId: null,
  question: null,
  criteriaMet: null,
  summary: null,
  nextInquiry: null,
  ...o,
});

describe("applyTutor", () => {
  it("wrap_up ends the session with no pending question", () => {
    const s = applyTutor(base(), out({ action: "wrap_up", summary: "done", question: "more?" }), {
      mode: "answer",
      activeNodeId: "n1",
    });
    expect(s.pending).toBeNull();
    expect(s.wrap?.summary).toBe("done");
  });
  it("incorrect answer marks node for review and asks again", () => {
    const s = applyTutor(
      base(),
      out({ verdict: "incorrect", question: "simpler?", targetNodeId: "n1" }),
      { mode: "answer", activeNodeId: "n1" },
    );
    expect(s.nodes.find((n) => n.id === "n1")?.status).toBe("review");
    expect(s.pending?.nodeId).toBe("n1");
  });
  it("prerequisite creates a backward node holding the question", () => {
    const s = applyTutor(
      base(),
      out({ action: "add_prerequisite", newNodes: ["Basics"], targetNodeId: "n1", question: "q" }),
      { mode: "answer", activeNodeId: "n1" },
    );
    const p = s.nodes.find((n) => n.kind === "prereq");
    expect(p?.label).toBe("Basics");
    expect(s.pending?.nodeId).toBe(p?.id);
  });
  it("start proposals become ghost trunk branches", () => {
    const s = applyTutor(
      base(),
      out({ action: "propose_branches", newNodes: ["A", "B"], targetNodeId: "root" }),
      { mode: "start" },
    );
    expect(s.nodes.filter((n) => n.ghost).length).toBe(2);
  });
  it("new branches carry their relationship label", () => {
    const s = applyTutor(
      base(),
      out({
        action: "propose_branches",
        newNodes: ["A"],
        edgeLabels: ["type of"],
        targetNodeId: "n1",
        question: "q",
      }),
      { mode: "next" },
    );
    const a = s.nodes.find((n) => n.label === "A")!;
    expect(s.edges.find((e) => e.target === a.id)?.label).toBe("type of");
  });
  it("explanation and visual attach to the node being asked about", () => {
    const v = {
      kind: "formula" as const,
      title: "t",
      tex: "x",
      query: null,
      points: null,
      xLabel: null,
      yLabel: null,
    };
    const s = applyTutor(
      base(),
      out({ explanation: "because", visual: v, targetNodeId: "n1", question: "q" }),
      { mode: "next" },
    );
    expect(s.nodes.find((n) => n.id === "n1")?.explanation).toBe("because");
    expect(s.pending?.visual?.tex).toBe("x");
  });
  it("finishing a goal keeps the same subject map and records the past session", () => {
    const started = startFocus(base(), "first", 1);
    const done = applyTutor(started, out({ action: "wrap_up", summary: "done" }), {
      mode: "answer",
      activeNodeId: "n1",
    });
    const s = continueWithGoal(done, "deeper");
    expect(s.nodes.length).toBe(2);
    expect(s.goal).toBe("g");
    expect(s.focus?.goal).toBe("deeper");
    expect(s.wrap).toBeNull();
    expect(s.history?.[0]?.summary).toBe("done");
  });
});

describe("v4 subject maps and focus sessions", () => {
  it("starting a focus keeps the subject and clears old criteria", () => {
    const s = startFocus(base(), "Determinants", 5);
    expect(s.goal).toBe("g");
    expect(s.focus?.goal).toBe("Determinants");
    expect(s.criteria).toEqual([]);
  });
  it("ending a focus records the branches grown during it", () => {
    let s = startFocus(base(), "Determinants", 5);
    s = applyTutor(
      s,
      out({
        action: "ask",
        concepts: [{ label: "Cofactor", edgeLabel: "method", parentId: "n1", parentIndex: null }],
      }),
      { mode: "answer", activeNodeId: "n1" },
    );
    s = endFocus(s, "learned it");
    expect(s.focus).toBeNull();
    expect(s.history?.[0]?.goal).toBe("Determinants");
    expect(s.history?.[0]?.nodeIds).toContain("n2");
    expect(s.history?.[0]?.nodeIds).not.toContain("n1");
  });
  it("old maps migrate: their goal becomes the first session", () => {
    const old = { ...base(), pastGoals: [{ goal: "earlier", summary: "x" }] };
    const s = migrateSession(old);
    expect(s.history?.[0]?.goal).toBe("earlier");
    expect(s.focus).toBeNull();
    expect(s.history?.some((item) => item.goal === "g")).toBe(true);
  });
});

describe("question-led storage migration", () => {
  it("keeps sketch strokes and initializes sketchpads for older maps", () => {
    const old = base();
    const sketch = {
      id: "sketch-one",
      x: 24,
      y: 36,
      width: 320,
      height: 260,
      strokes: [{ color: "#b85c45", points: [{ x: 2, y: 3 }] }],
    };
    expect(migrateSession({ ...old, sketches: [sketch] }).sketches).toEqual([sketch]);
    const withoutSketches = { ...old };
    delete withoutSketches.sketches;
    expect(migrateSession(withoutSketches).sketches).toEqual([]);
  });

  it("adds editor defaults even when old history already exists and preserves the canvas", () => {
    const old = {
      ...base(),
      history: [],
      intake: { level: "some" as const, purpose: "Exam", focus: "Geometry" },
      sources: [{ name: "Notes", pages: 3 }],
      outline: "Chapter one",
    };
    const migrated = migrateSession(old);
    expect(migrated.nodes).toEqual(old.nodes);
    expect(migrated.edges).toEqual(old.edges);
    expect(migrated.intake).toEqual(old.intake);
    expect(migrated.sources).toEqual(old.sources);
    expect(migrated.outline).toBe(old.outline);
    expect(migrated).toMatchObject({
      inquiries: [],
      activeInquiryId: null,
      images: [],
      sketches: [],
      links: [],
    });
    expect(migrateSession(migrated)).toEqual(migrated);
  });

  it("archives a focus once and imports actual question exchanges by timestamp without auto-sending", () => {
    const old = {
      ...base(),
      history: [{ goal: "Earlier", summary: "Kept", nodeIds: [] }],
      focus: { goal: "Current", startedAt: 10, startCounter: 0 },
      pending: { nodeId: "n1", question: "An unfinished check?" },
      cards: [
        {
          id: "c2",
          kind: "ask" as const,
          nodeId: "n1",
          q: "Second?",
          a: "Second answer",
          createdAt: 20,
          placed: { x: 300, y: 200 },
        },
        {
          id: "c1",
          kind: "ask" as const,
          nodeId: "n1",
          q: "First?",
          a: "First answer",
          createdAt: 10,
        },
      ],
    };
    const migrated = migrateSession(old);
    expect(migrated.history?.map((item) => item.goal)).toEqual(["Earlier", "Current"]);
    expect(migrated.cards).toEqual(old.cards);
    expect(migrated.inquiries?.[0]?.turns.map((turn) => turn.question)).toEqual([
      "First?",
      "Second?",
    ]);
    expect(migrated.inquiries?.[0]?.draft).toEqual({ text: "", imageIds: [], revision: 0 });
    expect(migrated).toMatchObject({
      activeInquiryId: null,
      pending: null,
      freeAnswer: null,
      focus: null,
    });
    expect(migrated.inquiries?.[0]?.autoSend).toBe(false);
    expect(migrateSession(migrated)).toEqual(migrated);
  });

  it("preserves older free-answer content even when the card shelf did not yet exist", () => {
    const old = { ...base(), history: [], freeAnswer: { q: "Why?", a: "Because", nodeId: "n1" } };
    expect(migrateSession(old).inquiries?.[0]?.turns[0]).toMatchObject({
      question: "Why?",
      answer: "Because",
    });
  });
});

describe("v3 concepts and free questions", () => {
  it("answer turn adds concept branches (nested) instead of learner words", () => {
    const s = applyTutor(
      base(),
      out({
        verdict: "correct",
        targetNodeId: "n1",
        concepts: [
          { label: "Lewis", edgeLabel: "type of", parentId: "n1", parentIndex: null },
          {
            label: "electron-pair acceptor",
            edgeLabel: "defined as",
            parentId: null,
            parentIndex: 0,
          },
        ],
      }),
      { mode: "answer", activeNodeId: "n1" },
    );
    const lewis = s.nodes.find((n) => n.label === "Lewis");
    expect(lewis?.parentId).toBe("n1");
    expect(s.nodes.find((n) => n.label === "electron-pair acceptor")?.parentId).toBe(lewis?.id);
    expect(s.nodes.some((n) => n.kind === "answer")).toBe(false);
  });
  it("free question keeps the pending tutor question and stores the answer", () => {
    const b = { ...base(), pending: { nodeId: "n1", question: "why?" } };
    const s = applyTutor(
      b,
      out({
        explanation: "Because X.",
        concepts: [{ label: "Y", edgeLabel: null, parentId: "root", parentIndex: null }],
      }),
      { mode: "ask", activeNodeId: "n1", question: "what is X?" },
    );
    expect(s.pending?.question).toBe("why?");
    expect(s.freeAnswer?.a).toBe("Because X.");
    expect(s.nodes.find((n) => n.label === "Y")?.parentId).toBe("root");
  });
});

describe("v5 no duplicate branches, informative leaves, cards", () => {
  it("a concept named like its parent is never added as its child", () => {
    const b = base();
    b.nodes[1] = { ...b.nodes[1]!, label: "Interference" };
    const s = applyTutor(
      b,
      out({
        concepts: [
          { label: "interference", edgeLabel: "shapes", parentId: "n1", parentIndex: null },
        ],
      }),
      { mode: "session", activeNodeId: "n1" },
    );
    expect(s.nodes.filter((n) => n.label.toLowerCase() === "interference").length).toBe(1);
    expect(s.nodes.length).toBe(2);
  });
  it("a concept matching any ancestor (not just the parent) is rejected, its details go under the ancestor", () => {
    const b = base();
    b.nodes[1] = { ...b.nodes[1]!, label: "Interference" };
    const s = applyTutor(
      b,
      out({
        concepts: [
          { label: "Phase", edgeLabel: null, parentId: "n1", parentIndex: null },
          { label: "Interferences", edgeLabel: null, parentId: null, parentIndex: 0 },
        ],
      }),
      { mode: "answer", activeNodeId: "n1" },
    );
    expect(s.nodes.filter((n) => /interference/i.test(n.label)).length).toBe(1);
  });
  it("proposed branches skip labels equal to the target's ancestors", () => {
    const b = base();
    b.nodes[1] = { ...b.nodes[1]!, label: "Interference" };
    const s = applyTutor(
      b,
      out({ action: "propose_branches", newNodes: ["Interference", "Phase"], targetNodeId: "n1" }),
      { mode: "next" },
    );
    expect(s.nodes.map((n) => n.label)).toEqual(["g", "Interference", "Phase"]);
  });
  it("lower-level concepts keep their informative detail sentence", () => {
    const s = applyTutor(
      base(),
      out({
        concepts: [
          {
            label: "Lewis acid",
            detail: "Accepts an electron pair, e.g. BF3.",
            edgeLabel: "type of",
            parentId: "n1",
            parentIndex: null,
          },
        ],
      }),
      { mode: "answer", activeNodeId: "n1" },
    );
    expect(s.nodes.find((n) => n.label === "Lewis acid")?.detail).toBe(
      "Accepts an electron pair, e.g. BF3.",
    );
  });
  it("every exchange is saved as a card (answer and free question)", () => {
    let s = applyTutor(
      base(),
      out({ verdict: "correct", feedback: "Nice.", explanation: "More." }),
      { mode: "answer", activeNodeId: "n1", question: "why?", answer: "because" },
    );
    s = applyTutor(s, out({ explanation: "X is Y." }), {
      mode: "ask",
      activeNodeId: "n1",
      question: "what is X?",
    });
    expect(s.cards?.map((c) => c.kind)).toEqual(["answer", "ask"]);
    expect(s.cards?.[0]?.you).toBe("because");
    expect(s.cards?.[1]?.a).toBe("X is Y.");
  });
});

describe("keeping the map essential", () => {
  const c = (label: string, parentIndex: number | null = null, detail: string | null = "d") => ({
    label,
    detail,
    edgeLabel: null,
    parentId: "n1",
    parentIndex,
  });
  it("an answer turn adds at most 2 new nodes", () => {
    const s = applyTutor(base(), out({ concepts: [c("A"), c("B"), c("C"), c("D")] }), {
      mode: "answer",
      activeNodeId: "n1",
    });
    expect(s.nodes.length).toBe(4);
  });
  it("an analogy is one node, refreshed in place, with nothing under it", () => {
    let s = applyTutor(
      base(),
      out({ concepts: [c("Analogy: delivery truck"), c("Fuel weight", 0)] }),
      { mode: "answer", activeNodeId: "n1" },
    );
    s = applyTutor(s, out({ concepts: [c("analogy - route planning", null, "new map")] }), {
      mode: "answer",
      activeNodeId: "n1",
    });
    const kids = s.nodes.filter((n) => n.parentId === "n1");
    expect(kids.map((n) => n.label)).toEqual(["Analogy: route planning"]);
    expect(kids[0]!.detail).toBe("new map");
  });
  it("repeating a concept refines its summary instead of adding a node", () => {
    let s = applyTutor(base(), out({ concepts: [c("Cost", null, "old")] }), {
      mode: "answer",
      activeNodeId: "n1",
    });
    s = applyTutor(s, out({ concepts: [c("Cost", null, "better")] }), {
      mode: "answer",
      activeNodeId: "n1",
    });
    expect(s.nodes.filter((n) => n.label === "Cost").map((n) => n.detail)).toEqual(["better"]);
  });
  it("new sibling cards don't land on top of each other", () => {
    const s = applyTutor(base(), out({ concepts: [c("P"), c("Q"), c("R")] }), {
      mode: "ask",
      activeNodeId: "n1",
    });
    const [a, b2, d] = s.nodes.filter((n) => n.parentId === "n1");
    for (const [p, q] of [
      [a!, b2!],
      [a!, d!],
      [b2!, d!],
    ] as const)
      expect(Math.abs(p.x - q.x) > 200 || Math.abs(p.y - q.y) > 100).toBe(true);
  });
});

describe("question context and map hierarchy", () => {
  it("builds a bounded broader-to-narrower inquiry hierarchy without adding a learning route", () => {
    const labels = [
      "Carbonyl compounds",
      "Carboxylic acid derivatives",
      "Amides",
      "Amide group",
      "Resonance",
      "Peptide bonds",
      "Extra topic",
    ];
    const s = applyTutor(
      base(),
      out({
        concepts: labels.map((label, index) => ({
          label,
          detail: `Explained ${label}.`,
          edgeLabel: "includes",
          parentId: index === 0 ? "root" : null,
          parentIndex: index === 0 ? null : index - 1,
        })),
      }),
      { mode: "inquiry", activeNodeId: "root", question: "What are amides?" },
    );
    expect(s.nodes).toHaveLength(8);
    expect(s.nodes.some((node) => node.label === "Extra topic")).toBe(false);
    const hierarchy = labels
      .slice(0, 6)
      .map((label) => s.nodes.find((node) => node.label === label)!);
    expect(hierarchy[0]?.parentId).toBe("root");
    hierarchy.slice(1).forEach((node, index) => expect(node.parentId).toBe(hierarchy[index]?.id));
    expect(s.pending).toBeNull();
    expect(s.focus).toBeUndefined();
  });

  it("reuses an existing topic in a new context path without moving or reparenting the learner's card", () => {
    const b = base();
    b.counter = 2;
    b.nodes[1] = { ...b.nodes[1]!, label: "Carbonyl compounds", x: 111, y: 222 };
    const amide = { ...b.nodes[1]!, id: "n2", label: "Amide", parentId: "root", x: 700, y: 800 };
    b.nodes.push(amide);
    b.edges = [
      { id: "original", source: "root", target: amide.id, kind: "tree", label: "learner link" },
    ];
    const s = applyTutor(
      b,
      out({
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
            detail: "A carbonyl family.",
            edgeLabel: "includes",
            parentId: null,
            parentIndex: 0,
          },
          {
            label: "Amides",
            detail: "Nitrogen is bonded to carbonyl carbon.",
            edgeLabel: "includes",
            parentId: null,
            parentIndex: 1,
          },
          {
            label: "Amide resonance",
            detail: "Electron sharing stabilizes the group.",
            edgeLabel: "explained by",
            parentId: null,
            parentIndex: 2,
          },
        ],
      }),
      { mode: "inquiry", activeNodeId: "root" },
    );
    const family = s.nodes.find((node) => node.label === "Carboxylic acid derivatives")!;
    expect(family.parentId).toBe("n1");
    expect(s.nodes.filter((node) => /^amides?$/i.test(node.label))).toHaveLength(1);
    expect(s.nodes.find((node) => node.id === "n2")).toMatchObject({
      parentId: "root",
      x: 700,
      y: 800,
      label: "Amide",
    });
    expect(s.nodes.find((node) => node.label === "Amide resonance")?.parentId).toBe("n2");
    expect(s.edges).toContainEqual(b.edges[0]);
    expect(s.edges).toContainEqual(
      expect.objectContaining({ source: family.id, target: "n2", kind: "link", label: "includes" }),
    );
  });

  it("only resolves parentIndex references to earlier entries", () => {
    const s = applyTutor(
      base(),
      out({
        concepts: [
          { label: "A", detail: null, edgeLabel: null, parentId: "root", parentIndex: 1 },
          { label: "B", detail: null, edgeLabel: null, parentId: null, parentIndex: 0 },
          { label: "C", detail: null, edgeLabel: null, parentId: "n1", parentIndex: 2 },
        ],
      }),
      { mode: "inquiry", activeNodeId: "root" },
    );
    const a = s.nodes.find((node) => node.label === "A")!;
    expect(a.parentId).toBe("root");
    expect(s.nodes.find((node) => node.label === "B")?.parentId).toBe(a.id);
    expect(s.nodes.find((node) => node.label === "C")?.parentId).toBe("n1");
  });

  it("describes saved hierarchy, details, and concept relationships without including unselected pictures", () => {
    const b = base();
    b.nodes[1] = { ...b.nodes[1]!, label: "Amides", detail: "A carbonyl family." };
    b.edges = [{ id: "tree", source: "root", target: "n1", kind: "tree", label: "includes" }];
    b.links = [
      {
        id: "concept-link",
        source: { kind: "concept", id: "n1" },
        target: { kind: "concept", id: "root" },
        label: "belongs to",
      },
      {
        id: "image-link",
        source: { kind: "image", id: "private-image" },
        target: { kind: "concept", id: "n1" },
        label: "Private caption",
      },
    ];
    const summary = mapSummary(b);
    expect(summary).toContain("parent ID | summary");
    expect(summary).toContain("n1 | Amides | trunk | active | root | A carbonyl family.");
    expect(summary).toContain("tree: root -> n1 | includes");
    expect(summary).toContain("link: n1 -> root | belongs to");
    expect(summary).not.toContain("private-image");
    expect(summary).not.toContain("Private caption");
  });
});
