// @vitest-environment node
import { describe, expect, it } from "vitest";
import { readChatGptTutorResponse } from "./chatgpt-inference.server";

function stream(events: unknown[], chunkSize = 11) {
  const bytes = new TextEncoder().encode(
    events.map((event) => `data: ${JSON.stringify(event)}\r\n\r\n`).join(""),
  );
  return new Response(
    new ReadableStream({
      start(controller) {
        for (let i = 0; i < bytes.length; i += chunkSize)
          controller.enqueue(bytes.slice(i, i + chunkSize));
        controller.close();
      },
    }),
    { headers: { "content-type": "text/event-stream" } },
  );
}

describe("ChatGPT subscription response stream", () => {
  it("accepts a completed event stream when the network omits Content-Type", async () => {
    const original = stream([
      { type: "response.output_text.delta", delta: "{}" },
      { type: "response.completed", response: { status: "completed" } },
    ]);
    expect(await readChatGptTutorResponse(new Response(original.body))).toBe("{}");
  });

  it("handles UTF-8 and CR/LF split across arbitrary network chunks", async () => {
    expect(
      await readChatGptTutorResponse(
        stream(
          [
            { type: "response.output_text.delta", delta: '{"explanation":"Grow 🌱' },
            { type: "response.output_text.delta", delta: '"}' },
            { type: "response.completed", response: { status: "completed" } },
          ],
          1,
        ),
      ),
    ).toBe('{"explanation":"Grow 🌱"}');
  });

  it("uses the final completed output instead of double-appending streamed text", async () => {
    expect(
      await readChatGptTutorResponse(
        stream([
          { type: "response.output_text.delta", delta: "partial" },
          {
            type: "response.completed",
            response: {
              status: "completed",
              output: [
                { type: "reasoning", content: [] },
                { type: "message", content: [{ type: "output_text", text: "complete" }] },
              ],
            },
          },
        ]),
      ),
    ).toBe("complete");
  });

  it("rejects a subscription limit arriving after partial tutor text", async () => {
    await expect(
      readChatGptTutorResponse(
        stream([
          { type: "response.output_text.delta", delta: "partial reply" },
          {
            type: "response.failed",
            response: {
              error: {
                code: "subscription_sharing_usage_limit_exceeded",
                message: "private upstream details",
              },
            },
          },
        ]),
      ),
    ).rejects.toMatchObject({ status: 429, code: "subscription_sharing_usage_limit_exceeded" });
  });

  it.each(["response.incomplete", "error"])("rejects terminal %s events", async (type) => {
    await expect(
      readChatGptTutorResponse(stream([{ type, response: { error: { code: "other" } } }])),
    ).rejects.toBeInstanceOf(Error);
  });

  it("rejects interrupted streams even when they contain usable-looking JSON", async () => {
    await expect(
      readChatGptTutorResponse(
        stream([{ type: "response.output_text.delta", delta: '{"action":"ask"}' }]),
      ),
    ).rejects.toMatchObject({ code: "interrupted_reply" });
  });

  it("requires a real completed event rather than a DONE marker", async () => {
    const response = new Response(
      'data: {"type":"response.output_text.delta","delta":"{}"}\n\ndata: [DONE]\n\n',
      { headers: { "content-type": "text/event-stream" } },
    );
    await expect(readChatGptTutorResponse(response)).rejects.toMatchObject({
      code: "interrupted_reply",
    });
  });

  it("sanitizes HTTP errors rather than displaying provider details", async () => {
    const response = Response.json(
      { error: { message: "secret upstream details" } },
      { status: 503 },
    );
    await expect(readChatGptTutorResponse(response)).rejects.toMatchObject({
      status: 503,
      message: "The tutor could not finish its reply. Please try again.",
    });
  });
});

it("explains unsupported vision without changing models or exposing provider details", async () => {
  await expect(
    readChatGptTutorResponse(
      Response.json(
        { error: { code: "unsupported_image", message: "private details" } },
        { status: 400 },
      ),
      { hasImages: true },
    ),
  ).rejects.toMatchObject({
    status: 400,
    message: expect.stringContaining("describe the image in text"),
  });
});
