import { useEffect, useState } from "react";

export const MEDIA_LIMITS = {
  uploadBytes: 10 * 1024 * 1024,
  imageCount: 3,
  tutorEdge: 2048,
  tutorBytes: 2 * 1024 * 1024,
  tutorTotalBytes: 6 * 1024 * 1024,
} as const;

export interface StoredMedia {
  id: string;
  sessionId: string;
  name: string;
  mime: string;
  width: number;
  height: number;
  blob: Blob;
  thumbnail: Blob;
  createdAt: number;
}

const DATABASE = "allmind-media";
const STORE = "assets";

function openMedia(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(STORE, { keyPath: "id" });
      store.createIndex("sessionId", "sessionId");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error("Couldn't open image storage in this browser."));
    request.onblocked = () =>
      reject(new Error("Close other AllMind tabs, then attach the image again."));
  });
}

async function bytes(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === "function") return blob.arrayBuffer();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(new Error("Couldn't read this image."));
    reader.readAsArrayBuffer(blob);
  });
}

function imageMime(header: Uint8Array): string | null {
  if ([137, 80, 78, 71, 13, 10, 26, 10].every((value, i) => header[i] === value))
    return "image/png";
  if (header[0] === 255 && header[1] === 216 && header[2] === 255) return "image/jpeg";
  const text = String.fromCharCode(...header.slice(0, 12));
  return text.startsWith("RIFF") && text.slice(8, 12) === "WEBP" ? "image/webp" : null;
}

interface DecodedImage {
  source: CanvasImageSource;
  width: number;
  height: number;
  close: () => void;
}

async function decode(blob: Blob): Promise<DecodedImage> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
      if (!bitmap.width || !bitmap.height) {
        bitmap.close();
        throw new Error("Empty image.");
      }
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        close: () => bitmap.close(),
      };
    } catch {
      // The image-element fallback also supports browsers with partial bitmap support.
    }
  }
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      if (!img.naturalWidth || !img.naturalHeight) {
        URL.revokeObjectURL(url);
        reject(
          new Error("This image couldn't be opened. Choose a valid PNG, JPEG, or WebP image."),
        );
        return;
      }
      resolve({
        source: img,
        width: img.naturalWidth,
        height: img.naturalHeight,
        close: () => URL.revokeObjectURL(url),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("This image couldn't be opened. Choose a valid PNG, JPEG, or WebP image."));
    };
    img.src = url;
  });
}

function encode(image: DecodedImage, edge: number, quality: number): Promise<Blob> {
  const ratio = Math.min(1, edge / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * ratio));
  canvas.height = Math.max(1, Math.round(image.height * ratio));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser couldn't prepare the image. Try another browser.");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image.source, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) =>
        blob
          ? resolve(blob)
          : reject(new Error("Couldn't prepare this image. Please try a different image.")),
      "image/jpeg",
      quality,
    ),
  );
}

/** Save the original and a small preview before returning an ID that the map can reference. */
export async function importMedia(file: File, sessionId: string): Promise<StoredMedia> {
  if (!file.size || file.size > MEDIA_LIMITS.uploadBytes)
    throw new Error("Choose an image smaller than 10 MB.");
  const mime = imageMime(new Uint8Array(await bytes(file.slice(0, 16))));
  if (!mime)
    throw new Error("Choose a PNG, JPEG, or WebP image. Other file types aren't supported.");
  const blob = file.slice(0, file.size, mime);
  const image = await decode(blob);
  let thumbnail: Blob;
  try {
    thumbnail = await encode(image, 480, 0.8);
  } finally {
    image.close();
  }
  const media: StoredMedia = {
    id: crypto.randomUUID(),
    sessionId,
    name: file.name,
    mime,
    width: image.width,
    height: image.height,
    blob,
    thumbnail,
    createdAt: Date.now(),
  };
  const db = await openMedia();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.oncomplete = () => resolve();
      tx.onerror = () =>
        reject(
          new Error(
            "Couldn't save this image in your browser. Check available storage and try again.",
          ),
        );
      tx.onabort = () =>
        reject(new Error("Image storage was interrupted. Please attach the image again."));
      tx.objectStore(STORE).put(media);
    });
    return media;
  } finally {
    db.close();
  }
}

export async function loadMedia(id: string): Promise<StoredMedia | null> {
  const db = await openMedia();
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction(STORE, "readonly").objectStore(STORE).get(id);
      request.onsuccess = () => resolve((request.result as StoredMedia | undefined) ?? null);
      request.onerror = () => reject(new Error("Couldn't load this image from your browser."));
    });
  } finally {
    db.close();
  }
}

export async function deleteSessionMedia(sessionId: string): Promise<void> {
  const db = await openMedia();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(new Error("Couldn't remove the map's saved images."));
      tx.onabort = () => reject(new Error("Removing saved images was interrupted."));
      const request = tx
        .objectStore(STORE)
        .index("sessionId")
        .openKeyCursor(IDBKeyRange.only(sessionId));
      request.onsuccess = () => {
        const cursor = request.result;
        if (cursor) {
          tx.objectStore(STORE).delete(cursor.primaryKey);
          cursor.continue();
        }
      };
    });
  } finally {
    db.close();
  }
}

async function normalize(blob: Blob): Promise<Blob> {
  const image = await decode(blob);
  try {
    for (let edge: number = MEDIA_LIMITS.tutorEdge; edge >= 256; edge = Math.floor(edge * 0.75)) {
      for (const quality of [0.88, 0.7, 0.5]) {
        const result = await encode(image, edge, quality);
        if (result.size <= MEDIA_LIMITS.tutorBytes) return result;
      }
    }
    throw new Error("This image is too detailed to send. Crop it to the part you want to discuss.");
  } finally {
    image.close();
  }
}

/** Called only when the learner sends a message with explicitly attached images. */
export async function prepareTutorImages(
  ids: string[],
): Promise<{ id: string; mime: string; data: string }[]> {
  const unique = [...new Set(ids)];
  if (unique.length > MEDIA_LIMITS.imageCount)
    throw new Error("Attach up to three images to one message.");
  const prepared: { id: string; mime: string; data: string }[] = [];
  let totalBytes = 0;
  for (const id of unique) {
    const media = await loadMedia(id);
    if (!media) throw new Error("An attached image is missing. Remove it and attach it again.");
    const normalized = await normalize(media.blob);
    totalBytes += normalized.size;
    if (totalBytes > MEDIA_LIMITS.tutorTotalBytes)
      throw new Error("These images are too large together. Send fewer images.");
    const buffer = new Uint8Array(await bytes(normalized));
    let binary = "";
    for (let offset = 0; offset < buffer.length; offset += 32768)
      binary += String.fromCharCode(...buffer.subarray(offset, offset + 32768));
    prepared.push({ id, mime: normalized.type, data: btoa(binary) });
  }
  return prepared;
}

export function useMediaUrl(assetId: string): {
  url: string | null;
  error: string | null;
  loading: boolean;
} {
  const [state, setState] = useState<{
    id: string;
    url: string | null;
    error: string | null;
    loading: boolean;
  }>({ id: assetId, url: null, error: null, loading: true });
  useEffect(() => {
    let disposed = false;
    let url: string | null = null;
    setState({ id: assetId, url: null, error: null, loading: true });
    void loadMedia(assetId)
      .then((media) => {
        if (disposed) return;
        if (!media) throw new Error("This image is no longer saved in this browser.");
        url = URL.createObjectURL(media.blob);
        setState({ id: assetId, url, error: null, loading: false });
      })
      .catch((error: unknown) => {
        if (!disposed)
          setState({
            id: assetId,
            url: null,
            error: error instanceof Error ? error.message : "Couldn't load this image.",
            loading: false,
          });
      });
    return () => {
      disposed = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [assetId]);
  return state.id === assetId ? state : { url: null, error: null, loading: true };
}
