// @vitest-environment node
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ spawn: vi.fn(), access: vi.fn().mockResolvedValue(undefined) }));
vi.mock("node:child_process", () => ({ spawn: mocks.spawn }));
vi.mock("node:fs/promises", () => ({ access: mocks.access }));
import { handleVoiceRequest, readVoiceBody } from "./voice.server";

function request(path: string, data?: object, origin = "http://127.0.0.1:3000") {
  return new Request(`http://127.0.0.1:3000/api/voice/${path}`, {
    method: data ? "POST" : "GET",
    headers: { Origin: origin, "Content-Type": "application/json" },
    ...(data ? { body: JSON.stringify(data) } : {}),
  });
}
function child() {
  const process = Object.assign(new EventEmitter(), {
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    stdin: new PassThrough(),
    kill: vi.fn(),
  });
  mocks.spawn.mockReturnValue(process);
  return process;
}
afterEach(async () => {
  await handleVoiceRequest(request("stop", {}));
  vi.clearAllMocks();
});

describe("private local voice boundary", () => {
  it("checks installation without loading a model", async () => {
    const response = await handleVoiceRequest(request("status"));
    expect(await response!.json()).toMatchObject({ installed: true, running: false, busy: false });
    expect(mocks.spawn).not.toHaveBeenCalled();
  });
  it("rejects cross-origin and foreign-host requests before spawning", async () => {
    expect(
      (await handleVoiceRequest(request("speak", { text: "Hello" }, "https://evil.example")))!
        .status,
    ).toBe(403);
    const foreign = new Request("http://example.com/api/voice/status");
    expect((await handleVoiceRequest(foreign))!.status).toBe(403);
    expect(mocks.spawn).not.toHaveBeenCalled();
  });
  it("bounds declared and chunked recordings before parsing JSON", async () => {
    const declared = new Request("http://127.0.0.1/api/voice/transcribe", {
      method: "POST",
      body: "{}",
      headers: { "Content-Type": "application/json", "Content-Length": "3000000" },
    });
    await expect(readVoiceBody(declared)).rejects.toThrow("too large");
    let cancelled = false;
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(2_700_001));
      },
      cancel() {
        cancelled = true;
      },
    });
    const chunked = new Request("http://127.0.0.1/api/voice/transcribe", {
      method: "POST",
      body: stream,
      headers: { "Content-Type": "application/json" },
      duplex: "half",
    } as RequestInit);
    await expect(readVoiceBody(chunked)).rejects.toThrow("too large");
    expect(cancelled).toBe(true);
  });
  it("rejects invalid audio and oversized narration without spawning", async () => {
    expect((await handleVoiceRequest(request("transcribe", { audio: "not audio" })))!.status).toBe(
      400,
    );
    expect(
      (await handleVoiceRequest(
        request("transcribe", { audio: Buffer.from("not a WAV file").toString("base64") }),
      ))!.status,
    ).toBe(400);
    expect((await handleVoiceRequest(request("speak", { text: "x".repeat(6001) })))!.status).toBe(
      400,
    );
    expect(mocks.spawn).not.toHaveBeenCalled();
  });
  it("streams speech once, rejects concurrent requests, and reuses a warm worker", async () => {
    const process = child();
    const response = await handleVoiceRequest(
      request("speak", { text: "Hello", action: "malicious", id: "user-id" }),
    );
    const command = JSON.parse(process.stdin.read().toString());
    expect(command).toMatchObject({ action: "speak", text: "Hello" });
    expect(command.id).not.toBe("user-id");
    expect((await handleVoiceRequest(request("speak", { text: "Overlap" })))!.status).toBe(409);
    process.stdout.write(
      JSON.stringify({ id: command.id, kind: "audio", audio: "UklGRg==" }) + "\n",
    );
    process.stdout.write(JSON.stringify({ id: command.id, kind: "done" }) + "\n");
    expect(await response!.text()).toContain('"kind":"audio"');
    const next = await handleVoiceRequest(request("speak", { text: "Again" }));
    const nextCommand = JSON.parse(process.stdin.read().toString());
    process.stdout.write(JSON.stringify({ id: nextCommand.id, kind: "done" }) + "\n");
    expect(await next!.text()).toContain('"kind":"done"');
    expect(mocks.spawn).toHaveBeenCalledTimes(1);
  });
  it("kills generation when the consumer cancels without enqueueing into a closed stream", async () => {
    const process = child();
    const response = await handleVoiceRequest(request("speak", { text: "Hello" }));
    await response!.body!.cancel();
    expect(process.kill).toHaveBeenCalledWith("SIGKILL");
    expect(await (await handleVoiceRequest(request("status")))!.json()).toMatchObject({
      running: false,
      busy: false,
    });
  });
  it("reports worker crashes without exposing stderr or lesson content", async () => {
    const process = child();
    const response = await handleVoiceRequest(request("speak", { text: "Private question" }));
    process.stderr.write("Private diagnostic");
    process.emit("exit", 1);
    const text = await response!.text();
    expect(text).toContain("stopped unexpectedly");
    expect(text).not.toContain("Private");
  });
  it("stops unstable speech with a retry message while keeping the saved explanation intact", async () => {
    const process = child();
    const response = await handleVoiceRequest(request("speak", { text: "A saved explanation" }));
    const command = JSON.parse(process.stdin.read().toString());
    process.stdout.write(
      JSON.stringify({ id: command.id, kind: "error", code: "unstable_speech" }) + "\n",
    );
    expect(await response!.text()).toContain("Your explanation is saved");
  });
});
