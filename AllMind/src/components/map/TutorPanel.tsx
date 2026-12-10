import { useState } from "react";
import { Send, X, Loader2, ArrowRight, MessageCircleQuestion } from "lucide-react";
import type { MNode, Session } from "@/lib/session-store";
import { VisualView } from "./VisualView";

interface Props {
  session: Session;
  node: MNode | null;
  busy: boolean;
  onAsk: (id: string) => void;
  onFreeAsk: (t: string) => void;
  onClose: () => void;
}

/** Side panel for inspecting a selected concept. Live tutoring happens in the on-canvas box. */
export function TutorPanel({ session, node, busy, onAsk, onFreeAsk, onClose }: Props) {
  if (!node) return null;
  const asking = session.pending?.nodeId === node.id;
  return (
    <aside className="bubble-in nowheel absolute inset-x-2 bottom-2 z-20 flex max-h-[45vh] flex-col overflow-hidden rounded-2xl border bg-card shadow-bubble md:inset-x-auto md:bottom-4 md:right-4 md:top-16 md:max-h-none md:w-[340px]">
      <header className="flex items-start justify-between gap-2 border-b px-4 py-3">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-primary">{asking ? "Being taught now" : "Concept"}</p>
          <h2 className="font-display text-lg leading-tight">{node.label}</h2>
          {node.detail && <p className="mt-1 text-xs text-muted-foreground">{node.detail}</p>}
        </div>
        <button type="button" aria-label="Close panel" onClick={onClose} className="mt-1 text-muted-foreground hover:text-foreground">
          <X className="h-4 w-4" />
        </button>
      </header>

      <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3 text-sm leading-relaxed">
        {node.explanation && <p className="text-foreground/90">{node.explanation}</p>}
        {node.visual && <VisualView v={node.visual} />}
        {node.questions.length > 0 && (
          <div className="space-y-2 pt-1">
            <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">History</p>
            {node.questions.map((q, i) => (
              <div key={i} className="space-y-0.5 border-l-2 border-primary/40 pl-2.5">
                <p className="font-display">{q.q}</p>
                {q.a ? <p className="text-xs italic text-muted-foreground">You: {q.a}</p> : <p className="text-xs text-muted-foreground">Skipped</p>}
                {q.feedback && <p className="text-xs text-foreground/70">{q.feedback}</p>}
              </div>
            ))}
          </div>
        )}
        {!node.explanation && !node.detail && node.questions.length === 0 && <p className="text-muted-foreground">Nothing learned here yet.</p>}
      </div>

      <footer className="border-t px-4 py-3">
        {busy ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin text-primary" /> Thinking…
          </p>
        ) : (
          <>
            {!asking && node.kind !== "answer" && (
              <button type="button" onClick={() => onAsk(node.id)} className="mb-3 flex items-center gap-1 rounded-full border px-3 py-1 text-xs hover:border-primary">
                Learn this <ArrowRight className="h-3 w-3" />
              </button>
            )}
            <AskBar onAsk={onFreeAsk} />
          </>
        )}
      </footer>
    </aside>
  );
}

export function AskBar({ onAsk, onResume }: { onAsk: (t: string) => void; onResume?: (() => void) | undefined }) {
  const [q, setQ] = useState("");
  const go = () => {
    if (!q.trim()) return;
    onAsk(q.trim());
    setQ("");
  };
  return (
    <div className="flex items-center gap-2">
      <div className="flex flex-1 items-center gap-2 rounded-full border bg-card px-3 py-1.5 shadow-paper focus-within:border-primary">
        <MessageCircleQuestion className="h-4 w-4 shrink-0 text-primary" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && go()}
          placeholder="Ask anything about this topic…"
          aria-label="Ask a question"
          className="min-w-0 flex-1 bg-transparent text-sm outline-none"
        />
        <button type="button" aria-label="Send question" onClick={go} disabled={!q.trim()} className="text-primary disabled:opacity-40">
          <Send className="h-3.5 w-3.5" />
        </button>
      </div>
      {onResume && (
        <button type="button" onClick={onResume} className="flex items-center gap-1 rounded-full border bg-card px-3 py-1.5 text-xs shadow-paper hover:border-primary">
          Continue <ArrowRight className="h-3 w-3" />
        </button>
      )}
    </div>
  );
}
