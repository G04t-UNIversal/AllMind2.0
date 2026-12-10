import { Handle, NodeResizer, Position, type NodeProps } from "@xyflow/react";
import { Link, MessageCircleQuestion, Trash2, Unlink } from "lucide-react";
import type { ImageCard } from "@/lib/editor-types";
import { cn } from "@/lib/utils";
import { MediaImage } from "./MediaImage";
import { ImageCaption } from "./ImageCaption";

export interface ImageCardData extends Record<string, unknown> {
  image: ImageCard;
  onPatch: (patch: Partial<ImageCard>) => void;
  onAsk: () => void;
  onAttach: () => void;
  onDetach: () => void;
  onRemove: () => void;
  editing?: boolean;
  busy?: boolean;
  grouped?: boolean;
  onEditingDone?: () => void;
}

export function ImageCardNode({ data, selected, width, height }: NodeProps) {
  const d = data as ImageCardData;
  const { image } = d;
  return (
    <div
      className={cn(
        "relative flex flex-col rounded-2xl border bg-card p-2 shadow-paper",
        selected ? "border-primary ring-2 ring-primary/20" : "border-border",
      )}
      style={{ width: width ?? image.width, height: height ?? image.height }}
    >
      <NodeResizer
        isVisible={selected && !d.busy && !d.grouped}
        minWidth={180}
        minHeight={150}
        maxWidth={1200}
        maxHeight={1000}
        color="var(--primary)"
        onResizeEnd={(_, size) =>
          d.onPatch({ width: size.width, height: size.height, x: size.x, y: size.y })
        }
      />
      <Handle
        type="target"
        position={Position.Left}
        id="in"
        isConnectable={!d.busy}
        className="map-handle"
      />
      <Handle
        type="source"
        position={Position.Right}
        id="out"
        isConnectable={!d.busy}
        className="map-handle"
      />
      {selected && !d.grouped && (
        <div className="nodrag nopan absolute -top-11 left-0 flex items-center gap-1 rounded-full border bg-card p-1 shadow-paper">
          <button
            type="button"
            disabled={d.busy}
            aria-label="Ask about image"
            title="Use in a question"
            onClick={d.onAsk}
            className="grid h-7 w-7 place-items-center rounded-full text-primary hover:bg-secondary disabled:opacity-40"
          >
            <MessageCircleQuestion className="h-4 w-4" />
          </button>
          <button
            type="button"
            disabled={d.busy}
            aria-label={image.conceptId ? "Detach image from concept" : "Attach image to concept"}
            onClick={image.conceptId ? d.onDetach : d.onAttach}
            className="grid h-7 w-7 place-items-center rounded-full hover:bg-secondary disabled:opacity-40"
          >
            {image.conceptId ? <Unlink className="h-4 w-4" /> : <Link className="h-4 w-4" />}
          </button>
          <button
            type="button"
            disabled={d.busy}
            aria-label="Remove image"
            onClick={d.onRemove}
            className="grid h-7 w-7 place-items-center rounded-full text-muted-foreground hover:bg-secondary hover:text-destructive disabled:opacity-40"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      )}
      <MediaImage
        assetId={image.assetId}
        alt={image.caption || "Image on your map"}
        className="min-h-0 flex-1"
      />
      <div className="mt-2 min-h-7 px-1 text-sm">
        <ImageCaption
          caption={image.caption}
          onCommit={(caption) => d.onPatch({ caption })}
          disabled={d.busy}
          editing={d.editing}
          onEditingDone={d.onEditingDone}
        />
      </div>
    </div>
  );
}
