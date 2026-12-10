// @vitest-environment node
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPreviewAlias, startPreviewAlias } from "./preview-alias.mjs";

const http = vi.hoisted(() => ({ createServer: vi.fn(), request: vi.fn() }));
vi.mock("node:http", () => http);

let server;
let handler;
beforeEach(() => {
  http.request.mockReset();
  server = new EventEmitter();
  server.listen = vi.fn();
  server.unref = vi.fn();
  http.createServer.mockImplementation((callback) => {
    handler = callback;
    return server;
  });
});

function incoming(overrides = {}) {
  return Object.assign(new PassThrough(), {
    headers: { host: "127.0.0.1:3001", origin: "http://127.0.0.1:3001" },
    url: "/_serverFn/public-test",
    method: "POST",
    ...overrides,
  });
}
function outgoing() {
  const response = new PassThrough();
  response.headersSent = false;
  response.writeHead = vi.fn(() => {
    response.headersSent = true;
    return response;
  });
  return response;
}

describe("preview origin compatibility", () => {
  it("streams opaque request/response bytes to the fixed main backend, retaining Host and Origin", async () => {
    createPreviewAlias();
    const upload = new PassThrough();
    const sent = [];
    upload.on("data", (chunk) => sent.push(chunk));
    let reply;
    http.request.mockImplementation((_options, callback) => {
      reply = callback;
      return upload;
    });
    const request = incoming();
    const response = outgoing();
    const received = [];
    response.on("data", (chunk) => received.push(chunk));
    handler(request, response);
    const payload = Buffer.from([0, 1, 127, 255]);
    request.end(payload);
    const remote = Object.assign(new PassThrough(), {
      statusCode: 200,
      headers: { "content-type": "application/octet-stream" },
    });
    reply(remote);
    remote.end(payload);
    await new Promise((resolve) => response.once("finish", resolve));
    const options = http.request.mock.calls[0][0];
    expect(options).toMatchObject({
      hostname: "127.0.0.1",
      port: 3000,
      path: "/_serverFn/public-test",
      method: "POST",
      headers: { host: "127.0.0.1:3001", origin: "http://127.0.0.1:3001" },
    });
    expect(Buffer.concat(sent)).toEqual(payload);
    expect(Buffer.concat(received)).toEqual(payload);
    expect(response.writeHead).toHaveBeenCalledWith(200, remote.headers);
  });

  it.each([
    { headers: { host: "evil.example" } },
    { url: "http://evil.example/" },
    { url: "//evil.example/" },
  ])("rejects a non-local host or absolute request target before forwarding: %j", (overrides) => {
    createPreviewAlias();
    const response = outgoing();
    handler(incoming(overrides), response);
    expect(response.writeHead).toHaveBeenCalledWith(403, expect.any(Object));
    expect(http.request).not.toHaveBeenCalled();
  });

  it("retains a foreign Origin for the backend to reject instead of making it same-origin", () => {
    createPreviewAlias();
    http.request.mockReturnValue(new PassThrough());
    handler(
      incoming({ headers: { host: "127.0.0.1:3001", origin: "https://evil.example" } }),
      outgoing(),
    );
    expect(http.request.mock.calls[0][0].headers.origin).toBe("https://evil.example");
  });

  it("ends an interrupted request upstream and returns an ordinary recovery message on backend failure", () => {
    createPreviewAlias();
    const upload = new PassThrough();
    const destroy = vi.spyOn(upload, "destroy");
    http.request.mockReturnValue(upload);
    const request = incoming();
    const response = outgoing();
    handler(request, response);
    request.emit("aborted");
    expect(destroy).toHaveBeenCalled();
    upload.emit("error", new Error("private diagnostic"));
    expect(response.writeHead).toHaveBeenCalledWith(503, expect.any(Object));
    expect(response.read().toString()).not.toContain("private diagnostic");
  });

  it("binds only loopback and leaves the main app running when the preview port is occupied", () => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    startPreviewAlias();
    expect(server.listen).toHaveBeenCalledWith(3001, "127.0.0.1", expect.any(Function));
    expect(() => server.emit("error", { code: "EADDRINUSE" })).not.toThrow();
    expect(warning).toHaveBeenCalledWith(expect.stringContaining("3000"));
    server.listen.mock.calls[0][2]();
    expect(server.unref).toHaveBeenCalled();
    warning.mockRestore();
  });
});
