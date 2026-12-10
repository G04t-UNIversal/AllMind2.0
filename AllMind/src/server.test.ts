// @vitest-environment node
import { describe, expect, it } from "vitest";
import { boundedTutorBody } from "./server";
describe("local tutor request body bounds", () => {
  it("preserves a complete image-sized request larger than 1 MB", async () => {
    const body = JSON.stringify({ data: "x".repeat(8_500_000) });
    const request = new Request("http://127.0.0.1:3000/_serverFn/test", {
      method: "POST",
      body,
      headers: { "Content-Type": "application/json" },
    });
    const result = await boundedTutorBody(request);
    expect(result).toBeInstanceOf(Request);
    expect(await result.text()).toBe(body);
  });
  it("reconstructs a request facade without Node private-field brand checks", async () => {
    const native = new Request("http://127.0.0.1:3001/_serverFn/test", {
      method: "POST",
      body: '{"question":"Why?"}',
      headers: {
        "Content-Type": "application/json",
        Origin: "http://127.0.0.1:3001",
        "x-tsr-serverFn": "true",
      },
    });
    const facade = new Proxy(native, {
      get(target, key) {
        const value = Reflect.get(target, key, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const result = await boundedTutorBody(facade);
    expect(result).toBeInstanceOf(Request);
    expect(result.url).toBe(native.url);
    expect((result as Request).method).toBe("POST");
    expect(result.headers.get("content-type")).toBe("application/json");
    expect(result.headers.get("origin")).toBe("http://127.0.0.1:3001");
    expect(result.headers.get("x-tsr-serverFn")).toBe("true");
    expect(await result.text()).toBe('{"question":"Why?"}');
  });
  it("rejects an oversized declared body before reading it", async () => {
    const request = new Request("http://127.0.0.1:3000/_serverFn/test", {
      method: "POST",
      body: "x",
      headers: { "Content-Length": String(11 * 1024 * 1024) },
    });
    expect(((await boundedTutorBody(request)) as Response).status).toBe(413);
  });
  it("preserves cancellation when rebuilding a bounded request", async () => {
    const controller = new AbortController();
    const request = new Request("http://127.0.0.1:3000/_serverFn/test", {
      method: "POST",
      body: "{}",
      signal: controller.signal,
    });
    const result = await boundedTutorBody(request);
    expect(result).toBeInstanceOf(Request);
    controller.abort();
    expect((result as Request).signal.aborted).toBe(true);
  });
  it("also rejects oversized chunked bodies with no length header", async () => {
    let cancelled = false;
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(6 * 1024 * 1024));
        controller.enqueue(new Uint8Array(5 * 1024 * 1024));
      },
      cancel() {
        cancelled = true;
      },
    });
    const request = new Request("http://127.0.0.1:3000/_serverFn/test", {
      method: "POST",
      body: stream,
      duplex: "half",
    } as RequestInit);
    expect(((await boundedTutorBody(request)) as Response).status).toBe(413);
    expect(cancelled).toBe(true);
  });
});
