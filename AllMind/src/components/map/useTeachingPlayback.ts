import { useCallback, useEffect, useRef, useState } from "react";
import type { TeachingSketch } from "@/lib/teaching-sketch";

const STEP_INTERVAL_MS = 2600;

export function useTeachingPlayback(
  steps: TeachingSketch["steps"] | undefined,
  activeLessonStepId?: string | null,
  onLessonStep?: (id: string | null) => void,
) {
  const [localLessonStepId, setLocalLessonStepId] = useState<string | null>();
  const [playing, setPlaying] = useState(false);
  const lessonStepId = activeLessonStepId === undefined ? localLessonStepId : activeLessonStepId;
  const index =
    lessonStepId === null
      ? null
      : Math.max(0, steps?.findIndex((step) => step.lessonStepId === lessonStepId) ?? 0);
  const last = (steps?.length ?? 1) - 1;
  const step = index === null ? undefined : steps?.[index];
  const stepListener = useRef(onLessonStep);
  stepListener.current = onLessonStep;
  const select = useCallback(
    (next: number | null) => {
      const id = next === null ? null : steps?.[next]?.lessonStepId;
      if (id === undefined) return;
      setLocalLessonStepId(id);
      stepListener.current?.(id);
    },
    [steps],
  );
  const previousExternal = useRef(activeLessonStepId);
  useEffect(() => {
    if (previousExternal.current === activeLessonStepId) return;
    previousExternal.current = activeLessonStepId;
    if (activeLessonStepId !== undefined && activeLessonStepId !== localLessonStepId)
      setPlaying(false);
  }, [activeLessonStepId, localLessonStepId]);

  useEffect(() => {
    if (!playing || index === null || index >= last) return;
    const timer = window.setTimeout(() => {
      select(index + 1);
      if (index + 1 === last) setPlaying(false);
    }, STEP_INTERVAL_MS);
    return () => window.clearTimeout(timer);
  }, [playing, index, last, select]);

  const choose = (next: number | null) => {
    setPlaying(false);
    select(next);
  };
  const replay = () => {
    select(0);
    setPlaying(last > 0);
  };
  return {
    index,
    step,
    playing,
    pause: () => setPlaying(false),
    toggle: () => {
      if (playing) setPlaying(false);
      else if (index === null || index >= last) replay();
      else {
        select(index);
        setPlaying(true);
      }
    },
    replay,
    choose,
  };
}
