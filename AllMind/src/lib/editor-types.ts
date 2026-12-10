import type { ContentBlock } from "./tutor-types";
import type { TeachingSketch } from "./teaching-sketch";

export interface CanvasItemRef {
  kind: "concept" | "note" | "image" | "sketch";
  id: string;
}

export type CanvasSelection = CanvasItemRef | { kind: "link"; id: string } | null;

export interface ManualLink {
  id: string;
  source: CanvasItemRef;
  target: CanvasItemRef;
  label: string;
}

export interface SketchStroke {
  color: string;
  points: { x: number; y: number }[];
}

/** A local-only vector sketch attached to the map canvas. */
export interface SketchCard {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  strokes: SketchStroke[];
  teaching?: {
    diagram: TeachingSketch;
    turnId: string;
    inquiryId: string;
    conceptId: string | null;
  };
}

export interface ImageCard {
  id: string;
  assetId: string;
  caption: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** null places the image on the canvas; otherwise render inside this concept. */
  conceptId: string | null;
  createdAt: number;
}

export interface InquiryTurn {
  id: string;
  question: string;
  answer: string;
  blocks: ContentBlock[];
  check: string | null;
  imageIds: string[];
  createdAt: number;
  sketchError?: "unavailable" | "invalid";
}

export interface Inquiry {
  id: string;
  title: string;
  anchorNodeId: string | null;
  createdAt: number;
  turns: InquiryTurn[];
  draft: { text: string; imageIds: string[]; revision: number };
  /** Only a new map's initial question can request an automatic first send. */
  autoSend?: boolean;
}
