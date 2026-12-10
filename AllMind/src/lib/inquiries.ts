import type { Inquiry, InquiryTurn } from "./editor-types";
import { addTeachingSketch, connectItems, type SketchMeasurements } from "./canvas-edit";
import type { ContentBlock, TutorOutput } from "./tutor-types";
import { applyTutor, detachMissingSketchConcepts, type Session } from "./session-store";
import { sketchReferencesResolve, teachingSketchSchema } from "./teaching-sketch";

function unique(values: string[]) {
  return [...new Set(values.filter(Boolean))];
}

function ensureRoot(s: Session, label = s.goal): Session {
  if (s.nodes.some((node) => node.kind === "root" || node.id === "root")) return s;
  return {
    ...s,
    nodes: [
      {
        id: "root",
        label,
        kind: "root",
        status: "active",
        x: 0,
        y: 0,
        parentId: null,
        questions: [],
      },
      ...s.nodes,
    ],
  };
}

export function createInquiry(
  s: Session,
  text = "",
  anchor = "root",
  imageIds: string[] = [],
): [string, Session] {
  const ready = ensureRoot(s);
  const root = ready.nodes.find((node) => node.kind === "root" || node.id === "root")!;
  const id = `inquiry-${crypto.randomUUID()}`;
  const inquiry: Inquiry = {
    id,
    title: text.trim().slice(0, 100) || "New question",
    anchorNodeId: ready.nodes.some((node) => node.id === anchor) ? anchor : root.id,
    createdAt: Date.now(),
    turns: [],
    draft: { text, imageIds: unique(imageIds), revision: 0 },
    autoSend: false,
  };
  return [
    id,
    {
      ...ready,
      inquiries: [...(ready.inquiries ?? []), inquiry],
      activeInquiryId: id,
      pending: null,
      freeAnswer: null,
      focus: null,
      wrap: null,
      lastFeedback: null,
    },
  ];
}

export function initializeQuestionMap(s: Session, question: string): Session {
  const [id, next] = createInquiry(s, question);
  return {
    ...next,
    inquiries: next.inquiries!.map((inquiry) =>
      inquiry.id === id ? { ...inquiry, autoSend: true } : inquiry,
    ),
  };
}

export function patchInquiryDraft(
  s: Session,
  id: string,
  patch: { text?: string; imageIds?: string[] },
): Session {
  const inquiry = s.inquiries?.find((item) => item.id === id);
  if (!inquiry) return s;
  return {
    ...s,
    inquiries: s.inquiries!.map((item) =>
      item.id === id
        ? {
            ...item,
            draft: {
              text: patch.text ?? item.draft.text,
              imageIds: patch.imageIds === undefined ? item.draft.imageIds : unique(patch.imageIds),
              revision: item.draft.revision + 1,
            },
          }
        : item,
    ),
  };
}

export interface InquiryCommit {
  requestId: string;
  question: string;
  /** IndexedDB asset IDs, independent of their placements on the canvas. */
  imageIds: string[];
  /** null means the request was sent independently of the inquiry's draft. */
  draftRevision: number | null;
  /** The concept sent to the tutor before the asynchronous request started. */
  requestAnchorId?: string | undefined;
  /** An explicit visual explanation stays with this concept even if a topic card is added. */
  sketchAnchorId?: string | undefined;
  sketchMeasurements?: SketchMeasurements | undefined;
  output: TutorOutput;
}

function responseBlocks(output: TutorOutput): ContentBlock[] {
  if (output.blocks?.length) return output.blocks;
  const blocks: ContentBlock[] = [];
  const text = output.explanation ?? output.feedback;
  if (text) blocks.push({ type: "text", text });
  if (output.visual) blocks.push({ type: "visual", visual: output.visual });
  return blocks;
}

/** Preserve the teaching sequence in saved notes and future inquiry context. */
function explanationText(blocks: ContentBlock[]): string {
  let step = 0;
  return blocks
    .flatMap((block) => {
      if (block.type === "context")
        return [[block.title, block.path.join(" → "), block.text].filter(Boolean).join("\n")];
      if (block.type === "step") return [`Step ${++step}: ${block.title}\n${block.text}`];
      return "text" in block ? [block.text] : [];
    })
    .join("\n\n");
}

function addTutorMapLinks(s: Session, suggestions: TutorOutput["mapLinks"]): Session {
  return (suggestions ?? []).slice(0, 4).reduce((current, suggestion) => {
    const exact = (label: string) =>
      current.nodes.find(
        (node) =>
          node.kind !== "answer" &&
          !node.ghost &&
          node.label.trim().toLocaleLowerCase() === label.trim().toLocaleLowerCase(),
      );
    const source = exact(suggestion.sourceLabel);
    const target = exact(suggestion.targetLabel);
    const label = suggestion.label.trim().slice(0, 80);
    if (!source || !target || source.id === target.id || !label) return current;
    const duplicate = (current.links ?? []).some(
      (link) =>
        link.source.kind === "concept" &&
        link.target.kind === "concept" &&
        ((link.source.id === source.id && link.target.id === target.id) ||
          (link.source.id === target.id && link.target.id === source.id)),
    );
    const hierarchyPair = current.edges.some(
      (edge) =>
        (edge.source === source.id && edge.target === target.id) ||
        (edge.source === target.id && edge.target === source.id),
    );
    return duplicate || hierarchyPair
      ? current
      : connectItems(
          current,
          { kind: "concept", id: source.id },
          { kind: "concept", id: target.id },
          label,
        );
  }, s);
}

/** Commit only a completed, validated server result; a failed request never calls this helper. */
export function commitInquiryTurn(s: Session, id: string, commit: InquiryCommit): Session {
  const inquiry = s.inquiries?.find((item) => item.id === id);
  if (
    !inquiry ||
    !commit.requestId.trim() ||
    s.inquiries?.some((item) => item.turns.some((turn) => turn.id === commit.requestId))
  )
    return s;
  const ready = ensureRoot(s);
  const inquiryAnchor = ready.nodes.some((node) => node.id === inquiry.anchorNodeId)
    ? inquiry.anchorNodeId!
    : ready.nodes.find((node) => node.kind === "root" || node.id === "root")!.id;
  const requestAnchor = commit.sketchAnchorId ?? commit.requestAnchorId;
  const originExists = !requestAnchor || ready.nodes.some((node) => node.id === requestAnchor);
  const anchor = originExists ? (requestAnchor ?? inquiryAnchor) : inquiryAnchor;
  const blocks = responseBlocks(commit.output);
  const answer =
    explanationText(blocks) || commit.output.explanation || commit.output.feedback || "";
  // A removed origin can still have a saved text reply, but it must not grow another branch.
  const applied = originExists
    ? addTutorMapLinks(
        applyTutor(
          ready,
          { ...commit.output, explanation: answer, blocks },
          { mode: "inquiry", activeNodeId: anchor, question: commit.question },
        ),
        commit.output.mapLinks,
      )
    : ready;
  let withSketch = applied;
  let sketchError = commit.output.sketchError;
  if (commit.output.sketch) {
    const parsed = teachingSketchSchema.safeParse(commit.output.sketch);
    if (!originExists) sketchError = "unavailable";
    else if (!parsed.success) sketchError = "invalid";
    else {
      // A concept other than the origin may have been removed since the reply was requested.
      const conceptIds = new Set(ready.nodes.map((node) => node.id));
      const diagram = detachMissingSketchConcepts(parsed.data, conceptIds);
      const stepIds = blocks.flatMap((block) =>
        block.type === "step" && block.id ? [block.id] : [],
      );
      if (!sketchReferencesResolve(diagram, stepIds, conceptIds)) sketchError = "invalid";
      else {
        withSketch = addTeachingSketch(
          applied,
          {
            diagram,
            turnId: commit.requestId,
            inquiryId: id,
            conceptId: commit.sketchAnchorId ?? applied.freeAnswer?.nodeId ?? anchor,
          },
          commit.sketchMeasurements,
        );
        sketchError = withSketch === applied ? "unavailable" : undefined;
      }
    }
  }
  const turn: InquiryTurn = {
    id: commit.requestId,
    question: commit.question,
    answer,
    blocks,
    check: commit.output.check ?? null,
    imageIds: unique(commit.imageIds),
    createdAt: Date.now(),
    ...(sketchError ? { sketchError } : {}),
  };
  return {
    ...withSketch,
    inquiries: withSketch.inquiries!.map((item) =>
      item.id === id
        ? {
            ...item,
            title:
              item.turns.length === 0
                ? commit.question.trim().slice(0, 100) || item.title
                : item.title,
            anchorNodeId: inquiryAnchor,
            turns: [...item.turns, turn],
            autoSend: false,
            draft:
              item.draft.revision === commit.draftRevision
                ? { text: "", imageIds: [], revision: item.draft.revision + 1 }
                : item.draft,
          }
        : item,
    ),
    pending: null,
    freeAnswer: null,
    focus: null,
    wrap: null,
    lastFeedback: null,
    restatedGoal: null,
    criteria: [],
    criteriaMet: [],
  };
}

/** Keep the newest whole exchanges, in their real chronological order. */
export function recentInquiryContext(s: Session, id: string): string {
  const inquiry = s.inquiries?.find((item) => item.id === id);
  if (!inquiry) return "";
  const turns = inquiry.turns
    .map((turn, index) => ({ turn, index }))
    .sort((a, b) => a.turn.createdAt - b.turn.createdAt || a.index - b.index);
  const chunks: string[] = [];
  let length = 0;
  for (let i = turns.length - 1; i >= 0; i--) {
    const { turn } = turns[i]!;
    let chunk = [
      turn.question ? `LEARNER: ${turn.question}` : "",
      turn.imageIds.length ? `[${turn.imageIds.length} learner image attachment(s)]` : "",
      `TUTOR: ${explanationText(turn.blocks) || turn.answer}`,
      ...turn.blocks.flatMap((block) =>
        block.type === "visual" || block.type === "diagram"
          ? [`VISUAL CONTEXT: ${JSON.stringify(block)}`]
          : [],
      ),
      turn.check ? `OPTIONAL CHECK: ${turn.check}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    if (chunks.length && length + chunk.length + 2 > 12_000) break;
    if (chunk.length > 12_000) chunk = chunk.slice(0, 11_975) + "\n[Exchange truncated]";
    chunks.unshift(chunk);
    length += chunk.length + 2;
  }
  return chunks.join("\n\n").slice(0, 12_000);
}
