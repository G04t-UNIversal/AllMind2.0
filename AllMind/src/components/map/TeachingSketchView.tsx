import { useId } from "react";
import {
  layoutTeachingLabel,
  TEACHING_LABEL_LINE_HEIGHT,
  type TeachingSketch,
  type TeachingSketchElement,
  type TeachingSketchTone,
} from "@/lib/teaching-sketch";

const tones: Record<TeachingSketchTone, string> = {
  ink: "var(--foreground)",
  terracotta: "color-mix(in srgb, var(--primary) 74%, var(--foreground))",
  sage: "color-mix(in srgb, var(--sage) 74%, var(--foreground))",
  amber: "color-mix(in srgb, var(--amber) 58%, var(--foreground))",
  blue: "oklch(0.457 0.056 229)",
};

function Geometry({
  element,
  highlighted,
  markerId,
}: {
  element: TeachingSketchElement;
  highlighted: boolean;
  markerId: string;
}) {
  const tone = tones[element.tone];
  if (element.type === "text") {
    return (
      <text
        x={element.x}
        y={element.y + element.fontSize}
        fontSize={element.fontSize}
        fontWeight={highlighted ? 700 : 500}
        fill={tone}
        className="font-mono"
      >
        {layoutTeachingLabel(element).map((line, index) => (
          <tspan
            key={index}
            x={element.x}
            dy={index ? element.fontSize * TEACHING_LABEL_LINE_HEIGHT : 0}
          >
            {line}
          </tspan>
        ))}
      </text>
    );
  }

  const stroke = {
    stroke: tone,
    strokeWidth: element.strokeWidth + (highlighted ? 3 : 0),
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };
  switch (element.type) {
    case "line":
    case "arrow":
      return (
        <line
          {...stroke}
          x1={element.x1}
          y1={element.y1}
          x2={element.x2}
          y2={element.y2}
          markerEnd={element.type === "arrow" ? `url(#${markerId})` : undefined}
        />
      );
    case "rectangle":
      return (
        <rect
          {...stroke}
          x={element.x}
          y={element.y}
          width={element.width}
          height={element.height}
          fill={element.filled ? tone : "none"}
          fillOpacity={highlighted ? 0.28 : 0.14}
        />
      );
    case "ellipse":
      return (
        <ellipse
          {...stroke}
          cx={element.cx}
          cy={element.cy}
          rx={element.rx}
          ry={element.ry}
          fill={element.filled ? tone : "none"}
          fillOpacity={highlighted ? 0.28 : 0.14}
        />
      );
    case "polyline":
      return (
        <polyline
          {...stroke}
          fill="none"
          points={element.points.map(({ x, y }) => `${x},${y}`).join(" ")}
        />
      );
  }
}

/** Only application-defined SVG nodes. Model labels remain text children. */
export function TeachingSketchView({
  diagram,
  stepIndex,
  onLocateConcept,
}: {
  diagram: TeachingSketch;
  stepIndex: number | null;
  onLocateConcept?: ((id: string) => void) | undefined;
}) {
  const markerPrefix = `teaching-arrow-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const revealed =
    stepIndex === null
      ? null
      : new Set(diagram.steps.slice(0, stepIndex + 1).flatMap((step) => step.elementIdsToReveal));
  const highlighted = new Set(
    stepIndex === null ? [] : diagram.steps[stepIndex]?.highlightElementIds,
  );
  const visible = diagram.elements.filter((element) => !revealed || revealed.has(element.id));
  // Labels stay legible even if a later reveal adds a colored region behind them.
  const ordered = [
    ...visible.filter((element) => element.type !== "text"),
    ...visible.filter((element) => element.type === "text"),
  ];
  const arrowTones = new Set(
    visible.filter((element) => element.type === "arrow").map((e) => e.tone),
  );
  return (
    <>
      <defs>
        {[...arrowTones].map((tone) => (
          <marker
            key={tone}
            id={`${markerPrefix}-${tone}`}
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="3.5"
            markerHeight="3.5"
            orient="auto"
          >
            <path d="M 0 0 L 10 5 L 0 10 Z" fill={tones[tone]} />
          </marker>
        ))}
      </defs>
      {ordered.map((element) => {
        const conceptId = element.linkedConceptId;
        const locate = conceptId && onLocateConcept ? () => onLocateConcept(conceptId) : undefined;
        const isHighlighted = highlighted.has(element.id);
        return (
          <g
            key={element.id}
            data-sketch-element={element.id}
            data-highlighted={isHighlighted || undefined}
            role={locate ? "button" : undefined}
            tabIndex={locate ? 0 : undefined}
            aria-label={
              locate
                ? element.type === "text"
                  ? `Find linked concept for ${element.text}`
                  : "Find linked concept"
                : undefined
            }
            className={locate ? "cursor-pointer focus-visible:outline-primary" : undefined}
            onClick={
              locate
                ? (event) => {
                    event.stopPropagation();
                    locate();
                  }
                : undefined
            }
            onKeyDown={
              locate
                ? (event) => {
                    event.stopPropagation();
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      locate();
                    }
                  }
                : undefined
            }
          >
            <Geometry
              element={element}
              highlighted={isHighlighted}
              markerId={`${markerPrefix}-${element.tone}`}
            />
          </g>
        );
      })}
    </>
  );
}
