import { useRef, useState, type PointerEvent, type ReactNode } from "react";
import { Handle, NodeResizer, Position, type NodeProps } from "@xyflow/react";
import {
  BookOpen,
  LocateFixed,
  Pause,
  Pencil,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  Sparkles,
  Undo2,
} from "lucide-react";
import type { SketchCard, SketchStroke } from "@/lib/editor-types";
import { cn } from "@/lib/utils";
import { TeachingSketchView } from "./TeachingSketchView";
import { useTeachingPlayback } from "./useTeachingPlayback";

const VIEW_WIDTH = 320;
const VIEW_HEIGHT = 180;
const MAX_POINTS = 512;
const INKS = [
  { color: "#b85c45", label: "Terracotta ink" },
  { color: "#315c70", label: "Blue ink" },
  { color: "#526a58", label: "Sage ink" },
  { color: "#33302e", label: "Charcoal ink" },
] as const;

export interface SketchCardData extends Record<string, unknown> {
  sketch: SketchCard;
  busy: boolean;
  onPatch: (patch: Partial<SketchCard>) => void;
  onAddStroke: (stroke: SketchStroke) => void;
  onUndoStroke: () => void;
  activeLessonStepId?: string | null | undefined;
  lessonStepTitles?: Readonly<Record<string, string>> | undefined;
  onLessonStep?: ((lessonStepId: string | null) => void) | undefined;
  onLocateConcept?: ((id: string) => void) | undefined;
  onOpenLesson?: (() => void) | undefined;
  onRegenerate?: (() => void) | undefined;
}

function pathFor(points: SketchStroke["points"]): string {
  if (!points.length) return "";
  return points
    .map((point, index) => `${index ? "L" : "M"}${point.x.toFixed(1)},${point.y.toFixed(1)}`)
    .join(" ");
}

function SketchTool({
  label,
  onClick,
  disabled,
  pressed,
  children,
}: {
  label: string;
  onClick?: (() => void) | undefined;
  disabled?: boolean;
  pressed?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "map-icon !h-8 !w-8 motion-reduce:transition-none",
        pressed && "bg-primary/10 text-primary",
      )}
    >
      {children}
    </button>
  );
}

export function SketchCardNode({ data, selected, width, height }: NodeProps) {
  const d = data as SketchCardData;
  const { sketch } = d;
  const teaching = sketch.teaching;
  const diagram = teaching?.diagram;
  const [annotating, setAnnotating] = useState(false);
  const drawing = !diagram || annotating;
  const playback = useTeachingPlayback(diagram?.steps, d.activeLessonStepId, d.onLessonStep);
  const [ink, setInk] = useState<string>(INKS[0].color);
  const [preview, setPreview] = useState<SketchStroke | null>(null);
  const draft = useRef<SketchStroke | null>(null);
  const pointerId = useRef<number | null>(null);
  const viewWidth = diagram?.viewBox.width ?? VIEW_WIDTH;
  const viewHeight = diagram?.viewBox.height ?? VIEW_HEIGHT;

  const pointAt = (event: PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const scale = Math.min(rect.width / viewWidth, rect.height / viewHeight);
    // Teaching diagrams use a centered, aspect-preserving viewBox. Ignore the
    // letterbox when converting browser points into the shared stroke space.
    const paperWidth = diagram ? viewWidth * scale : rect.width;
    const paperHeight = diagram ? viewHeight * scale : rect.height;
    return {
      x:
        ((event.clientX - rect.left - (rect.width - paperWidth) / 2) / (paperWidth || VIEW_WIDTH)) *
        VIEW_WIDTH,
      y:
        ((event.clientY - rect.top - (rect.height - paperHeight) / 2) /
          (paperHeight || VIEW_HEIGHT)) *
        VIEW_HEIGHT,
    };
  };
  const clampPoint = ({ x, y }: { x: number; y: number }) => ({
    x: Math.max(0, Math.min(VIEW_WIDTH, x)),
    y: Math.max(0, Math.min(VIEW_HEIGHT, y)),
  });
  const begin = (event: PointerEvent<SVGSVGElement>) => {
    if (
      !drawing ||
      d.busy ||
      draft.current ||
      (event.pointerType === "mouse" && event.button !== 0)
    )
      return;
    const point = pointAt(event);
    if (diagram && (point.x < 0 || point.x > VIEW_WIDTH || point.y < 0 || point.y > VIEW_HEIGHT))
      return;
    event.preventDefault();
    event.stopPropagation();
    pointerId.current = event.pointerId;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const stroke: SketchStroke = { color: ink, points: [clampPoint(point)] };
    draft.current = stroke;
    setPreview(stroke);
  };
  const continueStroke = (event: PointerEvent<SVGSVGElement>) => {
    const current = draft.current;
    if (!current || pointerId.current !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    const point = clampPoint(pointAt(event));
    const last = current.points[current.points.length - 1];
    if (
      current.points.length >= MAX_POINTS ||
      (last && Math.hypot(point.x - last.x, point.y - last.y) < 0.8)
    )
      return;
    const next = { ...current, points: [...current.points, point] };
    draft.current = next;
    setPreview(next);
  };
  const finish = (event: PointerEvent<SVGSVGElement>) => {
    const current = draft.current;
    if (!current || pointerId.current !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    const point = clampPoint(pointAt(event));
    const last = current.points[current.points.length - 1];
    const completed =
      current.points.length < MAX_POINTS &&
      (!last || Math.hypot(point.x - last.x, point.y - last.y) >= 0.8)
        ? { ...current, points: [...current.points, point] }
        : current;
    draft.current = null;
    pointerId.current = null;
    setPreview(null);
    d.onAddStroke(completed);
  };

  const renderedStrokes = [...sketch.strokes.slice(-80), ...(preview ? [preview] : [])];
  const stepTitle = playback.step && d.lessonStepTitles?.[playback.step.lessonStepId];
  const conceptId = teaching?.conceptId;
  return (
    <article
      aria-label={diagram ? `Teaching sketch: ${diagram.title}` : "Sketchpad"}
      className={cn(
        "relative flex flex-col rounded-2xl border bg-card p-2 shadow-paper",
        selected ? "border-primary ring-2 ring-primary/25" : "border-border",
      )}
      style={{ width: width ?? sketch.width, height: height ?? sketch.height }}
    >
      <NodeResizer
        isVisible={selected && !d.busy}
        minWidth={diagram ? 540 : 260}
        minHeight={diagram ? 440 : 220}
        maxWidth={diagram ? 1200 : 760}
        maxHeight={diagram ? 1000 : 620}
        color="var(--primary)"
        onResizeEnd={(_, size) =>
          d.onPatch({ x: size.x, y: size.y, width: size.width, height: size.height })
        }
      />
      <Handle type="target" position={Position.Left} id="in" className="map-handle" />
      <Handle type="source" position={Position.Right} id="out" className="map-handle" />
      <header className="flex min-h-8 items-center gap-2 border-b px-1 pb-1">
        <span
          className={cn(
            "drag-handle flex min-w-0 flex-1 cursor-grab items-center gap-1.5 font-medium",
            diagram ? "font-display text-base" : "text-xs text-foreground/80",
          )}
        >
          {diagram ? (
            <Sparkles aria-hidden="true" className="h-4 w-4 shrink-0 text-primary" />
          ) : (
            <Pencil aria-hidden="true" className="h-3.5 w-3.5 text-primary" />
          )}
          <span className="truncate" title={diagram?.title}>
            {diagram?.title ?? "Sketchpad"}
          </span>
        </span>
        {diagram && (
          <div className="nodrag nopan flex shrink-0 items-center gap-1">
            {d.onOpenLesson && (
              <SketchTool label="Open sketch lesson" onClick={d.onOpenLesson}>
                <BookOpen aria-hidden="true" />
              </SketchTool>
            )}
            {conceptId && d.onLocateConcept && (
              <SketchTool
                label="Find sketch concept on map"
                onClick={() => d.onLocateConcept?.(conceptId)}
              >
                <LocateFixed aria-hidden="true" />
              </SketchTool>
            )}
            <SketchTool
              label="Annotate sketch"
              disabled={d.busy}
              pressed={annotating}
              onClick={() => {
                playback.pause();
                setAnnotating((value) => !value);
              }}
            >
              <Pencil aria-hidden="true" />
            </SketchTool>
            {d.onRegenerate && (
              <SketchTool
                label="Regenerate sketch as a new card"
                disabled={d.busy}
                onClick={d.onRegenerate}
              >
                <RotateCcw aria-hidden="true" />
              </SketchTool>
            )}
          </div>
        )}
        {drawing && (
          <div role="group" aria-label="Sketch ink" className="nodrag flex items-center gap-1">
            {INKS.map((option) => (
              <button
                key={option.color}
                type="button"
                aria-label={option.label}
                aria-pressed={ink === option.color}
                disabled={d.busy}
                onClick={() => setInk(option.color)}
                className={cn(
                  "h-4 w-4 rounded-full border border-foreground/20 outline-offset-2",
                  ink === option.color && "outline outline-2 outline-primary",
                )}
                style={{ backgroundColor: option.color }}
              />
            ))}
            <button
              type="button"
              aria-label="Undo last sketch stroke"
              title="Undo last stroke"
              disabled={d.busy || !sketch.strokes.length}
              onClick={d.onUndoStroke}
              className="ml-1 grid h-6 w-6 place-items-center rounded-full text-muted-foreground hover:bg-secondary disabled:opacity-40"
            >
              <Undo2 aria-hidden="true" className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </header>
      <div
        className={cn(
          "nodrag nopan mt-2 min-h-0 flex-1 overflow-hidden rounded-xl border bg-background/70",
          drawing ? "touch-none border-dashed border-primary/40" : "border-primary/15",
        )}
      >
        <svg
          viewBox={`0 0 ${viewWidth} ${viewHeight}`}
          preserveAspectRatio={diagram ? "xMidYMid meet" : "none"}
          role={diagram && d.onLocateConcept && !annotating ? "group" : "img"}
          aria-label={
            drawing
              ? diagram
                ? "Draw annotations on the sketch"
                : "Draw on this local sketchpad"
              : diagram?.title
          }
          className={cn("block h-full w-full", drawing && "cursor-crosshair")}
          onPointerDown={begin}
          onPointerMove={continueStroke}
          onPointerUp={finish}
          onPointerCancel={finish}
        >
          {diagram && (
            <TeachingSketchView
              diagram={diagram}
              stepIndex={playback.index}
              onLocateConcept={annotating ? undefined : d.onLocateConcept}
            />
          )}
          <g
            data-sketch-annotations=""
            pointerEvents="none"
            transform={
              diagram ? `scale(${viewWidth / VIEW_WIDTH} ${viewHeight / VIEW_HEIGHT})` : undefined
            }
          >
            {renderedStrokes.map((stroke, index) => (
              <path
                key={index}
                d={pathFor(stroke.points)}
                fill="none"
                stroke={stroke.color}
                strokeWidth="3.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            ))}
          </g>
        </svg>
      </div>
      {diagram && (
        <footer
          className="nodrag nopan mt-2 flex items-center justify-between gap-2 border-t px-1 pt-1.5"
          onClick={(event) => event.stopPropagation()}
        >
          <div className="min-w-0 leading-snug" aria-live="polite" aria-atomic="true">
            <p className="text-xs font-semibold text-primary">
              {playback.index === null
                ? "All steps shown"
                : `Step ${playback.index + 1} of ${diagram.steps.length}`}
            </p>
            {stepTitle && (
              <p className="truncate text-xs text-muted-foreground" title={stepTitle}>
                {stepTitle}
              </p>
            )}
          </div>
          <div
            className="flex shrink-0 items-center gap-0.5"
            role="group"
            aria-label="Sketch playback"
          >
            <SketchTool
              label="Previous step"
              disabled={playback.index === 0}
              onClick={() =>
                playback.choose(
                  playback.index === null ? diagram.steps.length - 1 : playback.index - 1,
                )
              }
            >
              <SkipBack aria-hidden="true" />
            </SketchTool>
            <SketchTool
              label={playback.playing ? "Pause sketch" : "Play sketch"}
              disabled={diagram.steps.length < 2}
              onClick={playback.toggle}
            >
              {playback.playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
            </SketchTool>
            <SketchTool
              label="Next step"
              disabled={playback.index === null || playback.index === diagram.steps.length - 1}
              onClick={() => playback.index !== null && playback.choose(playback.index + 1)}
            >
              <SkipForward aria-hidden="true" />
            </SketchTool>
            <SketchTool label="Replay sketch" onClick={playback.replay}>
              <RotateCcw aria-hidden="true" />
            </SketchTool>
            <button
              type="button"
              aria-pressed={playback.index === null}
              className={cn(
                "map-button ml-1 !px-2.5 !py-0.5 motion-reduce:transition-none",
                playback.index === null && "border-primary/40 bg-primary/10 text-primary",
              )}
              onClick={() => playback.choose(null)}
            >
              Show all
            </button>
          </div>
        </footer>
      )}
      <p className="sr-only">Your strokes are saved with this map and are not sent to the tutor.</p>
    </article>
  );
}
