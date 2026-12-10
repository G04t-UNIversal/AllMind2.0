import { z } from "zod";

export const TEACHING_SKETCH_LIMITS = {
  width: 1000,
  height: 700,
  elements: 64,
  steps: 8,
  points: 32,
  concepts: 8,
  id: 64,
  title: 100,
  text: 96,
  fontMin: 24,
  fontMax: 72,
  strokeMin: 1,
  strokeMax: 16,
} as const;

const limits = TEACHING_SKETCH_LIMITS;
export const TEACHING_SKETCH_TONES = ["ink", "terracotta", "sage", "amber", "blue"] as const;
export type TeachingSketchTone = (typeof TEACHING_SKETCH_TONES)[number];
export const TEACHING_ID_PATTERN = "^[A-Za-z0-9][A-Za-z0-9_-]*$";
export const teachingIdSchema = z.string().max(limits.id).regex(new RegExp(TEACHING_ID_PATTERN));

const number = (minimum: number, maximum: number) => z.number().finite().min(minimum).max(maximum);
const x = number(0, limits.width);
const y = number(0, limits.height);
const size = { width: number(1, limits.width), height: number(1, limits.height) };
const strokeWidth = number(limits.strokeMin, limits.strokeMax);
const common = {
  id: teachingIdSchema,
  tone: z.enum(TEACHING_SKETCH_TONES),
  linkedConceptId: teachingIdSchema.nullable().optional(),
};
const segment = { x1: x, y1: y, x2: x, y2: y, strokeWidth };
const elementSchema = z.discriminatedUnion("type", [
  z
    .object({
      ...common,
      type: z.literal("text"),
      x,
      y,
      ...size,
      text: z.string().trim().min(1).max(limits.text),
      fontSize: number(limits.fontMin, limits.fontMax),
    })
    .strict(),
  z.object({ ...common, type: z.literal("line"), ...segment }).strict(),
  z.object({ ...common, type: z.literal("arrow"), ...segment }).strict(),
  z
    .object({
      ...common,
      type: z.literal("rectangle"),
      x,
      y,
      ...size,
      strokeWidth,
      filled: z.boolean(),
    })
    .strict(),
  z
    .object({
      ...common,
      type: z.literal("ellipse"),
      cx: x,
      cy: y,
      rx: number(1, limits.width / 2),
      ry: number(1, limits.height / 2),
      strokeWidth,
      filled: z.boolean(),
    })
    .strict(),
  z
    .object({
      ...common,
      type: z.literal("polyline"),
      points: z.array(z.object({ x, y }).strict()).min(2).max(limits.points),
      strokeWidth,
    })
    .strict(),
]);

export type TeachingSketchElement = z.infer<typeof elementSchema>;
type Label = Extract<TeachingSketchElement, { type: "text" }>;
export const TEACHING_LABEL_LINE_HEIGHT = 1.15;

/** Conservative width budget for the renderer's monospace labels, with no font shrinking. */
export function layoutTeachingLabel(label: Label): string[] {
  const capacity = label.width / label.fontSize;
  const rows: string[] = [];
  const glyphWidth = (glyph: string) => (glyph.charCodeAt(0) < 128 ? 0.65 : 1);
  const wordWidth = (word: string) => Array.from(word).reduce((sum, ch) => sum + glyphWidth(ch), 0);
  for (const paragraph of label.text.split(/\r?\n/)) {
    let row = "";
    let used = 0;
    for (const word of paragraph.trim().split(/\s+/).filter(Boolean)) {
      const width = wordWidth(word);
      if (row && used + 0.65 + width > capacity) {
        rows.push(row);
        row = "";
        used = 0;
      }
      if (row) {
        row += " ";
        used += 0.65;
      }
      for (const glyph of word) {
        const width = glyphWidth(glyph);
        if (row && used + width > capacity) {
          rows.push(row);
          row = "";
          used = 0;
        }
        row += glyph;
        used += width;
      }
    }
    rows.push(row);
  }
  return rows;
}

const shapeFits = (element: TeachingSketchElement): boolean => {
  switch (element.type) {
    case "text":
      return (
        element.x + element.width <= limits.width &&
        element.y + element.height <= limits.height &&
        element.width >= element.fontSize &&
        layoutTeachingLabel(element).length * element.fontSize * TEACHING_LABEL_LINE_HEIGHT <=
          element.height
      );
    case "rectangle":
      return (
        element.x + element.width <= limits.width && element.y + element.height <= limits.height
      );
    case "ellipse":
      return (
        element.cx - element.rx >= 0 &&
        element.cy - element.ry >= 0 &&
        element.cx + element.rx <= limits.width &&
        element.cy + element.ry <= limits.height
      );
    case "line":
    case "arrow":
      return element.x1 !== element.x2 || element.y1 !== element.y2;
    case "polyline":
      return true;
  }
};

const ids = (maximum: number) => z.array(teachingIdSchema).max(maximum);
const stepSchema = z
  .object({
    id: teachingIdSchema,
    lessonStepId: teachingIdSchema,
    elementIdsToReveal: ids(limits.elements),
    highlightElementIds: ids(limits.elements)
      .nullish()
      .transform((value) => value ?? undefined),
  })
  .strict();

const hasDuplicates = (values: string[]) => new Set(values).size !== values.length;

export const teachingSketchSchema = z
  .object({
    id: teachingIdSchema,
    schemaVersion: z.literal(1),
    title: z.string().trim().min(1).max(limits.title),
    linkedConceptIds: ids(limits.concepts),
    viewBox: z
      .object({ width: z.literal(limits.width), height: z.literal(limits.height) })
      .strict(),
    elements: z.array(elementSchema).min(1).max(limits.elements),
    steps: z.array(stepSchema).min(1).max(limits.steps),
  })
  .strict()
  .superRefine((sketch, ctx) => {
    const report = (message: string, path: (string | number)[]) =>
      ctx.addIssue({ code: z.ZodIssueCode.custom, message, path });
    const elementIds = sketch.elements.map((element) => element.id);
    const available = new Set(elementIds);
    const revealed = new Set<string>();
    if (hasDuplicates(elementIds)) report("Element IDs must be unique.", ["elements"]);
    if (hasDuplicates(sketch.linkedConceptIds))
      report("Concept links must be unique.", ["linkedConceptIds"]);
    if (hasDuplicates(sketch.steps.map((step) => step.id)))
      report("Sketch step IDs must be unique.", ["steps"]);
    if (hasDuplicates(sketch.steps.map((step) => step.lessonStepId)))
      report("Each sketch step needs a distinct lesson step.", ["steps"]);
    sketch.elements.forEach((element, index) => {
      if (!shapeFits(element))
        report("Geometry or label exceeds its drawing area.", ["elements", index]);
    });
    sketch.steps.forEach((step, index) => {
      const highlights = step.highlightElementIds ?? [];
      if (!step.elementIdsToReveal.length && !highlights.length)
        report("A step must reveal or highlight something.", ["steps", index]);
      if (
        hasDuplicates(step.elementIdsToReveal) ||
        step.elementIdsToReveal.some((id) => !available.has(id) || revealed.has(id))
      )
        report("Reveals must reference new sketch elements.", [
          "steps",
          index,
          "elementIdsToReveal",
        ]);
      step.elementIdsToReveal.forEach((id) => revealed.add(id));
      if (
        hasDuplicates(highlights) ||
        highlights.some((id) => !available.has(id) || !revealed.has(id))
      )
        report("Highlights must reference revealed sketch elements.", [
          "steps",
          index,
          "highlightElementIds",
        ]);
    });
    if (elementIds.some((id) => !revealed.has(id)))
      report("The completed sketch must reveal every element.", ["steps"]);
  });

export type TeachingSketch = z.infer<typeof teachingSketchSchema>;

/** Lesson step order is explicit; neither the title nor the array index is an identifier. */
export function sketchReferencesResolve(
  sketch: TeachingSketch,
  lessonStepIds: Iterable<string>,
  conceptIds: Iterable<string>,
): boolean {
  const lesson = [...lessonStepIds];
  const concepts = new Set(conceptIds);
  let last = -1;
  for (const step of sketch.steps) {
    const index = lesson.indexOf(step.lessonStepId);
    if (index <= last || index !== lesson.lastIndexOf(step.lessonStepId)) return false;
    last = index;
  }
  return (
    sketch.linkedConceptIds.every((id) => concepts.has(id)) &&
    sketch.elements.every(
      (element) => !element.linkedConceptId || concepts.has(element.linkedConceptId),
    )
  );
}
