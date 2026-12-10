import { createServer, request } from "node:http";

const previewHost = "127.0.0.1:3001";

/** Keep maps made at the preview origin usable through the same local backend. */
export function createPreviewAlias() {
  return createServer((incoming, outgoing) => {
    // Accept only this local origin and ordinary origin-form request targets.
    // The backend independently checks its reconstructed URL and request origin.
    if (
      incoming.headers.host !== previewHost ||
      !incoming.url?.startsWith("/") ||
      incoming.url.startsWith("//")
    ) {
      outgoing.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
      outgoing.end("Open AllMind at http://127.0.0.1:3001.");
      return;
    }

    const upstream = request(
      {
        hostname: "127.0.0.1",
        port: 3000,
        path: incoming.url,
        method: incoming.method,
        // Retain Host and Origin so a 3001 request remains same-origin and the
        // backend's protection also rejects cross-origin mutation requests.
        headers: incoming.headers,
      },
      (response) => {
        outgoing.writeHead(response.statusCode ?? 502, response.headers);
        response.on("error", () => outgoing.destroy());
        response.pipe(outgoing);
      },
    );
    upstream.on("error", () => {
      if (outgoing.headersSent) outgoing.destroy();
      else {
        outgoing.writeHead(503, { "content-type": "text/plain; charset=utf-8" });
        outgoing.end("AllMind is starting. Please try again in a moment.");
      }
    });
    incoming.on("aborted", () => upstream.destroy());
    incoming.on("error", () => upstream.destroy());
    outgoing.on("close", () => {
      if (!outgoing.writableEnded) upstream.destroy();
    });
    incoming.pipe(upstream);
  });
}

export function startPreviewAlias() {
  const alias = createPreviewAlias();
  alias.on("error", (error) => {
    if (error.code === "EADDRINUSE") {
      console.warn(
        "AllMind is running at http://127.0.0.1:3000. Port 3001 is already in use, so its preview address is unavailable.",
      );
    } else {
      console.warn(
        "AllMind is running at http://127.0.0.1:3000. Its optional preview address could not start.",
      );
    }
  });
  alias.listen(3001, "127.0.0.1", () => alias.unref());
  return alias;
}
