import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { access } from "node:fs/promises";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { rejectNonLocalRequest } from "./local-request.server";

const voiceRoot = resolve(process.cwd(), "../Local-Voice");
const MAX_BODY = 2_700_000;
const MAX_OUTPUT_LINE = 4_000_000;
const idleMs = 5 * 60_000;
let worker: ChildProcessWithoutNullStreams | null = null;
let idle: ReturnType<typeof setTimeout> | undefined;
let pending: {
  id: string;
  emit: (value: Record<string, unknown>) => void;
  finish: () => void;
  fail: (message: string) => void;
} | null = null;

function stopWorker(message = "Voice stopped.") {
  clearTimeout(idle);
  const child = worker;
  worker = null;
  pending?.fail(message);
  child?.kill("SIGKILL");
}

function getWorker() {
  if (worker) return worker;
  const child = spawn(resolve(voiceRoot, "voice"), ["worker"], {
    cwd: voiceRoot,
    stdio: ["pipe", "pipe", "pipe"],
  });
  worker = child;
  let buffer = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (data: string) => {
    buffer += data;
    if (buffer.length > MAX_OUTPUT_LINE && !buffer.includes("\n")) {
      stopWorker("Local voice returned too much data. Try a shorter reply.");
      return;
    }
    let newline: number;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      if (line.length > MAX_OUTPUT_LINE) {
        stopWorker("Local voice returned too much data.");
        return;
      }
      try {
        const value = JSON.parse(line) as Record<string, unknown>;
        if (value["id"] !== pending?.id) continue;
        if (value["kind"] === "done") pending?.finish();
        else if (value["kind"] === "error")
          pending?.fail(
            value["code"] === "no_speech"
              ? "No speech was detected. Try speaking closer to the microphone."
              : value["code"] === "unstable_speech"
                ? "The voice model couldn't finish this passage clearly. Try Listen again. Your explanation is saved."
                : "Local voice failed. Try again or check the Local-Voice installation.",
          );
        else pending?.emit(value);
      } catch {
        stopWorker("The local voice process returned an invalid response.");
        return;
      }
    }
  });
  // Drain library diagnostics without logging learner content or audio.
  child.stderr.resume();
  child.on("error", () => {
    if (worker === child)
      stopWorker("Local voice could not start. Check the Local-Voice installation.");
  });
  child.on("exit", () => {
    if (worker === child) stopWorker("Local voice stopped unexpectedly. Please try again.");
  });
  child.stdin.on("error", () => {
    if (worker === child)
      stopWorker("Local voice could not receive this request. Please try again.");
  });
  return child;
}

export async function readVoiceBody(request: Request): Promise<Record<string, unknown>> {
  if (!request.headers.get("content-type")?.startsWith("application/json"))
    throw new Error("Send voice requests as JSON.");
  if (Number(request.headers.get("content-length")) > MAX_BODY)
    throw new Error("Recording too large. Keep it under 60 seconds.");
  const reader = request.body?.getReader();
  if (!reader) throw new Error("Voice request is empty.");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY) {
        await reader.cancel();
        throw new Error("Recording too large. Keep it under 60 seconds.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const data: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (!data || typeof data !== "object" || Array.isArray(data))
    throw new Error("Invalid voice request.");
  return data as Record<string, unknown>;
}

function taskStream(
  action: "speak" | "transcribe",
  data: Record<string, unknown>,
  signal: AbortSignal,
) {
  const id = randomUUID();
  let cancelTask = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      clearTimeout(idle);
      const encoder = new TextEncoder();
      let finished = false;
      let cancelled = false;
      const send = (value: Record<string, unknown>) => {
        if (!cancelled) controller.enqueue(encoder.encode(`${JSON.stringify(value)}\n`));
      };
      const timer = setTimeout(
        () => stopWorker("Local voice took too long. Try a shorter recording or reply."),
        180_000,
      );
      const end = (error?: string) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        signal.removeEventListener("abort", cancelTask);
        pending = null;
        send(error ? { kind: "error", error } : { kind: "done" });
        if (!cancelled) controller.close();
        idle = setTimeout(() => stopWorker(), idleMs);
        idle.unref();
      };
      pending = { id, emit: send, finish: () => end(), fail: (message) => end(message) };
      cancelTask = () => {
        if (!finished) {
          cancelled = true;
          stopWorker();
        }
      };
      signal.addEventListener("abort", cancelTask, { once: true });
      if (signal.aborted) {
        cancelTask();
        return;
      }
      getWorker().stdin.write(`${JSON.stringify({ ...data, action, id })}\n`);
    },
    cancel() {
      cancelTask();
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson",
      "Cache-Control": "no-store",
      "X-Accel-Buffering": "no",
    },
  });
}

export async function handleVoiceRequest(request: Request): Promise<Response | null> {
  const path = new URL(request.url).pathname;
  if (!path.startsWith("/api/voice/")) return null;
  const rejected = rejectNonLocalRequest(request);
  if (rejected) return rejected;
  if (path === "/api/voice/status" && request.method === "GET") {
    const installed = await Promise.all([
      access(resolve(voiceRoot, ".venv/bin/python")),
      access(resolve(voiceRoot, "worker.py")),
      access(resolve(voiceRoot, "models.lock.json")),
    ]).then(
      () => true,
      () => false,
    );
    return Response.json(
      { installed, running: !!worker, busy: !!pending },
      { headers: { "Cache-Control": "no-store" } },
    );
  }
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  if (path === "/api/voice/stop") {
    stopWorker();
    return Response.json({ stopped: true });
  }
  if (path !== "/api/voice/speak" && path !== "/api/voice/transcribe")
    return new Response("Not found", { status: 404 });
  try {
    const data = await readVoiceBody(request);
    if (path.endsWith("/speak")) {
      if (typeof data["text"] !== "string" || !data["text"].trim() || data["text"].length > 6000)
        throw new Error("Choose a reply of up to 6,000 characters to read aloud.");
    } else {
      const audio = data["audio"];
      if (
        typeof audio !== "string" ||
        audio.length > 2_600_000 ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(audio)
      )
        throw new Error("Invalid recording. Please record again.");
      const wav = Buffer.from(audio, "base64");
      if (
        wav.length < 44 ||
        wav.toString("ascii", 0, 4) !== "RIFF" ||
        wav.toString("ascii", 8, 12) !== "WAVE"
      )
        throw new Error("Invalid recording. Please record again.");
    }
    if (pending)
      return Response.json(
        { error: "Local voice is busy in another request. Stop it or try again shortly." },
        { status: 409 },
      );
    return taskStream(
      path.endsWith("/speak") ? "speak" : "transcribe",
      path.endsWith("/speak") ? { text: data["text"] } : { audio: data["audio"] },
      request.signal,
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Invalid voice request." },
      { status: 400 },
    );
  }
}
