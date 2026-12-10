import { Handle, Position, type NodeProps } from "@xyflow/react";
import { BookOpen, ChevronsDownUp, ChevronRight, GripVertical, X } from "lucide-react";
import type { Card } from "@/lib/session-store";
import { cn } from "@/lib/utils";
import { useMap } from "./map-context";
import { ContentBlocks } from "./ContentBlocks";

export function MapNoteNode({ data, selected }: NodeProps) {
  const { card, label } = data as { card: Card; label: string };
  const actions = useMap();
  return (
    <article
      className={cn(
        "relative w-[280px] rounded-2xl border bg-card text-left shadow-paper",
        selected && "ring-2 ring-primary/40",
      )}
    >
      <Handle
        id="in"
        type="target"
        position={Position.Left}
        className="map-handle"
        title="Connect to this card"
      />
      <Handle
        id="out"
        type="source"
        position={Position.Right}
        className="map-handle"
        title="Connect from this card"
      />
      <header className="flex cursor-grab items-center gap-2 border-b px-3 py-2">
        <GripVertical className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <p className="min-w-0 flex-1 truncate text-xs font-medium text-primary">{label}</p>
        {actions.openCard && (
          <button
            type="button"
            aria-label="Read explanation"
            title="Read explanation"
            className="nodrag text-primary"
            onClick={() => actions.openCard?.(card.id)}
          >
            <BookOpen className="h-4 w-4" />
          </button>
        )}
        <button
          type="button"
          aria-label={card.folded ? "Unfold note" : "Fold note"}
          className="nodrag text-muted-foreground"
          onClick={() => actions.toggleCardFold(card.id)}
        >
          {card.folded ? (
            <ChevronRight className="h-4 w-4" />
          ) : (
            <ChevronsDownUp className="h-4 w-4" />
          )}
        </button>
        <button
          type="button"
          aria-label="Back to shelf"
          className="nodrag text-muted-foreground"
          onClick={() => actions.unplaceCard(card.id)}
        >
          <X className="h-4 w-4" />
        </button>
      </header>
      {card.folded ? (
        <p className="truncate px-3 py-2 text-sm">{card.q ?? card.a}</p>
      ) : (
        <div className="nowheel max-h-[300px] space-y-3 overflow-y-auto p-3 text-sm">
          {card.q && <h3 className="font-display text-lg leading-snug">{card.q}</h3>}
          {card.you && <p className="text-xs italic text-muted-foreground">You: {card.you}</p>}
          <ContentBlocks
            blocks={card.blocks}
            fallback={card.a}
            visual={card.visual}
            onLocateConcept={actions.locateConcept}
            conceptExists={actions.conceptExists}
          />
        </div>
      )}
    </article>
  );
}
