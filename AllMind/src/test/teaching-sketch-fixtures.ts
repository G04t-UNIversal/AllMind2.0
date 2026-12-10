import {
  teachingSketchSchema,
  type TeachingSketchElement,
  type TeachingSketchTone,
} from "@/lib/teaching-sketch";

function text(
  id: string,
  value: string,
  x: number,
  y: number,
  width: number,
  fontSize = 36,
  tone: TeachingSketchTone = "ink",
): TeachingSketchElement {
  return {
    id,
    type: "text",
    text: value,
    x,
    y,
    width,
    height: Math.ceil(fontSize * 1.15),
    fontSize,
    tone,
  };
}

function segment(
  id: string,
  type: "line" | "arrow",
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  tone: TeachingSketchTone = "ink",
): TeachingSketchElement {
  return { id, type, tone, x1, y1, x2, y2, strokeWidth: 4 };
}

function matrixFrame(name: string, x: number): TeachingSketchElement[] {
  return [
    text(`${name}-heading`, name, x + 69, 75, 95, 42),
    {
      id: `${name}-grid`,
      type: "rectangle",
      tone: "ink",
      x,
      y: 148,
      width: 200,
      height: 184,
      filled: false,
      strokeWidth: 3,
    },
    segment(`${name}-vertical`, "line", x + 100, 148, x + 100, 332),
    segment(`${name}-horizontal`, "line", x, 240, x + 200, 240),
  ];
}

const matrices = [
  ...matrixFrame("A", 60),
  ...matrixFrame("B", 400),
  ...matrixFrame("AB", 740),
  text("a11", "1", 96, 167, 50, 46),
  text("a12", "2", 196, 167, 50, 46),
  text("a21", "3", 96, 259, 50, 46),
  text("a22", "4", 196, 259, 50, 46),
  text("b11", "5", 436, 167, 50, 46),
  text("b12", "6", 536, 167, 50, 46),
  text("b21", "7", 436, 259, 50, 46),
  text("b22", "8", 536, 259, 50, 46),
];
const rowAndColumn: TeachingSketchElement[] = [
  {
    id: "row",
    type: "rectangle",
    tone: "terracotta",
    x: 62,
    y: 150,
    width: 196,
    height: 88,
    filled: true,
    strokeWidth: 4,
  },
  {
    id: "column",
    type: "rectangle",
    tone: "blue",
    x: 402,
    y: 150,
    width: 96,
    height: 180,
    filled: true,
    strokeWidth: 4,
  },
  text("row-col-rule", "Row 1 of A × column 1 of B", 60, 374, 760, 36),
];
const firstResult = [
  text("pair-a1", "1", 61, 446, 40),
  segment("match-1", "arrow", 104, 470, 195, 470, "terracotta"),
  text("pair-b1", "5", 220, 446, 40),
  text("pair-a2", "2", 383, 446, 40),
  segment("match-2", "arrow", 426, 470, 517, 470, "blue"),
  text("pair-b2", "7", 542, 446, 40),
  text("calculation", "1×5 + 2×7 = 19", 60, 531, 630, 50),
  text("product-11", "19", 761, 167, 70, 46, "terracotta"),
];
const otherResults = [
  text("product-12", "22", 861, 167, 70, 46),
  text("product-21", "43", 761, 259, 70, 46),
  text("product-22", "50", 861, 259, 70, 46),
  text("takeaway", "One row and one column make one entry.", 60, 621, 880, 32),
];

export const matrixTeachingSketch = teachingSketchSchema.parse({
  id: "matrix-example",
  schemaVersion: 1,
  title: "Matrix multiplication",
  linkedConceptIds: ["root"],
  viewBox: { width: 1000, height: 700 },
  elements: [...matrices, ...rowAndColumn, ...firstResult, ...otherResults],
  steps: [
    {
      id: "matrices",
      lessonStepId: "read-matrices",
      elementIdsToReveal: matrices.map((element) => element.id),
    },
    {
      id: "pick",
      lessonStepId: "choose-row-column",
      elementIdsToReveal: rowAndColumn.map((element) => element.id),
      highlightElementIds: ["row", "column"],
    },
    {
      id: "multiply",
      lessonStepId: "calculate-entry",
      elementIdsToReveal: firstResult.map((element) => element.id),
      highlightElementIds: ["row", "column", "product-11"],
    },
    {
      id: "finish",
      lessonStepId: "fill-result",
      elementIdsToReveal: otherResults.map((element) => element.id),
    },
  ],
});

const axes: TeachingSketchElement[] = [
  segment("x-axis", "arrow", 190, 522, 823, 522),
  segment("y-axis", "arrow", 240, 572, 240, 112),
  text("x-axis-label", "x", 846, 502, 46),
  text("y-axis-label", "y", 219, 57, 46),
  text("origin", "0", 190, 532, 46, 32),
  segment("x-tick-1", "line", 390, 508, 390, 537),
  segment("x-tick-2", "line", 540, 508, 540, 537),
  segment("y-tick-1", "line", 226, 372, 254, 372),
  text("x-label-1", "1", 380, 550, 46, 32),
  text("x-label-2", "2", 530, 550, 46, 32),
  text("y-label-1", "1", 181, 349, 46, 32),
];
const right = [
  segment("two-right", "arrow", 240, 522, 540, 522, "blue"),
  text("right-label", "2 units right", 266, 606, 370, 32, "blue"),
];
const up: TeachingSketchElement[] = [
  segment("one-up", "arrow", 540, 522, 540, 372, "sage"),
  text("up-label", "1 unit up", 556, 413, 290, 32, "sage"),
  {
    id: "projection",
    type: "polyline",
    tone: "sage",
    points: [
      { x: 240, y: 372 },
      { x: 540, y: 372 },
    ],
    strokeWidth: 2,
  },
];
const vector: TeachingSketchElement[] = [
  segment("vector-arrow", "arrow", 240, 522, 540, 372, "terracotta"),
  {
    id: "tip",
    type: "ellipse",
    tone: "terracotta",
    cx: 540,
    cy: 372,
    rx: 10,
    ry: 10,
    filled: true,
    strokeWidth: 3,
  },
  {
    ...text("vector-label", "(2, 1)", 565, 319, 240, 42),
    linkedConceptId: "root",
  },
];

export const vectorTeachingSketch = teachingSketchSchema.parse({
  id: "vector-example",
  schemaVersion: 1,
  title: "Plot the vector (2, 1)",
  linkedConceptIds: ["root"],
  viewBox: { width: 1000, height: 700 },
  elements: [...axes, ...right, ...up, ...vector],
  steps: [
    { id: "axes", lessonStepId: "start-axes", elementIdsToReveal: axes.map((e) => e.id) },
    { id: "right", lessonStepId: "move-right", elementIdsToReveal: right.map((e) => e.id) },
    { id: "up", lessonStepId: "move-up", elementIdsToReveal: up.map((e) => e.id) },
    {
      id: "vector",
      lessonStepId: "draw-vector",
      elementIdsToReveal: vector.map((e) => e.id),
      highlightElementIds: ["vector-arrow", "tip"],
    },
  ],
});
