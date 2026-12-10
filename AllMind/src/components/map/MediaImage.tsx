import { useState } from "react";
import { ImageOff, Loader2 } from "lucide-react";
import { useMediaUrl } from "@/lib/media";
import { cn } from "@/lib/utils";

export function MediaImage({
  assetId,
  alt = "Attached image",
  className,
}: {
  assetId: string;
  alt?: string;
  className?: string;
}) {
  const { url, error, loading } = useMediaUrl(assetId);
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <div
      className={cn(
        "relative flex min-h-16 items-center justify-center overflow-hidden rounded-xl bg-background",
        className,
      )}
    >
      {loading ? (
        <Loader2
          aria-label="Loading image"
          className="h-5 w-5 animate-spin text-muted-foreground"
        />
      ) : error || failed === assetId ? (
        <div role="status" className="px-3 py-4 text-center text-xs text-muted-foreground">
          <ImageOff className="mx-auto mb-2 h-5 w-5" />
          <span>{error ?? "This image couldn't be displayed. Attach it again to restore it."}</span>
        </div>
      ) : url ? (
        <img
          src={url}
          alt={alt}
          onError={() => setFailed(assetId)}
          className="h-full w-full object-contain"
          draggable={false}
        />
      ) : null}
    </div>
  );
}
