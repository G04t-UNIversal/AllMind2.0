import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useLocalVoice } from "./useLocalVoice";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
function setup(getUserMedia: ReturnType<typeof vi.fn>) {
  const context = {
    state: "running",
    resume: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
  };
  vi.stubGlobal(
    "AudioContext",
    class {
      constructor() {
        return context;
      }
    },
  );
  vi.stubGlobal(
    "MediaRecorder",
    class {
      state = "inactive";
      onstop: (() => void) | null = null;
      static isTypeSupported() {
        return true;
      }
      start() {
        this.state = "recording";
      }
      stop() {
        this.state = "inactive";
        this.onstop?.();
      }
    },
  );
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({ json: async () => ({ installed: true, busy: false }) }),
  );
}

describe("microphone resource safety", () => {
  it("shows permission denial without changing the draft", async () => {
    setup(vi.fn().mockRejectedValue(new DOMException("Denied", "NotAllowedError")));
    const draft = vi.fn();
    const { result } = renderHook(() => useLocalVoice("map:one", draft));
    await act(() => result.current.record());
    expect(result.current.error).toContain("Microphone access was denied");
    expect(result.current.phase).toBe("idle");
    expect(draft).not.toHaveBeenCalled();
  });
  it("releases a late microphone grant after the inquiry changes", async () => {
    let grant!: (value: unknown) => void;
    const getMedia = vi.fn().mockImplementation(
      () =>
        new Promise((resolve) => {
          grant = resolve;
        }),
    );
    setup(getMedia);
    const stop = vi.fn(),
      draft = vi.fn();
    const { result, rerender } = renderHook(({ id }) => useLocalVoice(id, draft), {
      initialProps: { id: "one" },
    });
    let recording!: Promise<void>;
    act(() => {
      recording = result.current.record();
    });
    await waitFor(() => expect(getMedia).toHaveBeenCalledOnce());
    rerender({ id: "two" });
    await act(async () => {
      grant({ getTracks: () => [{ stop }] });
      await recording;
    });
    expect(stop).toHaveBeenCalledOnce();
    expect(draft).not.toHaveBeenCalled();
    expect(result.current.phase).toBe("idle");
  });
  it("stops microphone tracks on cancel and unmount without transcribing", async () => {
    const stop = vi.fn();
    setup(vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] }));
    const draft = vi.fn();
    const { result, unmount } = renderHook(() => useLocalVoice("one", draft));
    await act(() => result.current.record());
    expect(result.current.phase).toBe("recording");
    act(() => result.current.stop());
    expect(stop).toHaveBeenCalledOnce();
    expect(draft).not.toHaveBeenCalled();
    await act(() => result.current.record());
    unmount();
    expect(stop).toHaveBeenCalledTimes(2);
    expect(draft).not.toHaveBeenCalled();
  });
});
