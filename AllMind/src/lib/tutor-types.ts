import type { TeachingSketch } from "./teaching-sketch";

export type TutorMode =
  | "start"
  | "plan_subject"
  | "session"
  | "next"
  | "focus"
  | "answer"
  | "explain"
  | "ask"
  | "inquiry";

export interface Visual {
  kind: "formula" | "chart" | "molecule" | "image";
  title: string;
  /** LaTeX for formula (chemistry via \ce{}) */
  tex: string | null;
  /** molecule name or image search query */
  query: string | null;
  points: { x: number; y: number }[] | null;
  xLabel: string | null;
  yLabel: string | null;
}

export type ContentBlock =
  | { type: "text" | "example"; text: string }
  | { type: "context"; title: string; text: string; path: string[] }
  | {
      type: "step";
      id?: string | undefined;
      title: string;
      text: string;
      conceptLabel: string | null;
    }
  | { type: "visual"; visual: Visual }
  | {
      type: "diagram";
      title: string;
      nodes: { id: string; label: string; conceptLabel?: string | null }[];
      edges: { from: string; to: string; label: string | null }[];
    };

export interface TutorImage {
  id: string;
  mime: "image/png" | "image/jpeg" | "image/webp";
  /** Raw base64 bytes; URL and data-URL values are not accepted. */
  data: string;
}

export interface Intake {
  level: "none" | "some" | "solid";
  purpose: string;
  focus: string;
}

export interface TutorInput {
  mode: TutorMode;
  goal: string;
  subject?: string | undefined;
  examDate?: string | undefined;
  outline?: string | undefined;
  excerpts?: string | undefined;
  intake?: string | undefined;
  criteria?: string[] | undefined;
  criteriaMet?: number[] | undefined;
  map?: string | undefined;
  activeNodeId?: string | undefined;
  question?: string | undefined;
  answer?: string | undefined;
  recent?: string | undefined;
  images?: TutorImage[] | undefined;
  sketch?: boolean | undefined;
}

export interface TutorOutput {
  blocks?: ContentBlock[] | undefined;
  /** Optional invitation to think further; never a required answer. */
  check?: string | null | undefined;
  sketch?: TeachingSketch | undefined;
  sketchError?: "unavailable" | "invalid" | undefined;
  restatedGoal: string | null;
  criteria: string[] | null;
  verdict: "correct" | "partial" | "incorrect" | null;
  feedback: string | null;
  explanation: string | null;
  visual: Visual | null;
  action: "ask" | "propose_branches" | "add_prerequisite" | "suggest_link" | "wrap_up";
  targetNodeId: string | null;
  newNodes: string[] | null;
  edgeLabels: string[] | null;
  linkToId: string | null;
  question: string | null;
  /** concept nodes learned this turn; parentId = existing node, or parentIndex = earlier entry */
  concepts?: Concept[] | null;
  /** Non-hierarchical, labeled links between exact map concept labels. */
  mapLinks?: { sourceLabel: string; targetLabel: string; label: string }[] | null;
  criteriaMet: number[] | null;
  summary: string | null;
  nextInquiry: string | null;
}

export type TutorResult =
  { ok: true; data: TutorOutput } | { ok: false; status: number; message: string };

export interface Concept {
  label: string;
  /** one informative sentence for lower-level concepts (null for big-picture ones) */
  detail?: string | null;
  edgeLabel: string | null;
  parentId: string | null;
  parentIndex: number | null;
}
