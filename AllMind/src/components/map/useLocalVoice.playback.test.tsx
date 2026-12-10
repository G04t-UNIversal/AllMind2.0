import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLocalVoice } from "./useLocalVoice";

const mock = vi.hoisted(() => ({ events: vi.fn() }));
vi.mock("@/lib/voice-client", async (original) => ({
  ...(await original<typeof import("@/lib/voice-client")>()),
  voiceEvents: mock.events,
}));

interface FakeSource {
  buffer: AudioBuffer | null;
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
  connect: ReturnType<typeof vi.fn>;
  onended: (() => void) | null;
}
function setup() {
  const sources: FakeSource[] = [];
  const context = {
    state: "running",
    currentTime: 0,
    destination: {},
    resume: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
    decodeAudioData: vi.fn().mockResolvedValue({
      duration: 0.96,
      sampleRate: 24000,
      getChannelData: () => new Float32Array(23040),
    }),
    createBuffer: vi.fn((_channels: number, length: number, rate: number) => {
      const samples = new Float32Array(length);
      return { duration: length / rate, sampleRate: rate, getChannelData: () => samples };
    }),
    createBufferSource: vi.fn(() => {
      const source: FakeSource = {
        buffer: null,
        start: vi.fn(),
        stop: vi.fn(),
        connect: vi.fn(),
        onended: null,
      };
      sources.push(source);
      return source;
    }),
  };
  vi.stubGlobal(
    "AudioContext",
    class {
      constructor() {
        return context;
      }
    },
  );
  let emit!: (event: Record<string, unknown>) => Promise<void>;
  let complete!: () => void;
  mock.events.mockImplementation(async (_path, _data, _signal, callback) => {
    emit = callback;
    await new Promise<void>((resolve) => {
      complete = resolve;
    });
  });
  return {
    context,
    sources,
    emit: () => emit({ kind: "audio", audio: "YQ==" }),
    complete: () => complete(),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  localStorage.setItem("allmind-voice-speed", "1");
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("streamed local voice playback", () => {
  it("defaults to 1.25x, shortens playback, and remembers a supported speed", async () => {
    localStorage.removeItem("allmind-voice-speed");
    const playback = setup();
    const view = renderHook(() => useLocalVoice("one", vi.fn()));
    expect(view.result.current.speed).toBe(1.25);
    let reading!: Promise<void>;
    await act(async () => {
      reading = view.result.current.read("Reply", "turn");
      await Promise.resolve();
    });
    await act(playback.emit);
    await act(playback.emit);
    await act(async () => {
      playback.complete();
      await reading;
    });
    const duration = playback.sources.reduce((sum, source) => sum + source.buffer!.duration, 0);
    expect(duration).toBeCloseTo(1.92 / 1.25, 4);
    act(() => {
      view.result.current.stop();
      view.result.current.setSpeed(1.5);
    });
    expect(localStorage.getItem("allmind-voice-speed")).toBe("1.5");
    act(() => view.result.current.setSpeed(99));
    expect(view.result.current.speed).toBe(1.5);
    view.unmount();
    const next = renderHook(() => useLocalVoice("two", vi.fn()));
    expect(next.result.current.speed).toBe(1.5);
  });
  it("prebuffers two chunks, preserves order, and re-buffers after an underrun", async () => {
    const playback = setup();
    const { result } = renderHook(() => useLocalVoice("one", vi.fn()));
    let reading!: Promise<void>;
    await act(async () => {
      reading = result.current.read("A reply", "turn");
      await Promise.resolve();
    });
    await act(playback.emit);
    expect(result.current.phase).toBe("generating");
    expect(playback.sources).toHaveLength(0);
    await act(playback.emit);
    expect(result.current.phase).toBe("playing");
    expect(playback.sources).toHaveLength(2);
    expect(playback.sources[0]!.start).toHaveBeenCalledWith(0.08);
    expect(playback.sources[1]!.start).toHaveBeenCalledWith(1.04);

    playback.context.currentTime = 2.1;
    act(() => {
      playback.sources[0]!.onended?.();
      playback.sources[1]!.onended?.();
    });
    expect(result.current.phase).toBe("generating");
    await act(playback.emit);
    expect(playback.sources).toHaveLength(2);
    await act(playback.emit);
    expect(playback.sources).toHaveLength(4);
    expect(playback.sources[2]!.start).toHaveBeenCalledWith(2.18);
    await act(async () => {
      playback.complete();
      await reading;
    });
  });

  it("plays a completed short response without waiting for the prebuffer target", async () => {
    const playback = setup();
    const { result } = renderHook(() => useLocalVoice("one", vi.fn()));
    let reading!: Promise<void>;
    await act(async () => {
      reading = result.current.read("Short reply", "turn");
      await Promise.resolve();
    });
    await act(playback.emit);
    expect(playback.sources).toHaveLength(0);
    await act(async () => {
      playback.complete();
      await reading;
    });
    expect(playback.sources).toHaveLength(1);
    expect(result.current.phase).toBe("playing");
    playback.context.currentTime = 1.1;
    act(() => playback.sources[0]!.onended?.());
    expect(result.current.phase).toBe("idle");
    expect(result.current.turnId).toBeNull();
  });

  it("bounds scheduled audio and drops queued and late segments on Stop", async () => {
    const playback = setup();
    const { result } = renderHook(() => useLocalVoice("one", vi.fn()));
    let reading!: Promise<void>;
    await act(async () => {
      reading = result.current.read("Long reply", "turn");
      await Promise.resolve();
    });
    for (let index = 0; index < 20; index++) await act(playback.emit);
    expect(playback.sources.length).toBeLessThanOrEqual(7);
    act(() => result.current.stop());
    playback.sources.forEach((source) => expect(source.stop).toHaveBeenCalledOnce());
    const count = playback.sources.length;
    playback.context.currentTime = 100;
    await act(async () => {
      await playback.emit();
      playback.complete();
      await reading;
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(playback.sources).toHaveLength(count);
    expect(result.current.phase).toBe("idle");
  });

  it("discards a decoded segment that arrives after switching inquiries", async () => {
    const playback = setup();
    let decoded!: (value: { duration: number }) => void;
    playback.context.decodeAudioData.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          decoded = resolve;
        }),
    );
    const { result, rerender } = renderHook(({ id }) => useLocalVoice(id, vi.fn()), {
      initialProps: { id: "one" },
    });
    let reading!: Promise<void>, chunk!: Promise<void>;
    await act(async () => {
      reading = result.current.read("Reply", "turn");
      await Promise.resolve();
    });
    await act(async () => {
      chunk = playback.emit();
      await Promise.resolve();
    });
    rerender({ id: "two" });
    await act(async () => {
      decoded({ duration: 0.96 });
      await chunk;
      playback.complete();
      await reading;
    });
    expect(playback.sources).toHaveLength(0);
    expect(result.current.phase).toBe("idle");
  });
});
