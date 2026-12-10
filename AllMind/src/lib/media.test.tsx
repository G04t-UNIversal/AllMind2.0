import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  deleteSessionMedia,
  importMedia,
  loadMedia,
  MEDIA_LIMITS,
  prepareTutorImages,
  useMediaUrl,
  type StoredMedia,
} from "./media";

function memoryDatabase() {
  const assets = new Map<string, StoredMedia>();
  let failWrites = false;
  const db = {
    close: vi.fn(),
    transaction: (_name: string, _mode: string) => {
      const tx = {
        oncomplete: null as (() => void) | null,
        onerror: null as (() => void) | null,
        onabort: null as (() => void) | null,
        objectStore: () => store,
      };
      const store = {
        put: (media: StoredMedia) =>
          queueMicrotask(() => {
            if (failWrites) tx.onerror?.();
            else {
              assets.set(media.id, media);
              tx.oncomplete?.();
            }
          }),
        get: (id: string) => {
          const request = {
            result: undefined as StoredMedia | undefined,
            onsuccess: null as (() => void) | null,
            onerror: null,
          };
          queueMicrotask(() => {
            request.result = assets.get(id);
            request.onsuccess?.();
          });
          return request;
        },
        delete: (id: string) => assets.delete(id),
        index: () => ({
          openKeyCursor: (range: { value: string }) => {
            const keys = [...assets.values()]
              .filter((media) => media.sessionId === range.value)
              .map((media) => media.id);
            let position = 0;
            const request: {
              result: { primaryKey: string; continue: () => void } | null;
              onsuccess: (() => void) | null;
            } = { result: null, onsuccess: null };
            const advance = () =>
              queueMicrotask(() => {
                const id = keys[position++];
                request.result = id ? { primaryKey: id, continue: advance } : null;
                request.onsuccess?.();
                if (!id) queueMicrotask(() => tx.oncomplete?.());
              });
            advance();
            return request;
          },
        }),
      };
      return tx;
    },
  };
  const open = vi.fn(() => {
    const request = { result: db, onsuccess: null as (() => void) | null };
    queueMicrotask(() => request.onsuccess?.());
    return request;
  });
  return {
    assets,
    open,
    failWrites: () => {
      failWrites = true;
    },
  };
}

const png = () =>
  new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0])], "diagram.png", {
    type: "image/png",
  });
let database: ReturnType<typeof memoryDatabase>;
let encoded: { width: number; height: number; quality: number }[];
let largeFirstPass = false;

beforeEach(() => {
  database = memoryDatabase();
  encoded = [];
  largeFirstPass = false;
  vi.stubGlobal("indexedDB", { open: database.open });
  vi.stubGlobal("IDBKeyRange", { only: (value: string) => ({ value }) });
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn(async () => ({ width: 4096, height: 2048, close: vi.fn() })),
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    fillStyle: "",
    fillRect: vi.fn(),
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (
    this: HTMLCanvasElement,
    callback,
    mime,
    quality,
  ) {
    encoded.push({ width: this.width, height: this.height, quality: Number(quality) });
    const content =
      largeFirstPass && quality === 0.88
        ? new Uint8Array(MEDIA_LIMITS.tutorBytes + 1)
        : new Uint8Array([255, 216, 255, 0, 1, 2]);
    callback(new Blob([content], { type: mime ?? "image/jpeg" }));
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("local image media", () => {
  it("rejects an unsupported file despite a trusted-looking MIME label, before saving", async () => {
    await expect(
      importMedia(new File(["<svg></svg>"], "fake.png", { type: "image/png" }), "s"),
    ).rejects.toThrow("PNG, JPEG, or WebP");
    expect(database.open).not.toHaveBeenCalled();
    await expect(importMedia({ size: MEDIA_LIMITS.uploadBytes + 1 } as File, "s")).rejects.toThrow(
      "10 MB",
    );
  });

  it("commits original and thumbnail locally before exposing a usable asset ID", async () => {
    const file = png();
    const media = await importMedia(file, "session-one");
    expect(database.assets.get(media.id)).toBe(media);
    expect(await loadMedia(media.id)).toMatchObject({
      name: "diagram.png",
      sessionId: "session-one",
      width: 4096,
      height: 2048,
      mime: "image/png",
    });
    expect(media.blob.size).toBe(file.size);
    expect(media.thumbnail.type).toBe("image/jpeg");
    expect(encoded[0]).toMatchObject({ width: 480, height: 240 });
  });

  it("does not return an asset reference when saving fails", async () => {
    database.failWrites();
    await expect(importMedia(png(), "s")).rejects.toThrow("Couldn't save");
    expect(database.assets.size).toBe(0);
  });

  it("normalizes explicit attachments to bounded JPEGs and retries a too-large first encoding", async () => {
    const media = await importMedia(png(), "s");
    largeFirstPass = true;
    const images = await prepareTutorImages([media.id, media.id]);
    expect(images).toHaveLength(1);
    expect(images[0]).toMatchObject({ id: media.id, mime: "image/jpeg", data: "/9j/AAEC" });
    expect(encoded.slice(1)).toEqual([
      { width: 2048, height: 1024, quality: 0.88 },
      { width: 2048, height: 1024, quality: 0.7 },
    ]);
    await expect(prepareTutorImages(["a", "b", "c", "d"])).rejects.toThrow("three images");
    await expect(prepareTutorImages(["missing"])).rejects.toThrow("missing");
  });

  it("deletes assets only for the removed map", async () => {
    const one = await importMedia(png(), "one");
    const two = await importMedia(png(), "two");
    await deleteSessionMedia("one");
    expect(await loadMedia(one.id)).toBeNull();
    expect(await loadMedia(two.id)).not.toBeNull();
  });

  it("recreates browser URLs from saved blobs and revokes them on change and unmount", async () => {
    const one = await importMedia(png(), "one");
    const two = await importMedia(png(), "two");
    const create = vi.fn().mockReturnValueOnce("blob:one").mockReturnValueOnce("blob:two");
    const revoke = vi.fn();
    const NativeURL = URL;
    vi.stubGlobal(
      "URL",
      class extends NativeURL {
        static override createObjectURL = create;
        static override revokeObjectURL = revoke;
      },
    );
    const { result, rerender, unmount } = renderHook(({ id }) => useMediaUrl(id), {
      initialProps: { id: one.id },
    });
    await waitFor(() => expect(result.current.url).toBe("blob:one"));
    act(() => rerender({ id: two.id }));
    await waitFor(() => expect(result.current.url).toBe("blob:two"));
    expect(revoke).toHaveBeenCalledWith("blob:one");
    unmount();
    expect(revoke).toHaveBeenCalledWith("blob:two");
  });
});
