import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchDroppedPicture, isPictureDrag, readPictureDrop } from "./picture-drop";

function transfer({
  files = [],
  items = [],
  types = [],
  html = "",
  uri = "",
  plain = "",
}: {
  files?: File[];
  items?: Partial<DataTransferItem>[];
  types?: string[];
  html?: string;
  uri?: string;
  plain?: string;
} = {}): DataTransfer {
  return {
    files,
    items,
    types,
    getData: (type: string) =>
      ({ "text/html": html, "text/uri-list": uri, "text/plain": plain })[type] ?? "",
  } as unknown as DataTransfer;
}

afterEach(() => vi.unstubAllGlobals());

describe("direct picture drag extraction", () => {
  it("prefers the file list without importing duplicate item entries", () => {
    const file = new File(["local bytes"], "diagram.png", { type: "image/png" });
    const getAsFile = vi.fn(() => file);
    const drop = transfer({
      files: [file],
      items: [{ kind: "file", getAsFile }],
      types: ["Files"],
    });
    expect(isPictureDrag(drop)).toBe(true);
    expect(readPictureDrop(drop)).toEqual({ kind: "files", files: [file] });
    expect(getAsFile).not.toHaveBeenCalled();
  });

  it("reads file items when the browser file list is empty", () => {
    const file = new File(["image"], "photo.webp", { type: "image/webp" });
    const drop = transfer({
      items: [
        { kind: "string", getAsFile: () => null },
        { kind: "file", getAsFile: () => file },
        { kind: "file", getAsFile: () => null },
      ],
    });
    expect(isPictureDrag(drop)).toBe(true);
    expect(readPictureDrop(drop)).toEqual({ kind: "files", files: [file] });
  });

  it("uses the image src rather than its wrapping page link, decoding HTML entities", () => {
    const drop = transfer({
      types: ["text/html", "text/uri-list"],
      html: '<a href="https://example.com/article"><img src="https://images.example.com/photo.png?width=700&amp;height=400"></a>',
      uri: "https://example.com/article",
    });
    expect(readPictureDrop(drop)).toEqual({
      kind: "url",
      url: "https://images.example.com/photo.png?width=700&height=400",
    });
  });

  it("accepts image links while leaving ordinary text and page links alone", () => {
    expect(
      readPictureDrop(transfer({ uri: "# image\r\nhttps://images.example.com/cat.JPG?width=640" })),
    ).toEqual({ kind: "url", url: "https://images.example.com/cat.JPG?width=640" });
    expect(
      isPictureDrag(
        transfer({ types: ["text/plain"], plain: "https://images.example.com/photo.webp" }),
      ),
    ).toBe(true);
    expect(readPictureDrop(transfer({ plain: "https://example.com/article" }))).toEqual({
      kind: "none",
    });
    expect(
      readPictureDrop(
        transfer({
          html: '<a href="https://example.com/article">Read this</a>',
          uri: "https://example.com/article",
        }),
      ),
    ).toEqual({ kind: "none" });
    expect(isPictureDrag(transfer({ plain: "A new thought" }))).toBe(false);
  });

  it("recognizes protected browser image formats without requiring their payload during drag-over", () => {
    expect(isPictureDrag(transfer({ types: ["text/html", "text/uri-list"] }))).toBe(true);
    expect(readPictureDrop(transfer({ types: ["text/html", "text/uri-list"] }))).toEqual({
      kind: "none",
    });
  });

  it.each([
    "http://images.example.com/picture.png",
    "https://localhost/picture.png",
    "https://machine.local/picture.png",
    "https://192.168.1.3/picture.png",
    "https://10.0.0.2/picture.png",
    "https://127.0.0.1/picture.png",
    "https://0x7f000001/picture.png",
    "https://[::1]/picture.png",
    "https://[fd00::2]/picture.png",
    "https://user:secret@images.example.com/picture.png",
    "https://images.example.com/picture.png?access_token=secret",
    "https://images.example.com/picture.png?X-Amz-Signature=secret",
    "https://images.example.com:8443/picture.png",
    "data:image/png;base64,aGVsbG8=",
    "blob:https://example.com/object-id",
  ])("refuses private or credentialed image sources without fetching: %s", async (source) => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const result = readPictureDrop(transfer({ html: `<img src="${source}">` }));
    expect(result.kind).toBe("unsupported");
    await expect(fetchDroppedPicture(source)).rejects.toThrow(/drag its PNG, JPEG, or WebP file/);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("public web picture download", () => {
  it("downloads anonymously with a deadline and returns a caption-friendly local file", async () => {
    const fetch = vi.fn().mockResolvedValue(
      new Response(new Uint8Array([137, 80, 78, 71]), {
        headers: { "content-type": "image/png" },
      }),
    );
    vi.stubGlobal("fetch", fetch);
    const file = await fetchDroppedPicture(
      "https://images.example.com/Monarch_butterfly.png#preview",
    );
    expect(file.name).toBe("Monarch butterfly.png");
    expect(file.type).toBe("image/png");
    expect(file.size).toBe(4);
    expect(fetch).toHaveBeenCalledWith(
      "https://images.example.com/Monarch_butterfly.png",
      expect.objectContaining({
        mode: "cors",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        redirect: "error",
        signal: expect.any(AbortSignal),
      }),
    );
  });

  it("supports image endpoints without filename extensions when the drag identifies an image", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(new Uint8Array([255, 216, 255]), {
          headers: { "content-type": "image/jpeg; charset=binary" },
        }),
      ),
    );
    const result = readPictureDrop(
      transfer({ html: '<img src="https://images.example.com/thumbnail?id=3">' }),
    );
    expect(result.kind).toBe("url");
    const file = await fetchDroppedPicture("https://images.example.com/thumbnail?id=3");
    expect(file.name).toBe("Imported picture.jpg");
  });

  it("gives a save-and-drag alternative when a website blocks direct import", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("CORS")));
    await expect(fetchDroppedPicture("https://images.example.com/photo.png")).rejects.toThrow(
      /Save the picture and drag/,
    );
  });

  it("refuses non-image responses and unsupported image formats", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response("<html>Login</html>", { headers: { "content-type": "text/html" } }),
      )
      .mockResolvedValueOnce(new Response("GIF89a", { headers: { "content-type": "image/gif" } }));
    vi.stubGlobal("fetch", fetch);
    await expect(fetchDroppedPicture("https://images.example.com/photo.png")).rejects.toThrow(
      /didn't provide a PNG/,
    );
    await expect(fetchDroppedPicture("https://images.example.com/photo.png")).rejects.toThrow(
      /didn't provide a PNG/,
    );
  });

  it("refuses oversized declared content before retaining it", async () => {
    const cancel = vi.fn();
    const response = new Response(new ReadableStream({ cancel }), {
      headers: { "content-type": "image/png", "content-length": String(11 * 1024 * 1024) },
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
    await expect(fetchDroppedPicture("https://images.example.com/photo.png")).rejects.toThrow(
      /10 MB/,
    );
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("bounds streamed bytes even when content length is missing", async () => {
    const cancel = vi.fn();
    const response = new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array(6 * 1024 * 1024));
          controller.enqueue(new Uint8Array(6 * 1024 * 1024));
        },
        cancel,
      }),
      { headers: { "content-type": "image/webp" } },
    );
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
    await expect(fetchDroppedPicture("https://images.example.com/photo.webp")).rejects.toThrow(
      /10 MB/,
    );
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("reports an interrupted or empty picture without creating a file", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          new ReadableStream({
            start(controller) {
              controller.error(new Error("interrupted"));
            },
          }),
          { headers: { "content-type": "image/png" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(new Uint8Array(), { headers: { "content-type": "image/png" } }),
      );
    vi.stubGlobal("fetch", fetch);
    await expect(fetchDroppedPicture("https://images.example.com/photo.png")).rejects.toThrow(
      /interrupted/,
    );
    await expect(fetchDroppedPicture("https://images.example.com/photo.png")).rejects.toThrow(
      /empty/,
    );
  });
});
