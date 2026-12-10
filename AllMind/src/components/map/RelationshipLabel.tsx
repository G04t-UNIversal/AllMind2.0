import { useEffect, useRef, useState } from "react";

interface Props {
  label: string;
  onCommit: (label: string) => void;
}

/** Keep typing local so one completed edit creates one canvas undo step. */
export function RelationshipLabel({ label, onCommit }: Props) {
  const [draft, setDraft] = useState(label);
  const committed = useRef(label);
  const canceled = useRef(false);

  useEffect(() => {
    setDraft(label);
    committed.current = label;
    canceled.current = false;
  }, [label]);

  const commit = () => {
    if (canceled.current) return;
    const next = draft.trim();
    setDraft(next);
    if (next === committed.current) return;
    committed.current = next;
    onCommit(next);
  };

  return (
    <label className="mt-4 text-xs text-muted-foreground">
      Relationship label
      <input
        value={draft}
        onChange={(event) => {
          canceled.current = false;
          setDraft(event.target.value);
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter") {
            event.preventDefault();
            commit();
            event.currentTarget.blur();
          } else if (event.key === "Escape") {
            event.preventDefault();
            canceled.current = true;
            setDraft(label);
            committed.current = label;
            event.currentTarget.blur();
          }
        }}
        className="map-input mt-1"
      />
    </label>
  );
}
