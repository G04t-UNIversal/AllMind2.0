import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";
import { handleChatGptRequest } from "./lib/chatgpt.server";
import { handleVisualsRequest } from "./lib/visuals.server";
import { handleVoiceRequest } from "./lib/voice.server";
import { rejectNonLocalRequest } from "./lib/local-request.server";

type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(response: Response): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isH3SwallowedErrorBody(body)) return response;

  console.error(consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`));
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function isH3SwallowedErrorBody(body: string): boolean {
  try {
    const payload = JSON.parse(body) as { unhandled?: unknown; message?: unknown };
    return payload.unhandled === true && payload.message === "HTTPError";
  } catch {
    return false;
  }
}

export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    try {
      const rejected = rejectNonLocalRequest(request);
      if (rejected) return rejected;
      const voiceResponse = await handleVoiceRequest(request);
      if (voiceResponse) return voiceResponse;
      if (request.method === "POST" && new URL(request.url).pathname.startsWith("/_serverFn/")) {
        const body = await boundedTutorBody(request);
        if (body instanceof Response) return body;
        request = body;
      }
      const visualResponse = await handleVisualsRequest(request);
      if (visualResponse) return visualResponse;
      const accountResponse = await handleChatGptRequest(request);
      if (accountResponse) return accountResponse;
      const handler = await getServerEntry();
      const response = await handler.fetch(request, env, ctx);
      return await normalizeCatastrophicSsrResponse(response);
    } catch (error) {
      console.error(error);
      return new Response(renderErrorPage(), {
        status: 500,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
  },
};

// Three 2 MiB images use about 8.4 MiB as base64, plus lesson context. Bound
// both declared and chunked POST bodies without relying on a Content-Length.
export async function boundedTutorBody(request: Request): Promise<Request | Response> {
  const limit = 10 * 1024 * 1024;
  const tooLarge = () =>
    Response.json(
      {
        error: "This lesson request is too large. Attach up to 3 images, each no larger than 2 MB.",
      },
      { status: 413 },
    );
  if (Number(request.headers.get("content-length")) > limit) return tooLarge();
  if (!request.body) return request;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit) {
        await reader.cancel();
        return tooLarge();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const body = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.length;
  }
  // Nitro's Vite runner can provide a Request facade from another realm.
  // Passing that object to Node's Request constructor trips private-field
  // brand checks. Copy only the public request data into a native Request.
  return new Request(request.url, {
    method: request.method,
    headers: Array.from(request.headers.entries()),
    body,
    signal: request.signal,
  });
}
