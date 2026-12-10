import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { validateTutorInput } from "./tutor-input";
import type { TutorResult } from "./tutor-types";

export const tutorTurn = createServerFn({ method: "POST" })
  .inputValidator(validateTutorInput)
  .handler(async ({ data }): Promise<TutorResult> => {
    if (!data.ok) return data;
    const { runTutor } = await import("./tutor.server");
    return runTutor(data.data, getRequest().signal);
  });
