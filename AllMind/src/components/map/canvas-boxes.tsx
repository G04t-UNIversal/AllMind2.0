import { memo, useEffect, useRef, useState } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { BookOpen, ChevronsDownUp, ChevronRight, Loader2, MessageCircle, Send, X, ArrowRight, GripVertical } from "lucide-react";
import type { Card, QA } from "@/lib/session-store";
import type { Visual } from "@/lib/tutor-types";
import { cn } from "@/lib/utils";
import { useMap } from "./map-context";
import { VisualView } from "./VisualView";

export const CARD_MIME = "application/x-rootwork-card";

export const CARD_KIND: Record<Card["kind"], string> = {
  lesson: "Lesson",
  answer: "You answered",
  explain: "Explained",
  ask: "Your question",
};

export type BoxData =
  | {
      kind: "ask";
      label: string;
      question: string;
      explanation: string | null;
      visual: Visual | null;
      feedback: { verdict: QA["verdict"]; text: string } | null;
      folded: boolean;
    }
  | { kind: "free"; label: string; q: string; a: string; visual: Visual | null; folded: boolean; hasPending: boolean }
  | { kind: "thinking"; label: string };

const hiddenHandle = "!opacity-0 !pointer-events-none !w-1 !h-1 !min-w-0 !min-h-0 !border-0";

/** The tutor's explanation + question, floating next to the concept being taught. Foldable. */
export const TutorBoxNode = memo(function TutorBoxNode({ data }: NodeProps) {
  const d = data as BoxData;
  const m = useMap();
  const [text, setText] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);
  const question = d.kind === "ask" ? d.question : null;
  const folded = d.kind !== "thinking" && d.folded;
  useEffect(() => {
    setText("");
    if (question && !folded) setTimeout(() => ref.current?.focus({ preventScroll: true }), 80);
  }, [question, folded]);

  const pointer = <span className="absolute -left-[7px] top-1/2 h-3 w-3 -translate-y-1/2 rotate-45 border-b-2 border-l-2 border-primary/60 bg-card" />;

  if (d.kind === "thinking")
    return (
      <div className="relative flex items-center gap-2 rounded-full border-2 border-primary/50 bg-card px-3 py-1.5 text-xs shadow-paper">
        <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" /> Thinking…
      </div>
    );

  if (folded)
    return (
      <button
        type="button"
        onClick={m.toggleBoxFold}
        className="nodrag relative flex items-center gap-1.5 rounded-full border-2 border-primary bg-card px-3 py-1.5 text-xs font-medium shadow-paper hover:bg-secondary"
      >
        <MessageCircle className="h-3.5 w-3.5 text-primary" />
        {d.kind === "ask" ? "Tutor question" : "Answer"}
        <ChevronRight className="h-3.5 w-3.5" />
      </button>
    );

  const send = () => {
    if (!text.trim() || m.busy) return;
    m.answer(text.trim());
  };

  return (
    <div className="bubble-in nodrag nopan nowheel relative w-[320px] cursor-default rounded-2xl border-2 border-primary/60 bg-card text-left shadow-bubble">
      {pointer}
      <header className="flex items-start justify-between gap-2 border-b px-3.5 py-2">
        <p className="min-w-0 truncate pt-0.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-primary">
          {d.kind === "ask" ? `Learning · ${d.label}` : "Your question"}
        </p>
        <div className="flex shrink-0 gap-1">
          <button type="button" aria-label="Fold" title="Fold" onClick={m.toggleBoxFold} className="text-muted-foreground hover:text-foreground">
            <ChevronsDownUp className="h-3.5 w-3.5" />
          </button>
          {d.kind === "free" && (
            <button type="button" aria-label="Close answer" title="Close" onClick={m.closeFree} className="text-muted-foreground hover:text-foreground">
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </header>

      <div className="max-h-[300px] space-y-2.5 overflow-y-auto px-3.5 py-2.5 text-[13px] leading-relaxed">
        {d.kind === "ask" ? (
          <>
            {d.feedback && (
              <p className={cn("rounded-lg px-2.5 py-1.5 text-xs", d.feedback.verdict === "correct" ? "bg-sage/15" : "bg-amber/15")}>
                {d.feedback.verdict === "correct" ? "✓ " : "◐ "}
                {d.feedback.text}
              </p>
            )}
            {d.explanation && <p className="text-foreground/90">{d.explanation}</p>}
            {d.visual && <VisualView v={d.visual} />}
          </>
        ) : (
          <>
            <p className="font-display text-[15px] leading-snug">{d.q}</p>
            <p className="text-foreground/90">{d.a}</p>
            {d.visual && <VisualView v={d.visual} />}
            <p className="text-[11px] text-muted-foreground">New branches were added to the map. This is saved in your cards.</p>
          </>
        )}
      </div>

      <footer className="border-t px-3.5 py-2.5">
        {d.kind === "ask" ? (
          <>
            <p className="font-display text-[15px] leading-snug">{d.question}</p>
            <div className="mt-2 flex items-end gap-2">
              <textarea
                ref={ref}
                value={text}
                rows={2}
                placeholder="In your own words…"
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    send();
                  }
                }}
                className="flex-1 resize-none rounded-lg border bg-background px-2.5 py-1.5 text-sm outline-none focus:border-primary"
              />
              <button
                type="button"
                aria-label="Send answer"
                onClick={send}
                disabled={!text.trim() || m.busy}
                className="grid h-8 w-8 place-items-center rounded-full bg-primary text-primary-foreground disabled:opacity-40"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
              <button type="button" onClick={m.explain} disabled={m.busy} className="flex items-center gap-1 rounded-full border px-2.5 py-1 hover:border-primary">
                <BookOpen className="h-3 w-3" /> Just explain it
              </button>
              <button type="button" onClick={() => m.answer("I don't know.")} disabled={m.busy} className="rounded-full border px-2.5 py-1 hover:border-primary">
                I don't know
              </button>
              <button type="button" onClick={m.dismiss} className="ml-auto text-muted-foreground hover:text-foreground">
                Skip
              </button>
            </div>
          </>
        ) : (
          <div className="flex gap-2">
            <button type="button" onClick={m.resume} className="flex items-center gap-1 rounded-full border px-3 py-1 text-xs hover:border-primary">
              {d.hasPending ? "Back to the lesson" : "Continue learning"} <ArrowRight className="h-3 w-3" />
            </button>
          </div>
        )}
      </footer>
    </div>
  );
});

export type NoteData = { card: Card; label: string };

/** A saved conversation card the learner dragged onto the map. */
export const NoteNode = memo(function NoteNode({ data }: NodeProps) {
  const { card, label } = data as NoteData;
  const m = useMap();
  return (
    <div className="relative w-[250px] rounded-xl border bg-card/95 text-left shadow-paper">
      <Handle type="target" position={Position.Top} className={hiddenHandle} style={{ top: "50%", left: "50%" }} />
      <header className="flex cursor-grab items-center gap-1.5 border-b px-2.5 py-1.5 active:cursor-grabbing">
        <GripVertical className="h-3 w-3 shrink-0 text-muted-foreground" />
        <p className="min-w-0 flex-1 truncate text-[10px] font-semibold uppercase tracking-[0.14em] text-primary">
          {CARD_KIND[card.kind]} · {label}
        </p>
        <button type="button" aria-label={card.folded ? "Unfold" : "Fold"} onClick={() => m.toggleCardFold(card.id)} className="nodrag text-muted-foreground hover:text-foreground">
          {card.folded ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronsDownUp className="h-3.5 w-3.5" />}
        </button>
        <button type="button" aria-label="Back to shelf" title="Back to shelf" onClick={() => m.unplaceCard(card.id)} className="nodrag text-muted-foreground hover:text-foreground">
          <X className="h-3.5 w-3.5" />
        </button>
      </header>
      {card.folded ? (
        <p className="truncate px-2.5 py-1.5 text-xs text-foreground/80">{card.q ?? card.a}</p>
      ) : (
        <div className="nowheel max-h-[220px] space-y-1.5 overflow-y-auto px-2.5 py-2 text-xs leading-relaxed">
          {card.q && <p className="font-display text-[13px] leading-snug">{card.q}</p>}
          {card.you && <p className="italic text-muted-foreground">You: {card.you}</p>}
          <p className="text-foreground/90">{card.a}</p>
          {card.visual && <VisualView v={card.visual} />}
        </div>
      )}
    </div>
  );
});
