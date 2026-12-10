import { memo, useEffect, useRef, useState } from "react";
import {
  Handle,
  Position,
  NodeToolbar,
  BaseEdge,
  useInternalNode,
  type NodeProps,
  type EdgeProps,
} from "@xyflow/react";
import {
  Plus,
  Pencil,
  ChevronsDownUp,
  ChevronsUpDown,
  Trash2,
  HelpCircle,
  Check,
  Image as ImageIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { taperedBranchPath } from "@/lib/branch-geometry";
import type { MNode } from "@/lib/session-store";
import type { ImageCard } from "@/lib/editor-types";
import { MediaImage } from "./MediaImage";
import { ImageCaption } from "./ImageCaption";
import { useMap } from "./map-context";

export type ConceptData = {
  node: MNode;
  childCount: number;
  depth: number;
  asking: boolean;
  images?: ImageCard[];
};

function CenterHandles() {
  return (
    <>
      <Handle
        id="in"
        type="target"
        position={Position.Left}
        className="map-handle"
        title="Connect to this concept"
      />
      <Handle
        id="out"
        type="source"
        position={Position.Right}
        className="map-handle"
        title="Connect from this concept"
      />
    </>
  );
}

const statusRing: Record<MNode["status"], string> = {
  unexplored: "border-border",
  active: "border-primary",
  understood: "border-sage",
  review: "border-amber",
};
const statusDot: Record<MNode["status"], string> = {
  unexplored: "bg-muted-foreground/40",
  active: "bg-primary",
  understood: "bg-sage",
  review: "bg-amber",
};

function ToolBtn({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  const { busy } = useMap();
  return (
    <button
      type="button"
      disabled={busy}
      aria-label={label}
      title={label}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className="grid h-7 w-7 place-items-center rounded-full text-foreground/70 transition hover:bg-secondary hover:text-foreground"
    >
      {children}
    </button>
  );
}

export const ConceptNode = memo(function ConceptNode({ data, selected }: NodeProps) {
  const { node, childCount, asking, images = [] } = data as ConceptData;
  const m = useMap();
  const editing = m.editingId === node.id;
  const [draft, setDraft] = useState(node.label);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const canceled = useRef(false);
  useEffect(() => {
    if (editing) {
      canceled.current = false;
      setDraft(node.label);
      setTimeout(() => inputRef.current?.select(), 0);
    }
  }, [editing, node.label]);

  const isAnswer = node.kind === "answer";
  const sizes: Record<MNode["kind"], string> = {
    root: "px-7 py-5 text-2xl font-display font-semibold max-w-[280px] border-[2.5px] bg-foreground text-background shadow-paper",
    trunk:
      "px-5 py-3 text-lg font-display font-semibold max-w-[210px] border-2 bg-secondary shadow-paper",
    branch: "px-3.5 py-2 text-sm font-medium max-w-[180px] border-[1.5px] bg-card",
    leaf: "px-2.5 py-1 text-xs max-w-[160px] border bg-card/80",
    prereq: "px-3.5 py-2 text-sm font-medium max-w-[180px] border border-dashed bg-card",
    answer: "px-3 py-1.5 text-xs italic max-w-[220px] border bg-paper-deep text-foreground/80",
  };

  const commit = () => {
    const v = draft.trim();
    if (!canceled.current && v && v !== node.label) m.rename(node.id, v);
    m.setEditing(null);
  };

  return (
    <div className="relative">
      <CenterHandles />
      <NodeToolbar
        isVisible={selected && !editing && (m.selectionCount ?? 1) < 2}
        position={Position.Top}
        offset={8}
      >
        <div className="flex items-center gap-0.5 rounded-full border bg-card px-1 py-0.5 shadow-paper">
          {node.ghost && (
            <ToolBtn label="Keep branch" onClick={() => m.accept(node.id)}>
              <Check className="h-3.5 w-3.5" />
            </ToolBtn>
          )}
          {!isAnswer && (
            <ToolBtn label="Ask me about this" onClick={() => m.askAbout(node.id)}>
              <HelpCircle className="h-3.5 w-3.5" />
            </ToolBtn>
          )}
          <ToolBtn label="Add sub-branch" onClick={() => m.addChild(node.id)}>
            <Plus className="h-3.5 w-3.5" />
          </ToolBtn>
          <ToolBtn label="Attach picture" onClick={() => m.importPicture(node.id)}>
            <ImageIcon className="h-3.5 w-3.5" />
          </ToolBtn>
          <ToolBtn label="Edit" onClick={() => m.setEditing(node.id)}>
            <Pencil className="h-3.5 w-3.5" />
          </ToolBtn>
          {childCount > 0 && (
            <ToolBtn
              label={node.collapsed ? "Expand" : "Collapse"}
              onClick={() => m.toggleCollapse(node.id)}
            >
              {node.collapsed ? (
                <ChevronsUpDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronsDownUp className="h-3.5 w-3.5" />
              )}
            </ToolBtn>
          )}
          {node.kind !== "root" && (
            <ToolBtn label="Delete" onClick={() => m.remove(node.id)}>
              <Trash2 className="h-3.5 w-3.5" />
            </ToolBtn>
          )}
        </div>
      </NodeToolbar>

      <div
        onDoubleClick={() => m.setEditing(node.id)}
        className={cn(
          "relative rounded-[1.4rem] text-center leading-snug transition-[opacity,box-shadow,border-color] duration-300",
          node.kind !== "root" && "text-foreground",
          sizes[node.kind],
          node.detail && node.kind !== "root" && "max-w-[230px] rounded-2xl",
          asking && "ring-4 ring-primary/40",
          statusRing[node.status],
          node.ghost && "border-dashed opacity-55",
          selected && "ring-2 ring-primary/30 ring-offset-2 ring-offset-background",
        )}
      >
        {editing ? (
          <textarea
            ref={inputRef}
            value={draft}
            rows={2}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                commit();
              }
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                canceled.current = true;
                m.setEditing(null);
              }
            }}
            aria-label="Concept title"
            maxLength={300}
            className="nodrag w-40 resize-none bg-transparent text-center outline-none"
          />
        ) : (
          <>
            <span className={cn(isAnswer && "line-clamp-3")}>
              {isAnswer ? `“${node.label}”` : node.label}
            </span>
            {node.detail && node.kind !== "root" && (
              <span className="mt-0.5 block text-[11px] font-normal leading-snug text-muted-foreground">
                {node.detail}
              </span>
            )}
          </>
        )}
        {images.map((image) => (
          <div
            key={image.id}
            className="nodrag nowheel mt-3 min-w-[180px] rounded-xl border bg-card p-2 text-foreground"
            onDoubleClick={(event) => event.stopPropagation()}
          >
            <MediaImage assetId={image.assetId} alt={image.caption} />
            <ImageCaption
              caption={image.caption}
              onCommit={(caption) => m.renameImage(image.id, caption)}
              disabled={m.busy}
              className="mt-1 text-xs text-muted-foreground"
            />
            <div className="mt-2 flex justify-center gap-2">
              <button
                type="button"
                className="text-xs text-primary"
                onClick={() => m.askImage(image.id)}
              >
                Ask about image
              </button>
              <button
                type="button"
                className="text-xs text-muted-foreground"
                onClick={() => m.detachImage(image.id)}
              >
                Place on canvas
              </button>
            </div>
          </div>
        ))}
        {node.kind !== "root" && (
          <span
            className={cn(
              "absolute -left-1 -top-1 h-2.5 w-2.5 rounded-full ring-2 ring-background",
              statusDot[node.status],
            )}
          />
        )}
        {node.collapsed && childCount > 0 && (
          <span className="absolute -bottom-2 left-1/2 -translate-x-1/2 rounded-full bg-foreground px-1.5 text-[10px] font-semibold text-background">
            +{childCount}
          </span>
        )}
        {(node.visual || node.questions.length > 0) && (
          <span className="absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center gap-0.5 rounded-full bg-primary px-1 text-[9px] font-bold text-primary-foreground">
            {node.visual ? <ImageIcon className="h-2.5 w-2.5" /> : node.questions.length}
          </span>
        )}
      </div>
    </div>
  );
});

function center(n: ReturnType<typeof useInternalNode>) {
  if (!n) return null;
  const w = n.measured.width ?? 0;
  const h = n.measured.height ?? 0;
  return { x: n.internals.positionAbsolute.x + w / 2, y: n.internals.positionAbsolute.y + h / 2 };
}

export function OrganicEdge({
  id,
  source,
  target,
  sourceX,
  sourceY,
  targetX,
  targetY,
  data,
  selected,
  markerEnd,
}: EdgeProps) {
  const sourceCenter = center(useInternalNode(source));
  const targetCenter = center(useInternalNode(target));
  const s = id.startsWith("manual:") ? { x: sourceX, y: sourceY } : sourceCenter;
  const t = id.startsWith("manual:") ? { x: targetX, y: targetY } : targetCenter;
  if (!s || !t) return null;
  const kind = (data as { kind?: string; depth?: number })?.kind ?? "tree";
  const depth = (data as { depth?: number })?.depth ?? 1;
  const label = (data as { label?: string | null })?.label ?? null;
  const dx = t.x - s.x;
  const dy = t.y - s.y;
  // gentle organic bend perpendicular to the line
  const bend = kind === "link" ? 0.25 : 0.12;
  const cx = s.x + dx / 2 - dy * bend;
  const cy = s.y + dy / 2 + dx * bend;

  if (kind === "tree") {
    const path = taperedBranchPath(s, { x: cx, y: cy }, t, depth);
    if (!path) return null;
    return (
      <g>
        <path id={id} d={path} className="fill-foreground/65" />
        <EdgeText s={s} t={t} cx={cx} cy={cy} label={label} />
      </g>
    );
  }
  const path = `M ${s.x} ${s.y} Q ${cx} ${cy} ${t.x} ${t.y}`;
  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        {...(markerEnd ? { markerEnd } : {})}
        style={{
          stroke: selected
            ? "var(--primary)"
            : kind === "prereq"
              ? "var(--primary)"
              : kind === "note"
                ? "var(--muted-foreground)"
                : "var(--sage)",
          strokeWidth: selected ? 3 : kind === "note" ? 1.2 : 1.6,
          strokeDasharray: kind === "prereq" ? "2 5" : kind === "note" ? "1 5" : "7 6",
          strokeLinecap: "round",
          opacity: kind === "note" ? 0.7 : 1,
        }}
      />
      <EdgeText s={s} t={t} cx={cx} cy={cy} label={label} />
    </>
  );
}

function EdgeText({
  s,
  t,
  cx,
  cy,
  label,
}: {
  s: P;
  t: P;
  cx: number;
  cy: number;
  label: string | null;
}) {
  if (!label) return null;
  const x = 0.25 * s.x + 0.5 * cx + 0.25 * t.x;
  const y = 0.25 * s.y + 0.5 * cy + 0.25 * t.y;
  return (
    <text x={x} y={y} textAnchor="middle" dominantBaseline="middle" className="edge-label">
      {label}
    </text>
  );
}
type P = { x: number; y: number };
