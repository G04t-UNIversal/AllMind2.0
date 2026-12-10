import { z } from "zod";
import type { TutorInput, TutorResult } from "./tutor-types";

// The profile includes the learner's focus notes plus level/purpose labels.
// Keep enough space for those labels when the notes reach the form's limit.
export const TUTOR_INPUT_LIMITS = {
  subject: 300,
  goal: 500,
  focus: 8000,
  intake: 9000,
  answer: 3000,
  recent: 12000,
} as const;

export const TUTOR_IMAGE_LIMITS = {
  count: 3,
  bytesEach: 2 * 1024 * 1024,
  bytesTotal: 6 * 1024 * 1024,
} as const;

/** Runs in the browser and server: reject URLs, malformed bytes and false MIME labels. */
export function imageBytesMatchMime(data: string, mime: string): boolean {
  if (!data || data.length > Math.ceil(TUTOR_IMAGE_LIMITS.bytesEach / 3) * 4) return false;
  if (data.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) return false;
  try {
    const decoded = atob(data);
    if (decoded.length > TUTOR_IMAGE_LIMITS.bytesEach || btoa(decoded) !== data) return false;
    const bytes = Array.from(decoded.slice(0, 12), (c) => c.charCodeAt(0));
    if (mime === "image/png")
      return [137, 80, 78, 71, 13, 10, 26, 10].every((b, i) => bytes[i] === b);
    if (mime === "image/jpeg") return bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
    if (mime === "image/webp")
      return decoded.slice(0, 4) === "RIFF" && decoded.slice(8, 12) === "WEBP";
    return false;
  } catch {
    return false;
  }
}

export const tutorImageSchema = z
  .object({
    id: z.string().min(1).max(100),
    mime: z.enum(["image/png", "image/jpeg", "image/webp"]),
    data: z.string().max(Math.ceil(TUTOR_IMAGE_LIMITS.bytesEach / 3) * 4),
  })
  .strict()
  .refine((image) => imageBytesMatchMime(image.data, image.mime), {
    message: "Attach a valid PNG, JPEG, or WebP image no larger than 2 MB.",
  });

export const tutorInputSchema = z.object({
  mode: z.enum([
    "start",
    "plan_subject",
    "session",
    "next",
    "focus",
    "answer",
    "explain",
    "ask",
    "inquiry",
  ]),
  goal: z.string().min(1).max(TUTOR_INPUT_LIMITS.goal),
  intake: z.string().max(TUTOR_INPUT_LIMITS.intake).optional(),
  subject: z.string().max(TUTOR_INPUT_LIMITS.subject).optional(),
  examDate: z.string().max(40).optional(),
  outline: z.string().max(5000).optional(),
  excerpts: z.string().max(7000).optional(),
  criteria: z.array(z.string().max(300)).max(8).optional(),
  criteriaMet: z.array(z.number()).max(8).optional(),
  map: z.string().max(12000).optional(),
  activeNodeId: z.string().max(40).optional(),
  question: z.string().max(1000).optional(),
  answer: z.string().max(TUTOR_INPUT_LIMITS.answer).optional(),
  recent: z.string().max(TUTOR_INPUT_LIMITS.recent).optional(),
  images: z.array(tutorImageSchema).max(TUTOR_IMAGE_LIMITS.count).optional(),
  sketch: z.boolean().optional(),
});

const labels: Record<string, string> = {
  goal: "The lesson goal",
  intake: "Your learning notes",
  subject: "The subject name",
  outline: "The source outline",
  excerpts: "The source excerpts",
  criteria: "The learning criteria",
  map: "The map context",
  question: "The tutor question",
  answer: "Your answer or question",
  recent: "The recent lesson history",
  images: "The attached images",
};

export function validateTutorInput(
  value: unknown,
): { ok: true; data: TutorInput } | Extract<TutorResult, { ok: false }> {
  const result = tutorInputSchema.safeParse(value);
  if (result.success) return { ok: true, data: result.data };
  const issue = result.error.issues[0];
  const field = labels[String(issue?.path[0])] ?? "The lesson information";
  const message =
    issue?.path[0] === "images"
      ? "Attach up to 3 valid PNG, JPEG, or WebP images, each no larger than 2 MB (6 MB total)."
      : issue?.code === "too_big" && issue.type === "string"
        ? `${field} can be up to ${Number(issue.maximum).toLocaleString("en-US")} characters. Please shorten it and try again.`
        : `${field} could not be read. Check the lesson information and try again.`;
  // A validation error is an ordinary tutor result. Throwing it here would
  // bypass the handler and look like a failed network request in the browser.
  return { ok: false, status: 400, message };
}
