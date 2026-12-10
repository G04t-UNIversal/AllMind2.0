import { describe, expect, it, vi } from "vitest";
import { encodeWav, spokenReply, voiceEvents } from "./voice-client";

describe("local voice content", () => {
  it("points to formulas instead of sending raw math markup to the speaking model", () => {
    const text = spokenReply({
      answer: "See \\(\\frac{a}{b}\\) and $$\\ce{C=O}$$. The carbon is positive.",
      blocks: [],
    });
    expect(text).not.toContain("\\frac");
    expect(text).not.toContain("\\ce");
    expect(text).toContain("shown on your map");
    expect(text).toContain("The carbon is positive.");
  });
  it("preserves teaching order without reading raw diagram code or optional checks", () => {
    const text = spokenReply({
      answer: "fallback",
      blocks: [
        { type: "context", title: "Family", path: ["Chemistry", "Amides"], text: "Start here." },
        { type: "step", title: "Find nitrogen", text: "Follow the bond.", conceptLabel: "Amides" },
        { type: "example", text: "A protein." },
        { type: "diagram", title: "The bond", nodes: [], edges: [] },
      ],
    });
    expect(text).toContain("Family. Chemistry, then Amides. Start here.");
    expect(text).toContain("Step 1. Find nitrogen. Follow the bond.");
    expect(text).not.toContain("fallback");
    expect(text).not.toContain("nodes");
  });
  it("bounds long narration and explicitly points to the remaining explanation", () => {
    const text = spokenReply({ answer: "An explanation. ".repeat(1000), blocks: [] });
    expect(text.length).toBeLessThan(6000);
    expect(text).toContain("The rest of this explanation");
  });
  it("encodes finite, clipped mono 16kHz PCM samples", () => {
    const view = new DataView(encodeWav(new Float32Array([-2, 0, 2, NaN])));
    expect(view.getUint32(24, true)).toBe(16000);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(40, true)).toBe(8);
    expect(view.getInt16(44, true)).toBe(-32768);
    expect(view.getInt16(48, true)).toBe(32767);
    expect(view.getInt16(50, true)).toBe(0);
  });
  it("handles split streaming frames and requires an explicit completed response", async () => {
    const bytes = new TextEncoder();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(bytes.encode('{"kind":"trans'));
              controller.enqueue(bytes.encode('cript","text":"Hello"}\n{"kind":"done"}\n'));
              controller.close();
            },
          }),
        ),
      ),
    );
    const callback = vi.fn().mockResolvedValue(undefined);
    try {
      await voiceEvents("transcribe", {}, new AbortController().signal, callback);
      expect(callback).toHaveBeenCalledWith({ kind: "transcript", text: "Hello" });
      vi.mocked(fetch).mockResolvedValue(new Response('{"kind":"transcript","text":"partial"}\n'));
      await expect(
        voiceEvents("transcribe", {}, new AbortController().signal, callback),
      ).rejects.toThrow("interrupted");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
