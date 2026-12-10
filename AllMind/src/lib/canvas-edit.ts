import type {
  CanvasItemRef,
  ImageCard,
  ManualLink,
  SketchCard,
  SketchStroke,
} from "./editor-types";
import {
  addNode,
  deleteNode,
  footprint,
  nextId,
  type Card,
  type MEdge,
  type MNode,
  type Session,
} from "./session-store";

export function flowId(ref: CanvasItemRef): string {
  return ref.kind === "concept" ? ref.id : `__${ref.kind}:${ref.id}`;
}

export function sameRef(first: CanvasItemRef, second: CanvasItemRef): boolean {
  return first.kind === second.kind && first.id === second.id;
}

function exists(s: Session, ref: CanvasItemRef): boolean {
  if (ref.kind === "concept") return s.nodes.some((node) => node.id === ref.id);
  if (ref.kind === "note")
    return Boolean(s.cards?.some((card) => card.id === ref.id && card.placed));
  if (ref.kind === "image")
    return Boolean(s.images?.some((image) => image.id === ref.id && image.conceptId === null));
  return Boolean(s.sketches?.some((sketch) => sketch.id === ref.id));
}

export function refFromFlowId(s: Session, id: string): CanvasItemRef | null {
  const ref: CanvasItemRef = id.startsWith("__note:")
    ? { kind: "note", id: id.slice(7) }
    : id.startsWith("__image:")
      ? { kind: "image", id: id.slice(8) }
      : id.startsWith("__sketch:")
        ? { kind: "sketch", id: id.slice(9) }
        : { kind: "concept", id };
  return exists(s, ref) ? ref : null;
}

export function addSibling(s: Session, id: string): [string, Session] {
  const node = s.nodes.find((item) => item.id === id);
  if (!node) return ["", s];
  if (node.kind === "root" || node.id === "root") return addNode(s, node.id, "New idea");
  if (node.parentId === null) return addFreeCard(s, { x: node.x, y: node.y + 160 });
  const root = s.nodes.find((item) => item.kind === "root" || item.id === "root");
  const parent = s.nodes.some((item) => item.id === node.parentId) ? node.parentId! : root?.id;
  return parent ? addNode(s, parent, "New idea") : ["", s];
}

/** An independent concept can be connected later without creating a branch parent. */
export function addFreeCard(
  s: Session,
  position: { x: number; y: number },
  label = "New idea",
): [string, Session] {
  if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) return ["", s];
  const [id, next] = nextId(s);
  const node: MNode = {
    id,
    label: label.trim() || "New idea",
    kind: "branch",
    status: "unexplored",
    parentId: null,
    questions: [],
    x: position.x,
    y: position.y,
  };
  return [id, { ...next, nodes: [...next.nodes, node] }];
}

export interface CanvasPositionChange {
  ref: CanvasItemRef;
  position: { x: number; y: number };
}

/** Persist the complete dragged selection in one canvas transaction. */
export function applyCanvasPositions(s: Session, changes: CanvasPositionChange[]): Session {
  const positions = new Map<string, { x: number; y: number }>();
  for (const { ref, position } of changes) {
    if (exists(s, ref) && Number.isFinite(position.x) && Number.isFinite(position.y))
      positions.set(flowId(ref), position);
  }
  if (!positions.size) return s;
  let changed = false;
  const nodes = s.nodes.map((node) => {
    const position = positions.get(flowId({ kind: "concept", id: node.id }));
    if (!position || (node.x === position.x && node.y === position.y)) return node;
    changed = true;
    return { ...node, ...position };
  });
  const cards = s.cards?.map((card) => {
    const position = positions.get(flowId({ kind: "note", id: card.id }));
    if (!position || (card.placed?.x === position.x && card.placed.y === position.y)) return card;
    changed = true;
    return { ...card, placed: { ...position } };
  });
  const images = s.images?.map((image) => {
    const position = positions.get(flowId({ kind: "image", id: image.id }));
    if (!position || (image.x === position.x && image.y === position.y)) return image;
    changed = true;
    return { ...image, ...position };
  });
  const sketches = s.sketches?.map((sketch) => {
    const position = positions.get(flowId({ kind: "sketch", id: sketch.id }));
    if (!position || (sketch.x === position.x && sketch.y === position.y)) return sketch;
    changed = true;
    return { ...sketch, ...position };
  });
  return changed
    ? {
        ...s,
        nodes,
        ...(cards ? { cards } : {}),
        ...(images ? { images } : {}),
        ...(sketches ? { sketches } : {}),
      }
    : s;
}

export function connectItems(
  s: Session,
  source: CanvasItemRef,
  target: CanvasItemRef,
  label = "",
): Session {
  if (!exists(s, source) || !exists(s, target) || sameRef(source, target)) return s;
  if (s.links?.some((link) => sameRef(link.source, source) && sameRef(link.target, target)))
    return s;
  if (
    source.kind === "concept" &&
    target.kind === "concept" &&
    s.edges.some((edge) => edge.source === source.id && edge.target === target.id)
  )
    return s;
  const link: ManualLink = {
    id: `manual-${crypto.randomUUID()}`,
    source: { ...source },
    target: { ...target },
    label,
  };
  return { ...s, links: [...(s.links ?? []), link] };
}

export function disconnectItems(s: Session, id: string): Session {
  const edge = s.edges.find((item) => item.id === id);
  if (edge?.kind === "tree" || edge?.kind === "prereq") return s;
  const manual = s.links?.some((item) => item.id === id);
  if (!edge && !manual) return s;
  return {
    ...s,
    edges: s.edges.filter((item) => item.id !== id),
    links: (s.links ?? []).filter((item) => item.id !== id),
  };
}

export function deleteCanvasItem(s: Session, ref: CanvasItemRef): Session {
  if (ref.kind === "concept") return deleteNode(s, ref.id);
  if (ref.kind === "note" && !s.cards?.some((card) => card.id === ref.id)) return s;
  if (ref.kind === "image" && !s.images?.some((image) => image.id === ref.id)) return s;
  if (ref.kind === "sketch" && !s.sketches?.some((sketch) => sketch.id === ref.id)) return s;
  return {
    ...s,
    ...(ref.kind === "note"
      ? {
          cards: (s.cards ?? []).map((card) =>
            card.id === ref.id ? { ...card, placed: null } : card,
          ),
        }
      : {}),
    ...(ref.kind === "image"
      ? { images: (s.images ?? []).filter((image) => image.id !== ref.id) }
      : {}),
    ...(ref.kind === "sketch"
      ? { sketches: (s.sketches ?? []).filter((sketch) => sketch.id !== ref.id) }
      : {}),
    links: (s.links ?? []).filter(
      (link) => !sameRef(link.source, ref) && !sameRef(link.target, ref),
    ),
  };
}

/** Delete a selected group while retaining root, saved conversations and media bytes. */
export function deleteCanvasItems(s: Session, refs: CanvasItemRef[]): Session {
  const unique = new Map<string, CanvasItemRef>();
  for (const ref of refs) if (exists(s, ref)) unique.set(flowId(ref), ref);
  return [...unique.values()].reduce(deleteCanvasItem, s);
}

export interface CanvasSnapshot {
  nodes: MNode[];
  edges: MEdge[];
  cards: Card[];
  images: ImageCard[];
  sketches: SketchCard[];
  links: ManualLink[];
  counter: number;
}

function clone<T>(value: T): T {
  return typeof structuredClone === "function"
    ? structuredClone(value)
    : (JSON.parse(JSON.stringify(value)) as T);
}

const MAX_SKETCH_STROKES = 80;
const MAX_SKETCH_POINTS = 512;
const TEACHING_CARD_WIDTH = 640;
const TEACHING_CARD_HEIGHT = 530;
const SKETCH_GAP = 40;

interface CanvasBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type SketchMeasurements = ReadonlyMap<
  string,
  { width?: number | undefined; height?: number | undefined }
>;

function validSize(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
}

function teachingPosition(s: Session, concept: MNode, measurements?: SketchMeasurements) {
  const attachedHeights = new Map<string, number>();
  for (const image of s.images ?? []) {
    if (!image.conceptId) continue;
    const height = validSize(image.height, 280);
    attachedHeights.set(image.conceptId, (attachedHeights.get(image.conceptId) ?? 0) + height);
  }
  const conceptBounds = s.nodes.map((node) => {
    const [defaultWidth, defaultHeight] = footprint(node);
    const measured = measurements?.get(node.id);
    const attachedHeight = attachedHeights.get(node.id) ?? 0;
    const width = validSize(
      measured?.width,
      attachedHeight ? Math.max(230, defaultWidth) : defaultWidth,
    );
    const height = validSize(measured?.height, defaultHeight + attachedHeight);
    return { x: node.x - width / 2, y: node.y - height / 2, width, height };
  });
  const anchor = conceptBounds[s.nodes.indexOf(concept)]!;
  const occupied: CanvasBounds[] = [
    ...conceptBounds,
    ...(s.cards ?? []).flatMap((card) => {
      if (!card.placed) return [];
      const measured = measurements?.get(flowId({ kind: "note", id: card.id }));
      return [
        {
          ...card.placed,
          width: validSize(measured?.width, 280),
          height: validSize(measured?.height, card.folded ? 80 : 350),
        },
      ];
    }),
    ...(s.images ?? []).filter((card) => !card.conceptId),
    ...(s.sketches ?? []),
  ].filter((box) => Number.isFinite(box.x) && Number.isFinite(box.y));

  const open = (x: number, y: number) =>
    !occupied.some(
      (box) =>
        x < box.x + box.width + SKETCH_GAP &&
        x + TEACHING_CARD_WIDTH + SKETCH_GAP > box.x &&
        y < box.y + box.height + SKETCH_GAP &&
        y + TEACHING_CARD_HEIGHT + SKETCH_GAP > box.y,
    );
  const xMid = concept.x - TEACHING_CARD_WIDTH / 2;
  const yMid = concept.y - TEACHING_CARD_HEIGHT / 2;
  for (const distance of [0, 96, 192, 384, 640, 960]) {
    const gap = SKETCH_GAP + distance;
    const right = anchor.x + anchor.width + gap;
    const left = anchor.x - TEACHING_CARD_WIDTH - gap;
    const down = anchor.y + anchor.height + gap;
    const up = anchor.y - TEACHING_CARD_HEIGHT - gap;
    for (const shift of [0, -(128 + distance / 2), 128 + distance / 2]) {
      for (const [x, y] of [
        [right, yMid + shift],
        [xMid + shift, down],
        [left, yMid + shift],
        [xMid + shift, up],
      ] as const) {
        if (open(x, y)) return { x, y };
      }
    }
  }
  // A dense canvas still gets an open position, just outside its right edge.
  return {
    x: occupied.reduce((right, box) => Math.max(right, box.x + box.width), anchor.x) + SKETCH_GAP,
    y: yMid,
  };
}

export function addTeachingSketch(
  s: Session,
  teaching: NonNullable<SketchCard["teaching"]>,
  measurements?: SketchMeasurements,
): Session {
  const concept = s.nodes.find((node) => node.id === teaching.conceptId);
  const id = `teaching-${teaching.turnId}`;
  if (
    !concept ||
    !Number.isFinite(concept.x) ||
    !Number.isFinite(concept.y) ||
    s.sketches?.some((card) => card.id === id)
  )
    return s;
  const card: SketchCard = {
    id,
    ...teachingPosition(s, concept, measurements),
    width: TEACHING_CARD_WIDTH,
    height: TEACHING_CARD_HEIGHT,
    strokes: [],
    teaching,
  };
  return { ...s, sketches: [...(s.sketches ?? []), card] };
}

export function addSketchCard(s: Session, position: { x: number; y: number }): [string, Session] {
  if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) return ["", s];
  const id = `sketch-${crypto.randomUUID()}`;
  const sketch: SketchCard = {
    id,
    ...position,
    width: 320,
    height: 260,
    strokes: [],
  };
  return [id, { ...s, sketches: [...(s.sketches ?? []), sketch] }];
}

export function appendSketchStroke(s: Session, id: string, stroke: SketchStroke): Session {
  const points = stroke.points
    .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y))
    .slice(0, MAX_SKETCH_POINTS)
    .map((point) => ({
      x: Math.max(0, Math.min(320, point.x)),
      y: Math.max(0, Math.min(180, point.y)),
    }));
  if (!points.length) return s;
  const sketches = s.sketches ?? [];
  const target = sketches.find((sketch) => sketch.id === id);
  if (!target) return s;
  const color = /^#[\da-f]{6}$/i.test(stroke.color) ? stroke.color : "#b85c45";
  const safeStroke = { color, points };
  return {
    ...s,
    sketches: sketches.map((sketch) =>
      sketch.id === id
        ? { ...sketch, strokes: [...sketch.strokes, safeStroke].slice(-MAX_SKETCH_STROKES) }
        : sketch,
    ),
  };
}

export function undoSketchStroke(s: Session, id: string): Session {
  const target = s.sketches?.find((sketch) => sketch.id === id);
  if (!target?.strokes.length) return s;
  return {
    ...s,
    sketches: s.sketches!.map((sketch) =>
      sketch.id === id ? { ...sketch, strokes: sketch.strokes.slice(0, -1) } : sketch,
    ),
  };
}

export function captureCanvas(s: Session): CanvasSnapshot {
  return clone({
    nodes: s.nodes,
    edges: s.edges,
    cards: s.cards ?? [],
    images: s.images ?? [],
    sketches: s.sketches ?? [],
    links: s.links ?? [],
    counter: s.counter,
  });
}

/** Canvas undo never rolls back learning conversations, profiles, or source files. */
export function restoreCanvas(current: Session, snapshot: CanvasSnapshot): Session {
  const saved = clone(snapshot);
  const maxId = saved.nodes.reduce(
    (max, node) => (/^n\d+$/.test(node.id) ? Math.max(max, Number(node.id.slice(1))) : max),
    0,
  );
  const root = saved.nodes.find((node) => node.kind === "root" || node.id === "root");
  return {
    ...current,
    ...saved,
    ...(root ? { goal: root.label } : {}),
    counter: Math.max(current.counter, saved.counter, maxId),
  };
}
