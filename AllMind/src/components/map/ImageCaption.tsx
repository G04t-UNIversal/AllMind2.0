import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

interface ImageCaptionProps {
  caption: string;
  onCommit: (caption: string) => void;
  disabled?: boolean | undefined;
  editing?: boolean | undefined;
  onEditingDone?: (() => void) | undefined;
  className?: string;
}

/** A quiet caption in view mode; standalone and attached pictures share editing behavior. */
export function ImageCaption({
  caption,
  onCommit,
  disabled = false,
  editing = false,
  onEditingDone,
  className,
}: ImageCaptionProps) {
  const [localEditing, setLocalEditing] = useState(false);
  const [draft, setDraft] = useState(caption);
  const input = useRef<HTMLInputElement>(null);
  const finished = useRef(false);
  const active = editing || localEditing;

  useEffect(() => {
    if (!active) return;
    finished.current = false;
    setDraft(caption);
    input.current?.focus({ preventScroll: true });
    input.current?.select();
  }, [active, caption]);

  const finish = (commit: boolean) => {
    if (finished.current || (commit && disabled)) return;
    finished.current = true;
    if (commit && draft.trim() !== caption) onCommit(draft.trim());
    setLocalEditing(false);
    onEditingDone?.();
  };

  if (active)
    return (
      <input
        ref={input}
        aria-label="Image caption"
        disabled={disabled}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => finish(true)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter" || event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            finish(event.key === "Enter");
          }
        }}
        className={cn(
          "nodrag nopan w-full rounded-lg border bg-background px-2 py-1 text-sm outline-none focus:border-primary disabled:opacity-50",
          className,
        )}
      />
    );

  return (
    <p
      title={caption || "Double-click to add a caption"}
      onDoubleClick={(event) => {
        event.stopPropagation();
        if (!disabled) setLocalEditing(true);
      }}
      className={cn("cursor-text truncate text-foreground/85", className)}
    >
      {caption || "Double-click to add a caption"}
    </p>
  );
}
