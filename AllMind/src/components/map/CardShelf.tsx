import { useState } from "react";
import { MapPin, Trash2, X, GripVertical, Check } from "lucide-react";
import type { Session } from "@/lib/session-store";
import { cn } from "@/lib/utils";
import { CARD_KIND, CARD_MIME } from "./canvas-boxes";

interface Props {
  session: Session;
  inline?: boolean;
  onClose: () => void;
  onPlace: (id: string) => void;
  onUnplace: (id: string) => void;
  onDelete: (id: string) => void;
}

/** Every exchange is saved here; drag a card onto the map (or tap "Place") to pin it as a note. */
export function CardShelf({
  session,
  inline = false,
  onClose,
  onPlace,
  onUnplace,
  onDelete,
}: Props) {
  const cards = [...(session.cards ?? [])].reverse();
  const [open, setOpen] = useState<string | null>(null);
  const label = (id: string) => session.nodes.find((n) => n.id === id)?.label ?? "Removed branch";
  return (
    <aside
      aria-label="Conversation cards"
      className={cn(
        "bubble-in nowheel flex min-h-0 flex-col overflow-hidden rounded-2xl border bg-card",
        inline
          ? "flex-1"
          : "absolute inset-x-2 bottom-2 z-30 max-h-[55vh] shadow-bubble md:inset-x-auto md:bottom-[200px] md:left-4 md:top-16 md:max-h-none md:w-[300px]",
      )}
    >
      <header className="flex items-start justify-between gap-2 border-b px-4 py-3">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-primary">
            Conversation cards
          </p>
          <p className="text-xs text-muted-foreground">Drag a card onto the map to pin it.</p>
        </div>
        <button
          type="button"
          aria-label="Close cards"
          onClick={onClose}
          className="map-icon text-muted-foreground"
        >
          <X className="h-4 w-4" />
        </button>
      </header>
      <div className="flex-1 space-y-2 overflow-y-auto px-3 py-3">
        {cards.length === 0 && (
          <p className="px-1 text-sm text-muted-foreground">
            Your exchanges with the tutor will collect here.
          </p>
        )}
        {cards.map((c) => {
          const expanded = open === c.id;
          return (
            <div
              key={c.id}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData(CARD_MIME, c.id);
                e.dataTransfer.effectAllowed = "move";
              }}
              className={cn(
                "group cursor-grab rounded-xl border bg-background p-2.5 text-xs shadow-paper active:cursor-grabbing",
                c.placed && "border-sage/60",
              )}
            >
              <div className="flex items-center gap-1.5">
                <GripVertical className="h-3 w-3 shrink-0 text-muted-foreground" />
                <p className="min-w-0 flex-1 truncate text-[10px] font-semibold uppercase tracking-[0.14em] text-primary">
                  {CARD_KIND[c.kind]} · {c.nodeLabel ?? label(c.nodeId)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(expanded ? null : c.id)}
                className="mt-1 block w-full text-left"
              >
                {c.q && <p className="font-display text-[13px] leading-snug">{c.q}</p>}
                {c.you && (
                  <p className={cn("italic text-muted-foreground", !expanded && "line-clamp-1")}>
                    You: {c.you}
                  </p>
                )}
                <p className={cn("mt-0.5 text-foreground/85", !expanded && "line-clamp-3")}>
                  {c.a}
                </p>
              </button>
              <div className="mt-1.5 flex items-center gap-2">
                {c.placed ? (
                  <button
                    type="button"
                    onClick={() => onUnplace(c.id)}
                    className="map-button px-2 py-1 text-sage"
                  >
                    <Check className="h-3 w-3" /> On the map
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onPlace(c.id)}
                    className="map-button px-2 py-1 text-muted-foreground"
                  >
                    <MapPin className="h-3 w-3" /> Place on map
                  </button>
                )}
                <button
                  type="button"
                  aria-label="Delete card"
                  onClick={() => onDelete(c.id)}
                  className="map-icon ml-auto text-muted-foreground"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </aside>
  );
}
