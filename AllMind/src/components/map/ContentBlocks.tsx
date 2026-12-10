import { useId } from "react";
import { diagramNodeSize, layoutDiagram } from "@/lib/diagram-layout";
import type { ContentBlock, Visual } from "@/lib/tutor-types";
import { VisualView } from "./VisualView";

export function ContentBlocks({
  blocks,
  fallback,
  visual,
  onLocateConcept,
  conceptExists,
  activeLessonStepId,
  sketchLessonStepIds,
  onShowSketchStep,
}: {
  blocks?: ContentBlock[] | undefined;
  fallback?: string | null | undefined;
  visual?: Visual | null | undefined;
  onLocateConcept?: ((label: string) => void) | undefined;
  conceptExists?: ((label: string) => boolean) | undefined;
  activeLessonStepId?: string | null | undefined;
  sketchLessonStepIds?: ReadonlySet<string> | undefined;
  onShowSketchStep?: ((id: string) => void) | undefined;
}) {
  const content: ContentBlock[] = blocks?.length
    ? blocks
    : [
        ...(fallback ? [{ type: "text" as const, text: fallback }] : []),
        ...(visual ? [{ type: "visual" as const, visual }] : []),
      ];
  let stepNumber = 0;
  return (
    <div className="space-y-6 text-[15px] leading-7">
      {content.slice(0, 12).map((block, i) => {
        if (block.type === "visual") return <VisualView key={i} v={block.visual} />;
        if (block.type === "diagram")
          return (
            <Diagram
              key={i}
              block={block}
              onLocateConcept={onLocateConcept}
              conceptExists={conceptExists}
            />
          );
        if (block.type === "context")
          return (
            <section key={i} className="rounded-2xl border border-sage/25 bg-sage/5 p-5">
              <p className="mb-2 text-xs font-semibold uppercase tracking-[0.12em] text-sage">
                The bigger picture
              </p>
              <h4 className="font-display text-xl leading-snug">{block.title}</h4>
              <nav aria-label="Where this topic fits" className="my-4">
                <ol className="flex flex-wrap items-center gap-x-2 gap-y-2 text-sm leading-relaxed">
                  {block.path.map((label, index) => (
                    <li key={index} className="inline-flex max-w-full items-center gap-2">
                      {index > 0 && (
                        <span aria-hidden="true" className="text-sage">
                          →
                        </span>
                      )}
                      <ConceptReference
                        label={label}
                        onLocate={onLocateConcept}
                        exists={conceptExists}
                      />
                    </li>
                  ))}
                </ol>
              </nav>
              <Prose text={block.text} />
            </section>
          );
        if (block.type === "step") {
          stepNumber += 1;
          const stepId = block.id;
          const current = !!stepId && activeLessonStepId === stepId;
          return (
            <section
              key={i}
              aria-current={current ? "step" : undefined}
              className={
                current
                  ? "space-y-3 rounded-xl bg-primary/5 outline outline-2 outline-primary/25"
                  : "space-y-3"
              }
            >
              <div className="flex items-start gap-3">
                <span
                  aria-hidden="true"
                  className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full bg-primary/10 text-sm font-semibold text-primary"
                >
                  {stepNumber}
                </span>
                <h4 className="font-display text-xl leading-snug">
                  <span className="sr-only">Step {stepNumber}: </span>
                  {block.title}
                </h4>
              </div>
              <div className="space-y-3 sm:pl-10">
                <Prose text={block.text} />
                {block.conceptLabel && (
                  <p className="text-sm text-muted-foreground">
                    <ConceptReference
                      label={block.conceptLabel}
                      onLocate={onLocateConcept}
                      exists={conceptExists}
                    />
                  </p>
                )}
                {stepId && sketchLessonStepIds?.has(stepId) && onShowSketchStep && (
                  <button
                    type="button"
                    className="rounded-md text-xs font-medium text-primary underline decoration-primary/35 underline-offset-4 hover:decoration-primary focus-visible:outline focus-visible:outline-primary"
                    aria-label={`Show ${block.title} in sketch`}
                    onClick={() => onShowSketchStep(stepId)}
                  >
                    Show in sketch
                  </button>
                )}
              </div>
            </section>
          );
        }
        if (block.type === "example")
          return (
            <section
              key={i}
              className="rounded-2xl border border-primary/20 bg-primary/5 px-5 py-4"
            >
              <p className="mb-2 text-xs font-semibold text-primary">Example</p>
              <Prose text={block.text} />
            </section>
          );
        return <Prose key={i} text={block.text} />;
      })}
    </div>
  );
}

function Prose({ text }: { text: string }) {
  return (
    <div className="space-y-3 break-words">
      {text.split(/\n\s*\n/).map((paragraph, index) => (
        <p key={index} className="whitespace-pre-wrap">
          {paragraph}
        </p>
      ))}
    </div>
  );
}

function ConceptReference({
  label,
  onLocate,
  exists,
}: {
  label: string;
  onLocate?: ((label: string) => void) | undefined;
  exists?: ((label: string) => boolean) | undefined;
}) {
  if (!onLocate || (exists && !exists(label)))
    return <span className="break-words font-medium text-foreground">{label}</span>;
  return (
    <button
      type="button"
      aria-label={`Find ${label} on map`}
      title={`Find ${label} on map`}
      onClick={() => onLocate(label)}
      className="rounded-md text-left font-medium text-primary underline decoration-primary/35 underline-offset-4 hover:decoration-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary"
    >
      {label}
    </button>
  );
}

function wrappedLabel(text: string) {
  const result: string[] = [];
  for (const word of text.slice(0, 100).split(/\s+/)) {
    if (!result.length || result[result.length - 1]!.length + word.length > 24) result.push(word);
    else result[result.length - 1] += ` ${word}`;
  }
  if (result.length > 3) return [...result.slice(0, 2), `${result[2]!.slice(0, 21)}…`];
  return result;
}

function Diagram({
  block,
  onLocateConcept,
  conceptExists,
}: {
  block: Extract<ContentBlock, { type: "diagram" }>;
  onLocateConcept?: ((label: string) => void) | undefined;
  conceptExists?: ((label: string) => boolean) | undefined;
}) {
  const markerId = `arrow-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const unique = [...new Map(block.nodes.slice(0, 10).map((node) => [node.id, node])).values()];
  const layout = layoutDiagram(unique, block.edges.slice(0, 20));
  const positions = layout.positions;
  let backIndex = 0;
  let longIndex = 0;
  const edges = block.edges.slice(0, 20).flatMap((edge, index) => {
    const source = positions.get(edge.from);
    const target = positions.get(edge.to);
    if (!source || !target || edge.from === edge.to) return [];
    const x1 = source.x + diagramNodeSize.width;
    const y1 = source.y + diagramNodeSize.height / 2;
    const x2 = target.x;
    const y2 = target.y + diagramNodeSize.height / 2;
    if (source.rank >= target.rank) {
      const route = backIndex++;
      const columnsWidth =
        layout.width - (layout.backEdgeCount ? 36 + layout.backEdgeCount * 18 : 0);
      const laneX = columnsWidth + 18 + route * 18;
      return [
        {
          edge,
          index,
          path: `M${x1},${y1} C${laneX},${y1} ${laneX},${y2} ${x2 + diagramNodeSize.width},${y2}`,
          labelX: laneX,
          labelY: (y1 + y2) / 2 - 4,
        },
      ];
    }
    if (target.rank - source.rank > 1) {
      const route = longIndex++;
      const laneY = 12 + route * 14;
      return [
        {
          edge,
          index,
          path: `M${x1},${y1} C${x1},${laneY} ${x2},${laneY} ${x2},${y2}`,
          labelX: (x1 + x2) / 2,
          labelY: laneY - 5,
        },
      ];
    }
    const middle = (x1 + x2) / 2;
    return [
      {
        edge,
        index,
        path: `M${x1},${y1} C${middle},${y1} ${middle},${y2} ${x2},${y2}`,
        labelX: middle,
        labelY: (y1 + y2) / 2 - 5 + (index % 2) * 10,
      },
    ];
  });
  const svgWidth = Math.max(520, layout.width);
  const svgHeight = Math.min(520, layout.height);
  return (
    <figure className="rounded-xl border bg-background p-3">
      <div className="max-w-full overflow-x-auto overscroll-x-contain">
        <svg
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          width={svgWidth}
          height={layout.height}
          role="group"
          aria-label={block.title}
          className="max-h-[520px] max-w-none text-foreground"
        >
          <title>{block.title}</title>
          <defs>
            <marker
              id={markerId}
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 0 L 10 5 L 0 10 z" fill="currentColor" />
            </marker>
          </defs>
          {edges.map(({ edge, index, path, labelX, labelY }) => (
            <g key={`${edge.from}-${edge.to}-${index}`}>
              <path
                d={path}
                stroke="currentColor"
                strokeWidth="1.5"
                opacity="0.58"
                fill="none"
                markerEnd={`url(#${markerId})`}
              />
              {edge.label && (
                <text
                  x={labelX}
                  y={labelY}
                  textAnchor="middle"
                  fontSize="10"
                  fill="currentColor"
                  stroke="var(--background)"
                  strokeWidth="5"
                  paintOrder="stroke"
                >
                  {edge.label.slice(0, 40)}
                </text>
              )}
            </g>
          ))}
          {unique.map((node) => {
            const position = positions.get(node.id);
            if (!position) return null;
            const labelLines = wrappedLabel(node.label);
            const conceptLabel = node.conceptLabel?.trim();
            const canLocate =
              !!conceptLabel &&
              !!onLocateConcept &&
              (!conceptExists || conceptExists(conceptLabel));
            const locate = () => {
              if (canLocate && conceptLabel) onLocateConcept?.(conceptLabel);
            };
            return (
              <g
                key={node.id}
                role={canLocate ? "button" : undefined}
                tabIndex={canLocate ? 0 : undefined}
                aria-label={canLocate ? `Find ${conceptLabel} on map` : undefined}
                onClick={canLocate ? locate : undefined}
                onKeyDown={
                  canLocate
                    ? (event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          locate();
                        }
                      }
                    : undefined
                }
                className={canLocate ? "cursor-pointer outline-none" : undefined}
              >
                <rect
                  x={position.x}
                  y={position.y}
                  width={diagramNodeSize.width}
                  height={diagramNodeSize.height}
                  rx="12"
                  fill="var(--card)"
                  stroke={canLocate ? "var(--primary)" : "var(--border)"}
                  strokeWidth={canLocate ? 2 : 1}
                />
                <text
                  x={position.x + diagramNodeSize.width / 2}
                  y={position.y + diagramNodeSize.height / 2 - (labelLines.length - 1) * 7}
                  textAnchor="middle"
                  fontSize="12"
                  fill="currentColor"
                >
                  <title>{node.label}</title>
                  {labelLines.map((line, lineIndex) => (
                    <tspan
                      key={lineIndex}
                      x={position.x + diagramNodeSize.width / 2}
                      dy={lineIndex ? 14 : 0}
                    >
                      {line}
                    </tspan>
                  ))}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
      <figcaption className="mt-2 text-center text-[12px] text-muted-foreground">
        {block.title}
      </figcaption>
    </figure>
  );
}
